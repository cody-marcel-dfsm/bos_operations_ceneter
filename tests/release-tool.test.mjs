// tools/release.py against synthetic history held in the in-process fake of Git's command
// interface (tests/helpers/fake-git.mjs): tests never create a Git repository (owner direction,
// Cody, 2026-12-10: "we don't have throw away repositories. you should have exactly 1 code line
// on this machine."). The release tool's own code runs in-process under Vitr's Python with its
// one Git runner pointed at the fake's CLI and its saved world; the synthetic origin is a second
// fake repository addressed by a GitHub URL. Stub Vitr receipts and run records, stub
// safety-check scripts and a local stand-in for GitHub's public REST API complete the fixture.
// Working files are only .json and .txt under Vault/tmp/release-tool/.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import { FakeGitWorld } from "./helpers/fake-git.mjs";
import { ensureVitr, line, vitrPython } from "./helpers/vitr-fixture.mjs";

const run = promisify(execFile);
const REPOSITORY = "synthetic/boc";
const SSH_URL = `${["git", "github.com"].join("@")}:${REPOSITORY}.git`;
const CLIENTS = { codex: "clients/codex/plugins", claude: "clients/claude/plugins", copilot: "clients/copilot/products",
  gemini: "clients/gemini/extensions", muse: "clients/muse/plugins" };
const FAKE_GIT = join(line, "tests/helpers/fake-git.mjs");
const SCRATCH = join(line, "Vault/tmp/release-tool");
// The production module under Vitr's Python, with its Git runner set to the fake's CLI. The
// code digest and protected effects run Vitr's own code in-process over the fake's tree.
const HARNESS = `
import importlib.util, json, subprocess, sys
from pathlib import Path
from vitr import config, gitio
line, state, fake, mode, argument = sys.argv[1:6]
spec = importlib.util.spec_from_file_location("release", Path(line) / "tools" / "release.py")
release = importlib.util.module_from_spec(spec); spec.loader.exec_module(release)
release.GIT = ["node", fake, state]
def fake_git(root, *args, binary=False):
    done = subprocess.run([*release.GIT, "-C", str(root), *args], capture_output=True)
    if done.returncode != 0:
        raise gitio.VitrError(f"git {' '.join(args)} failed: {done.stderr.decode(errors='replace').strip()}")
    return done.stdout if binary else done.stdout.decode("utf-8")
gitio.git = fake_git
project = config.load(Path(line))
release.code_digest = lambda root, commit: gitio.code_digest(gitio.code_paths(gitio.tree(root, commit), project.code_include, project.code_exclude))
release.protected_effects = lambda root: tuple(project.protected_effects)
if mode == "digest":
    print(release.code_digest(Path.cwd(), argument))
else:
    sys.exit(release.main(json.loads(argument)))
`;
const SEAL = `
import json, sys
from vitr import spec
fields = json.loads(sys.stdin.read())
print(json.dumps(spec.sealed(fields), indent=2))
`;

const HOST_MANIFESTS = { codex: ".codex-plugin/plugin.json", claude: ".claude-plugin/plugin.json",
  gemini: "gemini-extension.json", muse: ".muse-plugin/plugin.json" };

async function writeVersions(fixture, version, { generated = version, host = version, lock = version, extra = {} } = {}) {
  await fixture.write("package-lock.json", JSON.stringify({ version: lock, packages: { "": { version: lock } } }));
  await fixture.write("package.json", JSON.stringify({ name: "bos-operations-center", version, scripts: {
    "check": "node -e \"process.exit(process.env.FAIL_CHECK==='check'?1:0)\"",
    "check:privacy": "node -e \"require('fs').appendFileSync('.vitr/checks.txt','privacy\\n');process.exit(process.env.FAIL_CHECK==='privacy'?1:0)\"",
    "check:publication": "node -e \"process.exit(process.env.FAIL_CHECK==='publication'?1:0)\"",
    "check:history": "node -e \"require('fs').appendFileSync('.vitr/checks.txt','history '+process.env.BOC_PUBLICATION_BASE+' '+process.env.BOC_PUBLICATION_SOURCE+'\\n');process.exit(process.env.FAIL_CHECK==='history'?1:0)\""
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
  ensureVitr();
  await mkdir(SCRATCH, { recursive: true });
  const directory = await mkdtemp(join(SCRATCH, "r-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  // The release root holds only what the tool and its npm scripts read from disk: package.json
  // and the .vitr records. Every committed file lives in the fake's in-memory working tree.
  const repo = join(directory, "root"), state = join(directory, "git-state.json");
  await mkdir(join(repo, ".vitr"), { recursive: true });
  let world = new FakeGitWorld();
  world.repository("local", { root: repo }).setConfig("remote.origin.url", SSH_URL);
  world.repository("origin", { bare: true, url: SSH_URL });
  const local = () => world.repository("local"), origin = () => world.repository("origin");
  const git = (...args) => world.execSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
  const write = async (path, body) => {
    local().write(path, body);
    if (path === "package.json") await writeFile(join(repo, path), body);
  };
  const remove = path => local().write(path, null);
  const commit = (message = "change") => local().commit({ message });
  // A Python process reads and writes the saved world; the test reloads it afterwards.
  const python = async (mode, argument, env = {}) => {
    world.save(state);
    try {
      return await run(vitrPython, ["-I", "-c", HARNESS, line, state, FAKE_GIT, mode, argument],
        { cwd: repo, env: { ...process.env, ...env }, maxBuffer: 16 * 1024 * 1024 });
    } finally { world = FakeGitWorld.load(state); }
  };
  for (const [path, body] of [["vitr.toml", await readFile(join(line, "vitr.toml"))], [".gitignore", ".vitr/\n"],
    ["README.md", "synthetic\n"], ["source.mjs", "export default false;\n"]]) await write(path, body);
  const base = commit("base");
  const seal = async (path, fields) => {
    const document = { kind: "vitr-spec/1", title: "Synthetic change", change_class: "bug_fix", base,
      scope: ["source.mjs", "tests/"], acceptance: [{ id: "A1", criterion: "Synthetic criterion" }],
      tests: [{ id: "T1", layer: "unit", target: "tests/fixed.test.mjs", covers: ["A1"], purpose: "Synthetic proof" }],
      data_types: [], findings: [], classifications: { api_version: "none", protected_effects: [], authentication: "none" },
      references: [], verdict: "APPROVED", stamp: { vitr: "synthetic", engine: "synthetic", model: "synthetic", time: "2026-11-28T00:00:00Z" },
      ...fields };
    const sealed = execFileSync(vitrPython, ["-I", "-c", SEAL], { input: JSON.stringify(document), encoding: "utf8" });
    await write(path, sealed);
    return JSON.parse(sealed);
  };
  await writeVersions({ write }, "1.0.0");
  await write("tests/fixed.test.mjs", "import test from 'node:test';test('fixed',()=>{});\n");
  const published = commit("published 1.0.0");
  git("push", "--quiet", "origin", "main");
  git("fetch", "--quiet", "origin", "+refs/heads/main:refs/remotes/origin/main");
  await write("tools/release.py", await readFile(join(line, "tools/release.py")));
  commit("release tool");
  git("push", "--quiet", "origin", "main");
  const remoteMain = () => origin().refs.get("refs/heads/main");
  const remoteRef = name => origin().refs.get(name) ?? null;
  // Another machine moves origin's main: a new commit on top of it, made in the origin itself.
  const moveRemoteMain = () => {
    const head = remoteMain();
    return origin().commit({ tree: world.commitInfo(head).tree, parents: [head], message: "moved", ref: "refs/heads/main" });
  };
  const digest = async commit => (await python("digest", commit)).stdout.trim();
  const release = async (args, env = {}) => {
    try {
      const { stdout, stderr } = await python("release", JSON.stringify(args), env);
      return { code: 0, output: stdout + stderr, record: JSON.parse(stdout) };
    } catch (error) {
      return { code: error.code, output: `${error.stdout}${error.stderr}` };
    }
  };
  let runs = 0;
  // A completed Vitr review of `spec` for the candidate's code, as Vitr records it.
  const approve = async (spec, commit, { effects = [], approving = true, classifications = true, overrides = {}, time } = {}) => {
    const id = `r${++runs}`, code = await digest(commit);
    await mkdir(join(repo, ".vitr/receipts"), { recursive: true });
    await mkdir(join(repo, ".vitr/runs", id), { recursive: true });
    const record = { run: id, step: "review", status: "COMPLETE", verdict: "APPROVED", spec: spec.seal, commit,
      request_sha256: `request-${id}`, code_sha256: code,
      ...(classifications ? { classifications: { protected_effects: effects, authentication: "none" } } : {}),
      ...overrides };
    await writeFile(join(repo, ".vitr/runs", id, "run.json"), JSON.stringify(record));
    await writeFile(join(repo, ".vitr/receipts", `${id}.json`), JSON.stringify({ kind: "vitr-receipt/1", spec: spec.seal,
      commit, code_sha256: code, request_sha256: approving ? `request-${id}` : "request-unrecorded",
      ...(time ? { time } : {}) }));
    return record;
  };
  // A releasable candidate: a code change, its spec, the advanced version.
  const candidate = async ({ version = "1.0.1", effects = [], generated, host, lock } = {}) => {
    await write("source.mjs", `export default ${JSON.stringify(version)};\n`);
    const spec = await seal(`specs/change-${version}.json`, { base: remoteMain(),
      classifications: { api_version: "none", protected_effects: effects, authentication: "none" } });
    await writeVersions({ write }, version, { generated, host, lock });
    return { spec, commit: commit(`release ${version}`) };
  };
  return { repo, git, write, remove, commit, seal, local, origin, published, remoteMain, remoteRef, moveRemoteMain, digest, release, approve, candidate };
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
  assert.equal(result.record.code_sha256, await r.digest(commit));
  assert.deepEqual(result.record.safety_checks, ["check", "check:privacy", "check:publication", "check:history"]);
  assert.deepEqual(result.record.destination, { url: SSH_URL, repository: REPOSITORY });
  assert.equal("protected_effects" in result.record, false, "the release records no protected effects");
  assert.equal("owner_instruction" in result.record, false, "the release takes no owner record");
  assert.equal(r.remoteRef("refs/heads/release/1.0.1"), commit);
  assert.equal(r.remoteMain(), baseline, "prepare never moves main");
  assert.match(await readFile(join(r.repo, ".vitr/checks.txt"), "utf8"), new RegExp(`history ${baseline} ${commit}`));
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
  await r.write("stray.txt", "uncommitted\n");
  await refused(["prepare", "--candidate", commit], /not clean/);
  r.remove("stray.txt");
  r.local().checkout("HEAD", { branch: "side" });
  await refused(["prepare", "--candidate", commit], /canonical main/);
  r.local().checkout("main");
  for (const check of ["check", "privacy", "publication", "history"]) {
    const script = check === "check" ? "check" : `check:${check}`;
    await refused(["prepare", "--candidate", commit], new RegExp(`npm run ${script} failed; nothing was pushed`), { FAIL_CHECK: check });
  }
  r.local().setConfig("remote.origin.pushurl", `${["git", "github.com"].join("@")}:other/repository.git`);
  await refused(["prepare", "--candidate", commit], /exactly one URL and no different push URL/);
  r.local().config.delete("remote.origin.pushurl");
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
  r.moveRemoteMain();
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
  r.origin().refs.set("refs/heads/release/1.0.3", r.published);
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
  r.git("fetch", "--quiet", "origin", "+refs/heads/main:refs/remotes/origin/main");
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
  assert.notEqual(other.code_sha256, await r.digest(commit));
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
  r.remove("specs/unrelated.json");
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

// The build host's release-check evidence (production-utilities "Plugin publication on agents"),
// written beside the release root, as the build hands it to prepare with --build-evidence.
const SUBMISSION = "a".repeat(64), CONTRACT = "b".repeat(64);
const writeEvidence = async (r, commit, { verdict = "APPROVED", base = r.remoteMain(), fields = {}, check = {} } = {}) => {
  const path = join(r.repo, "..", "bos-plugin-build-evidence.json");
  const evidence = { kind: "pu-plugin-build-evidence/1", project: "bosops", submission: SUBMISSION, commit,
    host_contract_sha256: CONTRACT, problems: [],
    release_check: { category: "spec", status: "SUCCESS", exit_code: 0, verdict, base, specs: [], check_problems: [],
      stdout_sha256: "c".repeat(64), ...check }, ...fields };
  const body = JSON.stringify(evidence, null, 2) + "\n";
  await writeFile(path, body);
  return { path, sha256: createHash("sha256").update(body).digest("hex") };
};

test("prepare from a detached checkout at the candidate uses the build evidence in place of the receipt", { timeout: 180_000 }, async t => {
  const r = await releaseRepository(t);
  const { commit } = await r.candidate();
  // The build agent's checkout: detached at the commit, with no implementer receipt or run record.
  r.local().checkout(commit);
  assert.throws(() => r.git("symbolic-ref", "--quiet", "HEAD"));
  const evidence = await writeEvidence(r, commit);
  const result = await r.release(["prepare", "--candidate", commit, "--build-evidence", evidence.path]);
  assert.equal(result.code, 0, result.output);
  assert.equal("receipt" in result.record, false, "the evidence stands in place of the receipt");
  assert.deepEqual(result.record.build_evidence, { sha256: evidence.sha256, submission: SUBMISSION,
    host_contract_sha256: CONTRACT, verdict: "APPROVED", approved: true, problems: [] });
  assert.deepEqual(result.record.safety_checks, ["check", "check:privacy", "check:publication", "check:history"]);
  assert.equal(r.remoteRef("refs/heads/release/1.0.1"), commit);
  const stored = JSON.parse(await readFile(join(r.repo, ".vitr/releases", `${commit}.json`), "utf8"));
  assert.deepEqual(stored.build_evidence, result.record.build_evidence);
  // The prepared record publishes from the same detached checkout.
  const published = await publishWith(t, r, commit);
  assert.equal(published.code, 0, published.output);
  assert.equal(r.remoteMain(), commit);
});

test("a REJECTED or incomplete build check is recorded and reported, never refused", { timeout: 180_000 }, async t => {
  const r = await releaseRepository(t);
  const { commit } = await r.candidate();
  r.local().checkout(commit);
  const evidence = await writeEvidence(r, commit, { verdict: "REJECTED", fields: { problems: ["The release check spec failed"] },
    check: { status: "FAILED", exit_code: 1, check_problems: ["spec test REJECTED"] } });
  let result = await r.release(["prepare", "--candidate", commit, "--build-evidence", evidence.path]);
  assert.equal(result.code, 0, result.output);
  assert.equal(result.record.build_evidence.verdict, "REJECTED");
  assert.equal(result.record.build_evidence.approved, false);
  assert.deepEqual(result.record.build_evidence.problems, ["The release check spec failed",
    "The release check ended FAILED (exit 1)", "The release check verdict is REJECTED", "Release check: spec test REJECTED"]);
  assert.match(result.output, /build evidence reports problems, recorded with the release/);
  assert.equal(r.remoteRef("refs/heads/release/1.0.1"), commit);
  // A check that is missing or malformed, over another base, or with no submission or host contract is recorded too.
  const incomplete = await writeEvidence(r, commit, { base: r.published,
    fields: { release_check: null, submission: "x", host_contract_sha256: null, problems: "not a list" } });
  result = await r.release(["prepare", "--candidate", commit, "--build-evidence", incomplete.path]);
  assert.equal(result.code, 0, result.output);
  assert.equal(result.record.build_evidence.verdict, null);
  assert.deepEqual(result.record.build_evidence.problems, ["The build evidence problems are not a list of messages",
    "The build evidence names no submission", "The build evidence names no host contract",
    "The build evidence carries no release check"]);
  // A failed check that still printed APPROVED keeps its verdict and is never recorded as approved.
  const failed = await writeEvidence(r, commit, { check: { status: "FAILED", exit_code: 1 } });
  result = await r.release(["prepare", "--candidate", commit, "--build-evidence", failed.path]);
  assert.equal(result.code, 0, result.output);
  assert.equal(result.record.build_evidence.verdict, "APPROVED");
  assert.equal(result.record.build_evidence.approved, false);
  assert.deepEqual(result.record.build_evidence.problems, ["The release check ended FAILED (exit 1)"]);
  const otherBase = await writeEvidence(r, commit, { base: r.published, check: { specs: "x", exit_code: null, verdict: 7 } });
  result = await r.release(["prepare", "--candidate", commit, "--build-evidence", otherBase.path]);
  assert.equal(result.code, 0, result.output);
  assert.equal(result.record.build_evidence.verdict, null, "a malformed verdict is never recorded as one");
  assert.equal(result.record.build_evidence.approved, false);
  assert.deepEqual(result.record.build_evidence.problems, ["The release check ended SUCCESS (exit None)",
    "The release check has no verdict", "The release check ran over another base than published main",
    "The release check result is malformed"]);
});

test("build evidence of another kind, commit or project, or none readable, is refused without pushing", { timeout: 180_000 }, async t => {
  const r = await releaseRepository(t);
  const { commit } = await r.candidate();
  r.local().checkout(commit);
  for (const [fields, pattern] of [[{ kind: "pu-plugin-build-evidence/2" }, /not pu-plugin-build-evidence\/1/],
    [{ commit: r.published }, /another commit than the candidate/], [{ commit: undefined }, /another commit than the candidate/],
    [{ project: "mycrm" }, /another project than bosops/]]) {
    const evidence = await writeEvidence(r, commit, { fields });
    const result = await r.release(["prepare", "--candidate", commit, "--build-evidence", evidence.path]);
    assert.notEqual(result.code, 0, JSON.stringify(fields));
    assert.match(result.output, pattern);
  }
  const missing = await r.release(["prepare", "--candidate", commit, "--build-evidence", join(r.repo, "..", "absent.json")]);
  assert.match(missing.output, /is not readable JSON/);
  // The evidence never moves HEAD's requirement: HEAD must be the candidate.
  const evidence = await writeEvidence(r, commit);
  r.local().checkout(r.published);
  const elsewhere = await r.release(["prepare", "--candidate", commit, "--build-evidence", evidence.path]);
  assert.match(elsewhere.output, /HEAD is not the candidate/);
  assert.equal(r.remoteRef("refs/heads/release/1.0.1"), null, "nothing was pushed");
});

test("without build evidence, prepare still requires canonical main and an approved receipt", { timeout: 180_000 }, async t => {
  const r = await releaseRepository(t);
  const { spec, commit } = await r.candidate();
  r.local().checkout(commit);
  let result = await r.release(["prepare", "--candidate", commit]);
  assert.notEqual(result.code, 0);
  assert.match(result.output, /canonical main/);
  r.local().checkout("main");
  result = await r.release(["prepare", "--candidate", commit]);
  assert.match(result.output, /No approved Vitr receipt/);
  await r.approve(spec, commit);
  result = await r.release(["prepare", "--candidate", commit]);
  assert.equal(result.code, 0, result.output);
  assert.equal("build_evidence" in result.record, false);
  assert.equal(result.record.receipt.startsWith("request-"), true);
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
  const movedMain = r.moveRemoteMain();
  assert.equal(r.remoteMain(), movedMain);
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
  r.local().refs.delete("refs/remotes/origin/main");
  assert.equal((await r.release(["status"])).record.state, "BASELINE_UNAVAILABLE");
});
