import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { advancesLastComponent, bumpReleaseVersion, nextVersion, versionNext } from "../scripts/bump-release-version.mjs";
import { release } from "../scripts/release.mjs";
import { FakeGitWorld } from "./helpers/fake-git.mjs";

const repositoryRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

// Test working files live under Vault/tmp/release-version/ (JSON and Markdown only); history is
// an in-process fake Git world injected as the runner, never a second repository.
async function temporaryDirectory(t, prefix) {
  const scratch = join(repositoryRoot, "Vault/tmp/release-version");
  await mkdir(scratch, { recursive: true });
  const directory = await mkdtemp(join(scratch, prefix));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}
// The release tool's status, as it reports each state; its classification is release-tool's test.
const statusOf = (state, reason = `${state} reason`) => () => ({ kind: "boc-release-status/1", state, reason });
// A disk-backed fake repository over `root` whose published main is its current files.
function publishedHistory(root) {
  const world = new FakeGitWorld(), repository = world.repository("release-version", { root, disk: true });
  repository.commit({ message: "published" });
  repository.updateRef("refs/remotes/origin/main", repository.headCommit());
  return { world, repository, runGit: world.execSync };
}

async function pathExists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function writeJson(path, value) {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

test("release versions advance only the last component, with no increment choice", () => {
  assert.equal(nextVersion.length, 1);
  assert.equal(nextVersion("0.0.245"), "0.0.246");
  assert.equal(nextVersion("0.4.27"), "0.4.28");
  assert.equal(nextVersion("1.0.9"), "1.0.10");
  for (const choice of ["patch", "minor", "major", "0.6.0", "1.0.0"]) assert.equal(nextVersion("0.0.245", choice), "0.0.246");
  for (const invalid of ["0.0", "v0.0.1", "0.0.01", "", undefined]) assert.throws(() => nextVersion(invalid), /Invalid current release version/);
  assert.equal(advancesLastComponent("0.0.245", "0.0.246"), true);
  assert.equal(advancesLastComponent("0.0.245", "0.0.250"), true);
  for (const candidate of ["0.0.245", "0.0.244", "0.1.0", "1.0.0", "0.1.246", "x"]) {
    assert.equal(advancesLastComponent("0.0.245", candidate), false, candidate);
  }
});

test("the release bump CLI takes no arguments and refuses every increment choice before any change", async t => {
  const root = await temporaryDirectory(t, "arguments-");
  await writeJson(join(root, "package.json"), { type: "module", version: "0.0.245" });
  const original = await readFile(join(root, "package.json"), "utf8");
  const choices = [["patch"], ["minor"], ["major"], ["0.1.0"], ["1.0.0"], ["--release-line", "client-zero-minor-line"]];
  let read = 0;
  for (const args of choices) {
    await assert.rejects(versionNext({ root, args, status: () => { read++; return { state: "PREPARE" }; } }),
      /takes no arguments; it advances only the last version component/, args.join(" "));
    // The canonical CLI refuses the argument before reading anything or changing a file.
    assert.throws(() => execFileSync(process.execPath, [join(repositoryRoot, "scripts/bump-release-version.mjs"), ...args], { cwd: root, encoding: "utf8", stdio: "pipe" }),
      /takes no arguments; it advances only the last version component/, args.join(" "));
  }
  assert.equal(read, 0, "no status was read");
  assert.equal(await readFile(join(root, "package.json"), "utf8"), original);
});

test("no executable script or tool increments a public API contract version", async () => {
  const files = execFileSync("git", ["ls-files", "scripts", "tools"], { cwd: repositoryRoot, encoding: "utf8" })
    .split("\n").filter(path => /\.(mjs|js|cjs|py|sh)$/.test(path));
  assert.ok(files.includes("scripts/bump-release-version.mjs") && files.includes("tools/release.py"));
  for (const path of files) {
    const text = await readFile(join(repositoryRoot, path), "utf8");
    assert.doesNotMatch(text, /(api|schema|contract)[_-]?version\s*(\+\+|\+=|=[^\n;]*version\)?\s*\+\s*1\b)/i, path);
    assert.doesNotMatch(text, /\/api\/v\$\{|\/v\$\{[^}]*\+/, path);
  }
  // The pattern catches a version increment and leaves argument parsing alone.
  const increments = /(api|schema|contract)[_-]?version\s*(\+\+|\+=|=[^\n;]*version\)?\s*\+\s*1\b)/i;
  for (const sample of ["apiVersion++", "contract_version += 1", "schemaVersion = Number(schemaVersion) + 1"]) assert.match(sample, increments, sample);
  assert.doesNotMatch("externalContractVersion = args[++index];", increments);
  // The discovery contract keeps its declared API version.
  const contract = await readFile(join(repositoryRoot, "source/platform/bos-app-discovery/references/discovery-contract.md"), "utf8");
  assert.match(contract, /`lead-director-journey-registration\/v1` API/);
  assert.match(contract, /exact `\/api\/v1\/` registration route/);
});

test("unchanged delivered checkout runs no release build and creates no version", async t => {
  const root = await temporaryDirectory(t, "no-changes-");
  await writeJson(join(root, "package.json"), { type: "module", version: "0.4.27" });
  const history = publishedHistory(root);
  const original = await readFile(join(root, "package.json"), "utf8");
  const ran = [], logged = [];
  const run = (where, script) => { ran.push(script); return 0; };
  for (const state of ["NO_CHANGES", "DELIVER"]) {
    assert.equal(await versionNext({ root, status: statusOf(state), runGit: history.runGit }), state);
    assert.equal(release({ root, status: statusOf(state), run, log: line => logged.push(line) }), 0);
  }
  assert.deepEqual(logged, ["NO_CHANGES", "DELIVER"]);
  assert.deepEqual(ran, [], "no release build ran");
  assert.equal(await readFile(join(root, "package.json"), "utf8"), original);
  assert.equal(history.world.execSync("git", ["status", "--porcelain=v1", "--untracked-files=all"], { cwd: root, encoding: "utf8" }), "");
  for (const state of ["BASELINE_UNAVAILABLE", "INTEGRATE"]) {
    const reason = state === "BASELINE_UNAVAILABLE" ? "Publication baseline UNAVAILABLE: fetch origin/main before releasing" : "Integrate origin/main first";
    await assert.rejects(versionNext({ root, status: statusOf(state, reason), runGit: history.runGit }), new RegExp(reason));
    assert.throws(() => release({ root, status: statusOf(state, reason), run }), new RegExp(reason));
  }
  assert.deepEqual(ran, []);
  assert.equal(await readFile(join(root, "package.json"), "utf8"), original);
});

test("real repository contains every release-required version and documentation marker", async () => {
  const repositoryPackage = JSON.parse(
    await readFile(join(repositoryRoot, "package.json"), "utf8")
  );
  const packageManifest = JSON.parse(
    await readFile(join(repositoryRoot, "package-manifest.json"), "utf8")
  );
  const current = repositoryPackage.version;

  assert.equal(packageManifest.version, current, "package manifest must match the repository release");

  const productRoot = join(repositoryRoot, "products");
  const productNames = await readdir(productRoot);
  for (const name of productNames) {
    const product = JSON.parse(
      await readFile(join(productRoot, name, "product.json"), "utf8")
    );
    if (product.release_status === "active") {
      assert.equal(product.version, current, `${name} must match the repository release`);
    }
  }

  const requiredMarkers = [
    {
      path: join(repositoryRoot, "README.md"),
      marker: `Current source package release: \`${current}\`. If \``
    }
  ];
  if (await pathExists(join(repositoryRoot, "Vault", "docs"))) {
    requiredMarkers.push(
      {
        path: join(repositoryRoot, "Vault", "docs", "bos-product-licensing-user-experience.md"),
        marker: `Current BOS Operations Center release: \`${current}\`.`
      },
      {
        path: join(repositoryRoot, "Vault", "docs", "marketplace-submission-assets.md"),
        marker: `Current BOS marketplace package release: \`${current}\`.`
      }
    );
  }

  for (const { path, marker } of requiredMarkers) {
    if (path !== join(repositoryRoot, "README.md") && !await pathExists(path)) continue;
    const content = await readFile(path, "utf8");
    const matches = content.split(marker).length - 1;
    assert.equal(matches, 1, `${path} must contain exactly one required release marker`);
  }
});

test("release bump updates canonical active versions and current-release documentation", async t => {
  const root = await temporaryDirectory(t, "bos-release-version-");
  await mkdir(join(root, "products", "bos"), { recursive: true });
  await mkdir(join(root, "products", "education-center"), { recursive: true });
  await mkdir(join(root, "products", "video-ads"), { recursive: true });
  await mkdir(join(root, "Vault", "docs"), { recursive: true });
  await writeJson(join(root, "package.json"), { name: "bos", version: "0.4.27" });
  await writeJson(join(root, "package-lock.json"), { version: "0.4.27", packages: { "": { version: "0.4.27" }, "node_modules/example": { version: "1.0.0" } } });
  await writeJson(join(root, "package-manifest.json"), { version: "0.4.27" });
  await writeJson(join(root, "skill-release-manifest.json"), { package: "bos-operations-center", release: "0.4.27", skills: { ada: { version: "0.0.27" } } });
  await writeJson(join(root, "products", "bos", "product.json"), {
    name: "bos", version: "0.4.27", release_status: "active"
  });
  await writeJson(join(root, "products", "education-center", "product.json"), {
    name: "education-center", version: "0.4.27", release_status: "active"
  });
  await writeJson(join(root, "products", "video-ads", "product.json"), {
    name: "video-ads", version: "0.1.3", release_status: "disabled"
  });
  await writeFile(
    join(root, "README.md"),
    "Current source package release: `0.4.27`. If `0.4.26` is installed,\nupgrade.\n"
  );
  await writeFile(
    join(root, "Vault", "docs", "bos-product-licensing-user-experience.md"),
    "Current BOS Operations Center release: `0.4.27`.\n"
  );
  await writeFile(
    join(root, "Vault", "docs", "marketplace-submission-assets.md"),
    "Current BOS marketplace package release: `0.4.27`.\n"
  );

  const result = await bumpReleaseVersion({ root });

  assert.deepEqual(result, {
    previous: "0.4.27",
    version: "0.4.28",
    activeProducts: ["bos", "education-center"]
  });
  assert.equal(JSON.parse(await readFile(join(root, "package.json"))).version, "0.4.28");
  const lock = JSON.parse(await readFile(join(root, "package-lock.json")));
  assert.equal(lock.version, "0.4.28");
  assert.equal(lock.packages[""].version, "0.4.28");
  assert.equal(lock.packages["node_modules/example"].version, "1.0.0");
  const skills = JSON.parse(await readFile(join(root, "skill-release-manifest.json")));
  assert.equal(skills.release, "0.4.28", "the skill release manifest names the package release");
  assert.equal(skills.skills.ada.version, "0.0.27", "skill versions advance only through skill:version");
  assert.equal(
    JSON.parse(await readFile(join(root, "products", "education-center", "product.json"))).version,
    "0.4.28"
  );
  assert.equal(
    JSON.parse(await readFile(join(root, "products", "video-ads", "product.json"))).version,
    "0.1.3"
  );
  assert.match(await readFile(join(root, "README.md"), "utf8"), /release: `0\.4\.28`\. If `0\.4\.27`/);
  assert.match(
    await readFile(join(root, "Vault", "docs", "bos-product-licensing-user-experience.md"), "utf8"),
    /Current BOS Operations Center release: `0\.4\.28`\./
  );
  assert.match(
    await readFile(join(root, "Vault", "docs", "marketplace-submission-assets.md"), "utf8"),
    /Current BOS marketplace package release: `0\.4\.28`\./
  );
});

test("an already-prepared release must advance only the last component of published main", async t => {
  const root = await temporaryDirectory(t, "prepared-");
  for (const name of ["products/bos", "products/education-center", "source/component"]) {
    await mkdir(join(root, name), { recursive: true });
  }
  const setVersion = async version => {
    await writeJson(join(root, "package.json"), { name: "bos-operations-center", version });
    await writeJson(join(root, "package-lock.json"), { version, packages: { "": { version } } });
    await writeJson(join(root, "package-manifest.json"), { package: "bos-operations-center", version });
    for (const name of ["bos", "education-center"]) {
      await writeJson(join(root, "products", name, "product.json"), { name, version, release_status: "active" });
    }
  };
  await setVersion("0.0.211");
  await writeFile(join(root, "README.md"), "Current source package release: `0.0.211`. If `0.0.210` is installed,\nupgrade.\n");
  const component = '---\nname: component\ndescription: Synthetic independently versioned component.\nmetadata:\n  version: "1.0.9"\n  requires: "{}"\n---\n';
  await writeFile(join(root, "source/component/SKILL.md"), component);
  const history = publishedHistory(root);
  await writeFile(join(root, "source/component/SKILL.md"), component + "Changed.\n");
  history.repository.commit({ message: "unpublished change" });
  // Origin, read through ls-remote for the prepared version's release branch.
  const origin = history.world.repository("origin", { bare: true, url: "https://example.invalid/synthetic.git" });
  history.repository.setConfig("remote.origin.url", "https://example.invalid/synthetic.git");
  const bump = () => versionNext({ root, status: statusOf("PREPARE"), runGit: history.runGit });
  assert.match(await bump(), /Bumped release 0\.0\.211 -> 0\.0\.212/);
  assert.match(await readFile(join(root, "README.md"), "utf8"), /release: `0\.0\.212`\. If `0\.0\.211`/);
  assert.match(await bump(), /Release 0\.0\.212 is already prepared/);
  assert.equal(JSON.parse(await readFile(join(root, "package.json"), "utf8")).version, "0.0.212");
  for (const args of [["patch"], ["minor"], ["--release-line", "any"]]) {
    await assert.rejects(versionNext({ root, args, status: statusOf("PREPARE"), runGit: history.runGit }), /takes no arguments/);
  }
  assert.equal(JSON.parse(await readFile(join(root, "package.json"), "utf8")).version, "0.0.212");
  // A prepared version whose release branch already exists on origin (its CI failed) is never
  // reused: the fix-forward advances the last component again, from the prepared version.
  assert.match(await bump(), /Release 0\.0\.212 is already prepared/, "no release branch yet: the prepared version stays");
  origin.refs.set("refs/heads/release/0.0.212", history.repository.headCommit());
  assert.match(await bump(), /Bumped release 0\.0\.212 -> 0\.0\.213/);
  assert.match(await readFile(join(root, "README.md"), "utf8"), /release: `0\.0\.213`\. If `0\.0\.212`/);
  assert.match(await bump(), /Release 0\.0\.213 is already prepared/);
  assert.equal(JSON.parse(await readFile(join(root, "package.json"), "utf8")).version, "0.0.213");
  // A prepared version that changes another component cannot pass as prepared.
  for (const version of ["0.1.0", "1.0.0", "0.1.212"]) {
    await setVersion(version);
    await assert.rejects(bump(), /must advance only the last component of published 0\.0\.211/, version);
  }
  assert.equal(await readFile(join(root, "source/component/SKILL.md"), "utf8"), component + "Changed.\n");
});

for (const present of [[], ["licensing"], ["marketplace"]]) {
  test(`release bump works without private maintainer documents (${present.join(",") || "none"})`, async t => {
    const root = await temporaryDirectory(t, "bos-public-release-");
    await mkdir(join(root, "products/bos"), { recursive: true });
    await mkdir(join(root, "Vault/docs"), { recursive: true });
    await writeJson(join(root, "package.json"), { version: "1.2.3" });
    await writeJson(join(root, "package-manifest.json"), { version: "1.2.3" });
    await writeJson(join(root, "products/bos/product.json"), { name: "bos", version: "1.2.3", release_status: "active" });
    await writeFile(join(root, "README.md"), "Current source package release: `1.2.3`. If `1.2.2` is installed,");
    const docs = {
      licensing: ["bos-product-licensing-user-experience.md", "Current BOS Operations Center release: `1.2.3`."],
      marketplace: ["marketplace-submission-assets.md", "Current BOS marketplace package release: `1.2.3`."]
    };
    for (const name of present) await writeFile(join(root, "Vault/docs", docs[name][0]), docs[name][1]);
    assert.equal((await bumpReleaseVersion({ root })).version, "1.2.4");
    assert.equal(JSON.parse(await readFile(join(root, "package.json"))).version, "1.2.4");
    for (const [name, [file]] of Object.entries(docs)) {
      const path = join(root, "Vault/docs", file);
      if (present.includes(name)) assert.match(await readFile(path, "utf8"), /1\.2\.4/);
      else assert.equal(await pathExists(path), false, "must not fabricate private documents");
    }
  });
}

test("malformed existing private notes fail before any release file changes", async t => {
  const root = await temporaryDirectory(t, "bos-release-invalid-note-");
  await mkdir(join(root, "products/bos"), { recursive: true });
  await mkdir(join(root, "Vault/docs"), { recursive: true });
  await writeJson(join(root, "package.json"), { version: "1.2.3" });
  await writeJson(join(root, "package-manifest.json"), { version: "1.2.3" });
  await writeJson(join(root, "products/bos/product.json"), { name: "bos", version: "1.2.3", release_status: "active" });
  const readme = "Current source package release: `1.2.3`. If `1.2.2` is installed,";
  await writeFile(join(root, "README.md"), readme);
  const note = join(root, "Vault/docs/bos-product-licensing-user-experience.md");
  await writeFile(note, "An existing note without its version marker.");
  await assert.rejects(bumpReleaseVersion({ root }), /expected exactly one release marker/);
  assert.equal(JSON.parse(await readFile(join(root, "package.json"))).version, "1.2.3");
  assert.equal(await readFile(join(root, "README.md"), "utf8"), readme);
  assert.equal(await readFile(note, "utf8"), "An existing note without its version marker.");
});

test("a release with committed work runs the deterministic release check and no model step", async () => {
  const ran = [];
  assert.equal(release({ root: "/synthetic/root", status: statusOf("PREPARE"), run: (where, script) => { ran.push([where, script]); return 0; } }), 0);
  assert.deepEqual(ran, [["/synthetic/root", "release:check"]]);
  assert.equal(release({ status: statusOf("PREPARE"), run: () => 3 }), 3, "the release check's exit status is the release's");
  // The release reads only the deterministic release tool and check; it names no model step.
  const source = await readFile(join(repositoryRoot, "scripts/release.mjs"), "utf8");
  assert.doesNotMatch(source, /tools\/vitr|vitr (propose|review|ask)/);
  const scripts = JSON.parse(await readFile(join(repositoryRoot, "package.json"), "utf8")).scripts;
  assert.equal(scripts.release, "node scripts/release.mjs");
  assert.doesNotMatch(scripts["release:check"], /vitr/);
});
