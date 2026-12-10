// tools/release.py against synthetic repositories: a bare local origin addressed by a GitHub
// URL (rewritten with insteadOf), this checkout's installed Vitr, stub Vitr receipts and run
// records, stub safety-check scripts and a local stand-in for GitHub's public REST API.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import { line, syntheticRepository, vitrPython } from "./helpers/vitr-fixture.mjs";

const run = promisify(execFile);
const REPOSITORY = "synthetic/boc";
const SSH_URL = `${["git", "github.com"].join("@")}:${REPOSITORY}.git`;
const CLIENTS = { codex: "clients/codex/plugins", claude: "clients/claude/plugins", copilot: "clients/copilot/products",
  gemini: "clients/gemini/extensions", muse: "clients/muse/plugins" };
const DIGEST = "import sys\nfrom pathlib import Path\nfrom vitr import config, gitio\nroot=Path(sys.argv[1]);c=config.load(root)\n" +
  "print(gitio.code_digest(gitio.code_paths(gitio.tree(root, sys.argv[2]), c.code_include, c.code_exclude)))\n";

const HOST_MANIFESTS = { codex: ".codex-plugin/plugin.json", claude: ".claude-plugin/plugin.json",
  gemini: "gemini-extension.json", muse: ".muse-plugin/plugin.json" };

async function writeVersions(fixture, version, { generated = version, host = version, lock = version, extra = {} } = {}) {
  await fixture.write("package-lock.json", JSON.stringify({ version: lock, packages: { "": { version: lock } } }));
  await fixture.write("package.json", JSON.stringify({ name: "bos-operations-center", version, scripts: {
    "check": "node -e \"process.exit(process.env.FAIL_CHECK==='check'?1:0)\"",
    "check:privacy": "node -e \"require('fs').appendFileSync('.vitr/checks.log','privacy\\n');process.exit(process.env.FAIL_CHECK==='privacy'?1:0)\"",
    "check:publication": "node -e \"process.exit(process.env.FAIL_CHECK==='publication'?1:0)\"",
    "check:history": "node -e \"require('fs').appendFileSync('.vitr/checks.log','history '+process.env.BOC_PUBLICATION_BASE+' '+process.env.BOC_PUBLICATION_SOURCE+'\\n');process.exit(process.env.FAIL_CHECK==='history'?1:0)\""
  } }, null, 2));
  await fixture.write("package-manifest.json", JSON.stringify({ package: "bos-operations-center", version, ...extra }));
  await fixture.write("skill-release-manifest.json", JSON.stringify({ release: version }));
  await fixture.write("products/bos/product.json", JSON.stringify({ name: "bos", version, release_status: "active" }));
  await fixture.write("products/retired/product.json", JSON.stringify({ name: "retired", version: "0.0.1", release_status: "disabled" }));
  for (const [client, prefix] of Object.entries(CLIENTS)) {
    await fixture.write(`${prefix}/bos/.bos-product.json`, JSON.stringify({ name: "bos", client, version: generated }));
    if (HOST_MANIFESTS[client]) await fixture.write(`${prefix}/bos/${HOST_MANIFESTS[client]}`, JSON.stringify({ name: "bos", version: host }));
  }
}

async function releaseRepository(t) {
  const fixture = await syntheticRepository(t, "boc-release-");
  const origin = `${fixture.repo}.origin.git`;
  t.after(() => run("rm", ["-rf", origin]));
  execFileSync("git", ["init", "--quiet", "--bare", "--initial-branch=main", origin]);
  await writeVersions(fixture, "1.0.0");
  await fixture.write("tests/fixed.test.mjs", "import test from 'node:test';test('fixed',()=>{});\n");
  const published = fixture.commit("published 1.0.0");
  fixture.git("remote", "add", "origin", SSH_URL);
  fixture.git("config", `url.${origin}.insteadOf`, SSH_URL);
  fixture.git("push", "--quiet", "origin", "main");
  fixture.git("fetch", "--quiet", "origin");
  await mkdir(join(fixture.repo, ".vitr"), { recursive: true });
  await symlink(join(line, ".vitr/venv"), join(fixture.repo, ".vitr/venv"));
  await writeFile(join(fixture.repo, "tools/release.py"), await readFile(join(line, "tools/release.py")));
  fixture.git("add", "tools/release.py");
  fixture.git("commit", "--quiet", "-m", "release tool");
  fixture.git("push", "--quiet", "origin", "main");
  const remoteMain = () => execFileSync("git", ["--git-dir", origin, "rev-parse", "refs/heads/main"], { encoding: "utf8" }).trim();
  const remoteRef = name => { try { return execFileSync("git", ["--git-dir", origin, "rev-parse", "--verify", "--quiet", name], { encoding: "utf8" }).trim(); } catch { return null; } };
  const digest = commit => execFileSync(vitrPython, ["-I", "-c", DIGEST, fixture.repo, commit], { encoding: "utf8" }).trim();
  const release = async (args, env = {}) => {
    try {
      const { stdout, stderr } = await run("python3", ["tools/release.py", ...args], { cwd: fixture.repo, env: { ...process.env, ...env } });
      return { code: 0, output: stdout + stderr, record: JSON.parse(stdout) };
    } catch (error) {
      return { code: error.code, output: `${error.stdout}${error.stderr}` };
    }
  };
  let runs = 0;
  // A completed Vitr review of `spec` for the candidate's code, as Vitr records it.
  const approve = async (spec, commit, { effects = [], approving = true, classifications = true, overrides = {}, time } = {}) => {
    const id = `r${++runs}`;
    await mkdir(join(fixture.repo, ".vitr/receipts"), { recursive: true });
    await mkdir(join(fixture.repo, ".vitr/runs", id), { recursive: true });
    const record = { run: id, step: "review", status: "COMPLETE", verdict: "APPROVED", spec: spec.seal, commit,
      request_sha256: `request-${id}`, code_sha256: digest(commit),
      ...(classifications ? { classifications: { protected_effects: effects, authentication: "none" } } : {}),
      ...overrides };
    await writeFile(join(fixture.repo, ".vitr/runs", id, "run.json"), JSON.stringify(record));
    await writeFile(join(fixture.repo, ".vitr/receipts", `${id}.json`), JSON.stringify({ kind: "vitr-receipt/1", spec: spec.seal,
      commit, code_sha256: digest(commit), request_sha256: approving ? `request-${id}` : "request-unrecorded",
      ...(time ? { time } : {}) }));
    return record;
  };
  // A releasable candidate: a code change, its spec, the advanced version.
  const candidate = async ({ version = "1.0.1", effects = [], generated, host, lock } = {}) => {
    await fixture.write("source.mjs", `export default ${JSON.stringify(version)};\n`);
    const spec = await fixture.seal(`specs/change-${version}.json`, { base: remoteMain(),
      classifications: { api_version: "none", protected_effects: effects, authentication: "none" } });
    await writeVersions(fixture, version, { generated, host, lock });
    return { spec, commit: fixture.commit(`release ${version}`) };
  };
  return { ...fixture, origin, published, remoteMain, remoteRef, digest, release, approve, candidate };
}

async function statusServer(t, respond) {
  const server = createServer((request, response) => {
    const url = new URL(request.url, "http://localhost");
    const body = respond(url);
    response.writeHead(body === null ? 503 : 200, { "content-type": "application/json" });
    response.end(JSON.stringify(body ?? {}));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

const workflowRun = (commit, branch, fields = {}) => ({ id: 1, run_attempt: 1, head_sha: commit, head_branch: branch,
  event: "push", status: "completed", conclusion: "success", html_url: "https://example.invalid/run/1",
  repository: { full_name: REPOSITORY }, ...fields });

test("prepare checks versions, the receipt and the safety checks, then pushes the exact release branch", { timeout: 120_000 }, async t => {
  const r = await releaseRepository(t);
  const { spec, commit } = await r.candidate();
  await r.approve(spec, commit);
  const baseline = r.remoteMain();
  const result = await r.release(["prepare", "--candidate", commit]);
  assert.equal(result.code, 0, result.output);
  assert.equal(result.record.branch, "release/1.0.1");
  assert.equal(result.record.baseline, baseline);
  assert.equal(result.record.code_sha256, r.digest(commit));
  assert.deepEqual(result.record.safety_checks, ["check", "check:privacy", "check:publication", "check:history"]);
  assert.deepEqual(result.record.destination, { url: SSH_URL, repository: REPOSITORY });
  assert.equal("protected_effects" in result.record, false, "the release records no protected effects");
  assert.equal("owner_instruction" in result.record, false, "the release takes no owner record");
  assert.equal(r.remoteRef("refs/heads/release/1.0.1"), commit);
  assert.equal(r.remoteMain(), baseline, "prepare never moves main");
  assert.match(await readFile(join(r.repo, ".vitr/checks.log"), "utf8"), new RegExp(`history ${baseline} ${commit}`));
  const again = await r.release(["prepare", "--candidate", commit]);
  assert.equal(again.code, 0, "preparing the same candidate again is idempotent");
});

test("prepare refuses an unfit checkout or range without pushing", { timeout: 180_000 }, async t => {
  const r = await releaseRepository(t);
  const { spec, commit } = await r.candidate();
  await r.approve(spec, commit);
  const refused = async (args, pattern, env) => {
    const result = await r.release(args, env);
    assert.notEqual(result.code, 0, result.output);
    assert.match(result.output, pattern);
    assert.equal(r.remoteRef("refs/heads/release/1.0.1"), null, "nothing was pushed");
  };
  await refused(["prepare", "--candidate", "main"], /full 40-character/);
  await refused(["prepare", "--candidate", r.published], /not the current main commit/);
  await writeFile(join(r.repo, "stray.txt"), "uncommitted\n");
  await refused(["prepare", "--candidate", commit], /not clean/);
  await run("rm", [join(r.repo, "stray.txt")]);
  r.git("switch", "--quiet", "-c", "side");
  await refused(["prepare", "--candidate", commit], /canonical main/);
  r.git("switch", "--quiet", "main");
  for (const check of ["check", "privacy", "publication", "history"]) {
    const script = check === "check" ? "check" : `check:${check}`;
    await refused(["prepare", "--candidate", commit], new RegExp(`npm run ${script} failed; nothing was pushed`), { FAIL_CHECK: check });
  }
  r.git("config", "remote.origin.pushurl", `${["git", "github.com"].join("@")}:other/repository.git`);
  await refused(["prepare", "--candidate", commit], /exactly one URL and no different push URL/);
  r.git("config", "--unset", "remote.origin.pushurl");
  await run("rm", ["-rf", join(r.repo, ".vitr/receipts")]);
  await refused(["prepare", "--candidate", commit], /No approved Vitr receipt/);
});

test("prepare refuses an already published or diverged candidate", { timeout: 120_000 }, async t => {
  const r = await releaseRepository(t);
  const published = r.git("rev-parse", "HEAD");
  let result = await r.release(["prepare", "--candidate", published]);
  assert.notEqual(result.code, 0);
  assert.match(result.output, /already published main/);
  const { spec, commit } = await r.candidate();
  await r.approve(spec, commit);
  const other = `${r.repo}-other`;
  t.after(() => run("rm", ["-rf", other]));
  execFileSync("git", ["clone", "--quiet", r.origin, other]);
  execFileSync("git", ["-C", other, "-c", "user.name=a", "-c", "user.email=a@example.invalid", "commit", "--quiet", "--allow-empty", "-m", "moved"]);
  execFileSync("git", ["-C", other, "push", "--quiet", "origin", "main"]);
  result = await r.release(["prepare", "--candidate", commit]);
  assert.notEqual(result.code, 0);
  assert.match(result.output, /does not fast-forward origin\/main/);
});

test("prepare enforces a last-component advance, consistent release versions and never reuses a release branch", { timeout: 180_000 }, async t => {
  const r = await releaseRepository(t);
  let spec, commit, result;
  // Equal, lower and other-component versions are refused and push nothing.
  for (const version of ["1.0.0", "0.9.0", "1.1.0", "2.0.0", "1.1.1", "0.0.5"]) {
    ({ spec, commit } = await r.candidate({ version }));
    await r.approve(spec, commit);
    result = await r.release(["prepare", "--candidate", commit]);
    assert.notEqual(result.code, 0, version);
    assert.match(result.output, new RegExp(`Release ${version.replaceAll(".", "\\.")} must advance only the last component of published 1\\.0\\.0`), version);
    assert.equal(r.remoteRef(`refs/heads/release/${version}`), null, version);
  }
  ({ spec, commit } = await r.candidate({ version: "1.0.2", generated: "1.0.1" }));
  await r.approve(spec, commit);
  result = await r.release(["prepare", "--candidate", commit]);
  assert.match(result.output, /generated codex package for bos does not carry the release version/);
  for (const [fields, pattern] of [[{ host: "1.0.1" }, /\.codex-plugin\/plugin\.json does not carry the release version/],
    [{ lock: "1.0.1" }, /package-lock\.json does not carry the release version/]]) {
    ({ spec, commit } = await r.candidate({ version: "1.0.2", ...fields }));
    await r.approve(spec, commit);
    result = await r.release(["prepare", "--candidate", commit]);
    assert.match(result.output, pattern);
  }
  ({ spec, commit } = await r.candidate({ version: "1.0.3" }));
  await r.approve(spec, commit);
  execFileSync("git", ["--git-dir", r.origin, "update-ref", "refs/heads/release/1.0.3", r.published]);
  result = await r.release(["prepare", "--candidate", commit]);
  assert.match(result.output, /release\/1\.0\.3 already exists/);
  assert.equal(r.remoteRef("refs/heads/release/1.0.3"), r.published);
});

test("the release tool has no version-plan or release-line path, and a declared transition admits nothing", { timeout: 180_000 }, async t => {
  const r = await releaseRepository(t);
  for (const args of [["version-plan"], ["version-plan", "--transition", "zero-line"], ["version-plan", "--target-version", "0.0.5"]]) {
    const result = await r.release(args);
    assert.notEqual(result.code, 0, args.join(" "));
    assert.match(result.output, /invalid choice: 'version-plan'/, args.join(" "));
  }
  const transition = { id: "zero-line", from_commit: r.remoteMain(), from_version: "1.0.0", to_version: "0.0.5" };
  // Published main declares a transition; the tool still admits only a last-component advance.
  await r.write("package-manifest.json", JSON.stringify({ package: "bos-operations-center", version: "1.0.0", release_line_transitions: [transition] }));
  r.commit("declare a transition");
  r.git("push", "--quiet", "origin", "main");
  r.git("fetch", "--quiet", "origin");
  await r.write("source.mjs", "export default 'line';\n");
  let spec = await r.seal("specs/line.json", { base: r.remoteMain() });
  await writeVersions(r, "0.0.5", { extra: { release_line_transitions: [transition] } });
  let commit = r.commit("enter the 0.0.x line");
  await r.approve(spec, commit);
  let result = await r.release(["prepare", "--candidate", commit]);
  assert.notEqual(result.code, 0);
  assert.match(result.output, /Release 0\.0\.5 must advance only the last component of published 1\.0\.0/);
  assert.equal(r.remoteRef("refs/heads/release/0.0.5"), null);
  ({ spec, commit } = await r.candidate({ version: "1.0.1" }));
  await r.approve(spec, commit);
  result = await r.release(["prepare", "--candidate", commit]);
  assert.equal(result.code, 0, result.output);
  assert.equal(result.record.version, "1.0.1");
  assert.equal("release_line_transition" in result.record, false);
  assert.equal(r.remoteRef("refs/heads/release/1.0.1"), commit);
});

test("Vitr's receipt binds the candidate's code and needs its approving review record", { timeout: 180_000 }, async t => {
  const r = await releaseRepository(t);
  const { spec, commit } = await r.candidate();
  const other = await r.approve(spec, r.published);
  assert.notEqual(other.code_sha256, r.digest(commit));
  let result = await r.release(["prepare", "--candidate", commit]);
  assert.match(result.output, /No approved Vitr receipt covers this candidate's code/);
  await r.approve(spec, commit, { approving: false });
  result = await r.release(["prepare", "--candidate", commit]);
  assert.match(result.output, /approving review's run record or classifications are missing/);
  await run("rm", ["-rf", join(r.repo, ".vitr/receipts"), join(r.repo, ".vitr/runs")]);
  await r.approve(spec, commit, { classifications: false });
  result = await r.release(["prepare", "--candidate", commit]);
  assert.match(result.output, /approving review's run record or classifications are missing/);
  for (const overrides of [{ spec: "0".repeat(64) }, { code_sha256: "0".repeat(64) }, { commit: r.published },
    { classifications: {} }, { classifications: { protected_effects: ["made-up"], authentication: "none" } }]) {
    await run("rm", ["-rf", join(r.repo, ".vitr/receipts"), join(r.repo, ".vitr/runs")]);
    await r.approve(spec, commit, { overrides });
    result = await r.release(["prepare", "--candidate", commit]);
    assert.notEqual(result.code, 0, JSON.stringify(overrides));
    assert.match(result.output, /approving review's run record or classifications are missing or do not match/);
  }
  assert.equal(r.remoteRef("refs/heads/release/1.0.1"), null);
});

test("an approving review recorded with the retired api_version classification is still admitted", { timeout: 180_000 }, async t => {
  const r = await releaseRepository(t);
  const { spec, commit } = await r.candidate();
  await r.approve(spec, commit, { overrides: { classifications: { api_version: "none", protected_effects: [], authentication: "none" } } });
  const result = await r.release(["prepare", "--candidate", commit]);
  assert.doesNotMatch(result.output, /approving review's run record or classifications/);
});

test("the newest approved receipt for the code admits it whatever specification it names", { timeout: 180_000 }, async t => {
  const r = await releaseRepository(t);
  const { spec, commit } = await r.candidate();
  // A receipt whose specification is not a file in the range: the release reads no specification.
  const unrelated = await r.seal("specs/unrelated.json", { title: "Unrelated" });
  await run("rm", ["-f", join(r.repo, "specs/unrelated.json")]);
  await r.approve(spec, commit, { time: "2026-12-05T10:00:00Z" });
  const newest = await r.approve(unrelated, commit, { time: "2026-12-05T11:00:00Z" });
  let result = await r.release(["prepare", "--candidate", commit]);
  assert.equal(result.code, 0, result.output);
  assert.equal(result.record.receipt, newest.request_sha256, "the newest receipt is selected");
  // The newest receipt still needs its own approving review record; an older one never stands in.
  await r.approve(spec, commit, { time: "2026-12-05T12:00:00Z", approving: false });
  result = await r.release(["prepare", "--candidate", commit]);
  assert.notEqual(result.code, 0);
  assert.match(result.output, /approving review's run record or classifications are missing/);
});

const publishWith = async (t, r, commit) => {
  const api = await statusServer(t, () => ({ workflow_runs: [workflowRun(commit, "release/1.0.1")] }));
  return r.release(["publish", "--candidate", commit, "--deadline", "5", "--interval", "0.05"], { RELEASE_GITHUB_API: api });
};

test("a range whose specifications classify protected effects prepares and publishes with no owner record", { timeout: 240_000 }, async t => {
  const r = await releaseRepository(t);
  const baseline = r.remoteMain();
  // The first spec version lists an effect; a revision lists another; the review classifies a third.
  await r.write("source.mjs", "export default 'protected';\n");
  await r.seal("specs/change.json", { base: baseline, classifications: { api_version: "none", protected_effects: ["credential-trust"], authentication: "authentication" } });
  r.commit("protected change");
  const spec = await r.seal("specs/change.json", { base: baseline, title: "Revised",
    classifications: { api_version: "none", protected_effects: ["permission-authority"], authentication: "none" } });
  await writeVersions(r, "1.0.1");
  const commit = r.commit("revise the spec and release 1.0.1");
  await r.approve(spec, commit, { effects: ["tenant-isolation"] });
  let result = await r.release(["prepare", "--candidate", commit]);
  assert.equal(result.code, 0, result.output);
  assert.equal(r.remoteRef("refs/heads/release/1.0.1"), commit);
  assert.equal("protected_effects" in result.record, false);
  assert.equal("owner_instruction" in result.record, false);
  result = await publishWith(t, r, commit);
  assert.equal(result.code, 0, result.output);
  assert.equal(r.remoteMain(), commit);
  assert.equal("protected_effects" in result.record, false);
  assert.equal("owner_instruction" in result.record, false);
  assert.equal(result.record.receipt.startsWith("request-"), true);
  const stored = JSON.parse(await readFile(join(r.repo, ".vitr/releases", `${commit}.json`), "utf8"));
  assert.equal("protected_effects" in stored || "owner_instruction" in stored, false);
  const rejected = await r.release(["publish", "--candidate", commit, "--owner-instruction", "x.json"]);
  assert.notEqual(rejected.code, 0, "the owner-instruction option no longer exists");
  assert.match(rejected.output, /unrecognized arguments: --owner-instruction/);
});

test("a malformed specification file in the range never stops the release", { timeout: 240_000 }, async t => {
  const r = await releaseRepository(t);
  const { spec, commit: first } = await r.candidate();
  await r.write("specs/broken.json", "{ this is not a specification");
  await r.write("source.mjs", "export default 'with a broken spec';\n");
  const commit = r.commit("carry a malformed specification");
  assert.notEqual(first, commit);
  await r.approve(spec, commit);
  let result = await r.release(["prepare", "--candidate", commit]);
  assert.equal(result.code, 0, result.output);
  assert.equal("protected_effects" in result.record, false);
  result = await publishWith(t, r, commit);
  assert.equal(result.code, 0, result.output);
  assert.equal(r.remoteMain(), commit);
});

test("publish refuses a destination that changed after preparation", { timeout: 120_000 }, async t => {
  const r = await releaseRepository(t);
  const { spec, commit } = await r.candidate();
  await r.approve(spec, commit);
  assert.equal((await r.release(["prepare", "--candidate", commit])).code, 0);
  const baseline = r.remoteMain();
  r.git("config", "remote.origin.url", `${["git", "github.com"].join("@")}:other/repository.git`);
  const api = await statusServer(t, () => ({ workflow_runs: [workflowRun(commit, "release/1.0.1")] }));
  const result = await r.release(["publish", "--candidate", commit, "--deadline", "5", "--interval", "0.05"], { RELEASE_GITHUB_API: api });
  assert.notEqual(result.code, 0);
  assert.match(result.output, /destination changed since preparation/);
  assert.equal(r.remoteMain(), baseline);
});

test("publish waits for the exact commit's newest CI run, then fast-forwards main and reads it back", { timeout: 180_000 }, async t => {
  const r = await releaseRepository(t);
  const { spec, commit } = await r.candidate();
  await r.approve(spec, commit);
  let result = await r.release(["publish", "--candidate", commit]);
  assert.match(result.output, /No prepared release/);
  assert.equal((await r.release(["prepare", "--candidate", commit])).code, 0);
  const branch = "release/1.0.1";
  const baseline = r.remoteMain();
  let responses = [];
  const api = await statusServer(t, url => {
    assert.equal(url.pathname, `/repos/${REPOSITORY}/actions/workflows/publication-safety.yml/runs`);
    assert.equal(url.searchParams.get("head_sha"), commit);
    assert.equal(url.searchParams.get("branch"), branch);
    return responses.length > 1 ? responses.shift() : responses[0];
  });
  const publish = (deadline = "5") => r.release(["publish", "--candidate", commit, "--deadline", deadline, "--interval", "0.05"],
    { RELEASE_GITHUB_API: api });

  // Runs for other commits, branches, events or repositories never count.
  responses = [{ workflow_runs: [workflowRun("0".repeat(40), branch), workflowRun(commit, "main"),
    workflowRun(commit, branch, { event: "pull_request" }), workflowRun(commit, branch, { repository: { full_name: "other/fork" } })] }];
  result = await publish("1");
  assert.match(result.output, /did not succeed .* within 1 s/);
  // An older success never stands in for a newer run still in progress.
  responses = [{ workflow_runs: [workflowRun(commit, branch), workflowRun(commit, branch, { id: 2, status: "in_progress", conclusion: null })] }];
  result = await publish("1");
  assert.match(result.output, /newest run is in_progress/);
  responses = [{ workflow_runs: [workflowRun(commit, branch, { id: 3, conclusion: "failure" })] }];
  result = await publish();
  assert.match(result.output, /concluded failure/);
  responses = [null];
  result = await publish("1");
  assert.match(result.output, /status read failed/);
  assert.equal(r.remoteMain(), baseline, "main never moved");

  responses = [{ workflow_runs: [] }, { workflow_runs: [workflowRun(commit, branch, { id: 4, status: "queued", conclusion: null })] },
    { workflow_runs: [workflowRun(commit, branch, { id: 4 })] }];
  result = await publish();
  assert.equal(result.code, 0, result.output);
  assert.equal(result.record.main, commit);
  assert.equal(r.remoteMain(), commit);
  assert.equal(r.git("rev-parse", "refs/remotes/origin/main"), commit);
});

test("publish refuses when remote main moved after preparation", { timeout: 120_000 }, async t => {
  const r = await releaseRepository(t);
  const { spec, commit } = await r.candidate();
  await r.approve(spec, commit);
  assert.equal((await r.release(["prepare", "--candidate", commit])).code, 0);
  const moved = `${r.repo}-moved`;
  t.after(() => run("rm", ["-rf", moved]));
  execFileSync("git", ["clone", "--quiet", r.origin, moved]);
  execFileSync("git", ["-C", moved, "-c", "user.name=a", "-c", "user.email=a@example.invalid", "commit", "--quiet", "--allow-empty", "-m", "moved"]);
  execFileSync("git", ["-C", moved, "push", "--quiet", "origin", "main"]);
  const movedMain = r.remoteMain();
  const api = await statusServer(t, () => ({ workflow_runs: [workflowRun(commit, "release/1.0.1")] }));
  const result = await r.release(["publish", "--candidate", commit, "--deadline", "5", "--interval", "0.05"], { RELEASE_GITHUB_API: api });
  assert.notEqual(result.code, 0);
  assert.equal(r.remoteMain(), movedMain);
});

test("status reports where main stands against origin/main", { timeout: 60_000 }, async t => {
  const r = await releaseRepository(t);
  assert.equal((await r.release(["status"])).record.state, "NO_CHANGES");
  await r.write("source.mjs", "export default 'next';\n");
  assert.equal((await r.release(["status"])).record.state, "PREPARE");
  r.commit("next");
  assert.equal((await r.release(["status"])).record.state, "PREPARE");
  r.git("update-ref", "-d", "refs/remotes/origin/main");
  assert.equal((await r.release(["status"])).record.state, "BASELINE_UNAVAILABLE");
});
