import assert from "node:assert/strict";
import { access, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile, rename } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { parseImportArguments } from "../scripts/import-skill.mjs";
import { fetchPinnedGitSkills, importReceiptFile, materializeSkillImport, maxImportFiles, maxImportSkills, readPinnedGitSkills } from "../scripts/lib/skill-import.mjs";
import { checkSkillReleaseHistory, sha256, skillManifestFile, skillVersionRestarts } from "../scripts/lib/skill-release.mjs";
import { runtimeRepository } from "../scripts/lib/runtime-skill-export.mjs";
import { writeSkillMetadata } from "../scripts/lib/skill-metadata.mjs";
import { stableJson } from "../scripts/lib/package-model.mjs";
import { FakeGitWorld } from "./helpers/fake-git.mjs";

const text = (name, version, requires = {}) => writeSkillMetadata(`---\nname: ${name}\ndescription: Synthetic import fixture for versioned complete skill directories.\n---\n\nRead supporting files.\n`, { version, requires });

// Working files stay under this checkout's Vault/tmp/<workflow>/, as .md/.txt/.json only.
const scratch = fileURLToPath(new URL("../Vault/tmp/skill-import-tests/", import.meta.url));

async function workspace(t) {
  await mkdir(scratch, { recursive: true });
  const base = await mkdtemp(join(scratch, "fixture-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  await mkdir(join(base, "source"));
  return base;
}

async function releaseFixture(base, { version = "1.0.0", mutate, gitDirectory, parentCommit, root = "alpha", repository = "https://example.test/skills.git", packageName = "fixture", dependency = "beta", dependencyVersion = "1.0.0", proto = false } = {}) {
  const entries = {
    "package.json": { bytes: Buffer.from(stableJson({ name: packageName, version: "2.0.0" })), mode: "100644" },
    [`source/${root}/SKILL.md`]: { bytes: Buffer.from(text(root, version, { [dependency]: dependencyVersion })), mode: "100644" },
    // An executable-mode supporting file; fixtures keep .md/.txt/.json names because the
    // importer materializes them under Vault/tmp.
    [`source/${root}/scripts/run.txt`]: { bytes: Buffer.from("Synthetic executable-mode support.\n"), mode: "100755" },
    ...(proto ? { [`source/${root}/__proto__`]: { bytes: Buffer.from("An ordinary named supporting file.\n"), mode: "100644" } } : {}),
    [`source/${dependency}/SKILL.md`]: { bytes: Buffer.from(text(dependency, dependencyVersion)), mode: "100644" },
    [`source/${dependency}/references/read.md`]: { bytes: Buffer.from("Synthetic supporting reference.\n"), mode: "100644" }
  };
  const manifest = { package: packageName, release: "2.0.0", skills: {} };
  for (const name of [root, dependency]) {
    const files = Object.fromEntries(Object.entries(entries).filter(([path]) => path.startsWith(`source/${name}/`)).map(([path, row]) => [path.slice(`source/${name}/`.length), { sha256: sha256(row.bytes), mode: row.mode === "100755" ? 0o755 : 0o644 }]));
    manifest.skills[name] = { version: name === root ? version : dependencyVersion, requires: name === root ? { [dependency]: dependencyVersion } : {}, path: `source/${name}`, files, effective: { fixture: "a".repeat(64) } };
  }
  if (mutate) mutate({ manifest, entries });
  entries[skillManifestFile] = { bytes: Buffer.from(stableJson(manifest)), mode: "100644" };
  // A release repository in the in-process fake: real Git object ids, no repository on disk.
  let store = gitDirectory && stores.get(gitDirectory);
  if (!store) {
    const world = new FakeGitWorld(), directory = join(base, `release-objects-${stores.size + 1}`);
    store = { world, directory, repository: world.repository(directory, { gitDir: directory, bare: true }) };
    stores.set(directory, store);
  }
  const files = Object.fromEntries(Object.entries(entries).map(([path, row]) => [path, { bytes: row.bytes, mode: row.mode }]));
  const commit = store.repository.commit({ files, parents: parentCommit ? [parentCommit] : [], ref: "refs/heads/main", message: "Synthetic release fixture" });
  const pin = { repository, commit, release: "2.0.0", skill: root, version };
  return { directory: store.directory, world: store.world, git: store.world.exec, pin, manifest };
}

const stores = new Map();
const readRelease = (fixture, pin = fixture.pin, options = {}) => readPinnedGitSkills(fixture.directory, pin, { git: fixture.git, ...options });
const historyOf = candidate => checkSkillReleaseHistory(candidate.manifest, candidate.directory, { git: candidate.git });

test("committed-candidate history rejects same-version support or generated-guidance changes, and permits reuse and bumps", async t => {
  const base = await workspace(t);
  for (const mode of ["support", "guidance", "reuse", "bump"]) {
    const previous = await releaseFixture(base);
    const candidate = await releaseFixture(base, { gitDirectory: previous.directory, parentCommit: previous.pin.commit, version: mode === "bump" ? "1.0.1" : "1.0.0", mutate: ({ manifest, entries }) => {
      manifest.release = "2.0.1";
      if (mode === "guidance") manifest.skills.alpha.effective.fixture = "b".repeat(64);
      if (mode === "support" || mode === "bump") {
        entries["source/alpha/scripts/run.txt"].bytes = Buffer.from("Changed synthetic executable-mode support.\n");
        manifest.skills.alpha.files["scripts/run.txt"].sha256 = sha256(entries["source/alpha/scripts/run.txt"].bytes);
      }
    } });
    const check = historyOf(candidate);
    if (["support", "guidance"].includes(mode)) await assert.rejects(check, /strictly newer/);
    else await assert.doesNotReject(check);
  }
});

test("committed history retains retired skill identities and version floors across multiple absent catalogs", async t => {
  const base = await workspace(t);
  for (const mode of ["changed", "downgrade", "reuse", "bump"]) {
    const previous = await releaseFixture(base, { version: "1.2.0" });
    let parent = previous;
    for (const release of ["2.0.1", "2.0.2"]) parent = await releaseFixture(base, { gitDirectory: previous.directory, parentCommit: parent.pin.commit, mutate: ({ manifest, entries }) => {
      manifest.release = release; delete manifest.skills.alpha;
      for (const path of Object.keys(entries)) if (path.startsWith("source/alpha/")) delete entries[path];
    } });
    const candidate = await releaseFixture(base, { gitDirectory: previous.directory, parentCommit: parent.pin.commit, version: mode === "downgrade" ? "1.1.9" : mode === "bump" ? "1.2.1" : "1.2.0", mutate: ({ manifest, entries }) => {
      manifest.release = "2.0.3";
      if (["changed", "bump"].includes(mode)) {
        entries["source/alpha/scripts/run.txt"].bytes = Buffer.from("Changed synthetic executable-mode support.\n");
        manifest.skills.alpha.files["scripts/run.txt"].sha256 = sha256(entries["source/alpha/scripts/run.txt"].bytes);
      }
    } });
    const check = historyOf(candidate);
    if (["changed", "downgrade"].includes(mode)) await assert.rejects(check, /strictly newer/, mode);
    else await assert.doesNotReject(check, mode);
  }
});

test("committed history retains returning product-specific effective guidance identities", async t => {
  const base = await workspace(t);
  for (const mode of ["changed", "reuse", "bump"]) {
    const previous = await releaseFixture(base);
    const absent = await releaseFixture(base, { gitDirectory: previous.directory, parentCommit: previous.pin.commit, mutate: ({ manifest }) => {
      manifest.release = "2.0.1"; delete manifest.skills.alpha.effective.fixture;
    } });
    const candidate = await releaseFixture(base, { gitDirectory: previous.directory, parentCommit: absent.pin.commit, version: mode === "bump" ? "1.0.1" : "1.0.0", mutate: ({ manifest }) => {
      manifest.release = "2.0.2";
      if (mode !== "reuse") manifest.skills.alpha.effective.fixture = "b".repeat(64);
    } });
    const check = historyOf(candidate);
    if (mode === "changed") await assert.rejects(check, /strictly newer/);
    else await assert.doesNotReject(check);
  }
});

test("exact Git commit/release import preserves the entire transitive body, support files and executable modes", async t => {
  const base = await workspace(t), fixture = await releaseFixture(base);
  const release = await readRelease(fixture, fixture.pin);
  const target = join(base, "source/imports/fixture");
  const result = await materializeSkillImport(release, { repositoryRoot: base, target });
  assert.equal(result.status, "imported");
  assert.deepEqual(Object.keys(result.receipt.skills), ["alpha", "beta"]);
  assert.match(await readFile(join(target, "beta/references/read.md"), "utf8"), /supporting reference/);
  assert.equal((await lstat(join(target, "alpha/scripts/run.txt"))).mode & 0o111, 0o111);
  assert.equal(JSON.parse(await readFile(join(target, importReceiptFile), "utf8")).pin.commit, fixture.pin.commit);
  assert.equal((await materializeSkillImport(release, { repositoryRoot: base, target })).status, "already_current");
  await assert.rejects(readRelease(fixture, { ...fixture.pin, release: "2.0.1" }), /release/);
  await assert.rejects(readRelease(fixture, { ...fixture.pin, commit: "f".repeat(40) }));
});

test("fetched symlinks, traversal, extra, missing and tampered files fail before any destination write", async t => {
  const base = await workspace(t);
  const mutations = [
    ({ entries }) => { entries["source/alpha/scripts/run.txt"].mode = "120000"; },
    ({ manifest }) => { manifest.skills.alpha.path = "source/../outside"; },
    ({ entries }) => { entries["source/alpha/extra.md"] = { bytes: Buffer.from("Extra"), mode: "100644" }; },
    ({ entries }) => { delete entries["source/beta/references/read.md"]; },
    ({ entries }) => { entries["source/alpha/scripts/run.txt"].bytes = Buffer.from("Changed"); },
    ({ manifest }) => { manifest.skills.alpha.requires.beta = "3.0.0"; },
    ({ entries }) => { entries["package.json"].bytes = Buffer.from(stableJson({ name: "fixture", version: "9.0.0" })); }
  ];
  for (const mutate of mutations) {
    const fixture = await releaseFixture(base, { mutate });
    await assert.rejects(readRelease(fixture, fixture.pin));
    await assert.rejects(access(join(base, "source/imports")));
  }
});

test("aggregate empty-file inventories and an expired overall deadline are refused before materialization", async t => {
  const base = await workspace(t);
  const fixture = await releaseFixture(base, { mutate: ({ manifest }) => {
    for (let index = 0; index < maxImportFiles; index++) manifest.skills.alpha.files[`empty-${index}`] = { sha256: sha256(Buffer.alloc(0)), mode: 0o644 };
  } });
  await assert.rejects(readRelease(fixture, fixture.pin), /aggregate file limit/);
  await assert.rejects(readRelease(fixture, fixture.pin, { deadline: 0 }), /overall deadline/);
  const wide = await releaseFixture(base, { mutate: ({ manifest }) => {
    manifest.skills.alpha.requires = {};
    for (let index = 0; index < maxImportSkills; index++) {
      const name = `extra-${index}`;
      manifest.skills.alpha.requires[name] = "1.0.0";
      manifest.skills[name] = { ...structuredClone(manifest.skills.beta), path: `source/${name}` };
    }
  } });
  await assert.rejects(readRelease(wide, wide.pin), /aggregate closure limit/);
  await assert.rejects(access(join(base, "source/imports")));
});

test("source import preserves authored conflicts, rejects same-version changes and rolls back interrupted replacement", async t => {
  const base = await workspace(t), fixture = await releaseFixture(base);
  const original = await readRelease(fixture, fixture.pin);
  const target = join(base, "source/imports/fixture");
  await materializeSkillImport(original, { repositoryRoot: base, target });
  const updatedFixture = await releaseFixture(base, { version: "1.0.1" });
  const update = await readRelease(updatedFixture, updatedFixture.pin);
  const authored = join(target, "alpha/authored.md"); await writeFile(authored, "Preserve this work.\n");
  await assert.rejects(materializeSkillImport(update, { repositoryRoot: base, target }), /authored changes/);
  assert.equal(await readFile(authored, "utf8"), "Preserve this work.\n"); await rm(authored);
  const sameVersion = structuredClone(update); sameVersion.pin.version = "1.0.0"; sameVersion.skills.alpha.version = "1.0.0";
  await assert.rejects(materializeSkillImport(sameVersion, { repositoryRoot: base, target }), /newer version/);
  let calls = 0;
  await assert.rejects(materializeSkillImport(update, { repositoryRoot: base, target, renamePath: async (...args) => { if (++calls === 2) throw new Error("Synthetic rename interruption"); return rename(...args); } }), /interruption/);
  assert.match(await readFile(join(target, "alpha/SKILL.md"), "utf8"), /version: "1.0.0"/);
  assert.equal((await materializeSkillImport(update, { repositoryRoot: base, target })).status, "imported");
  assert.deepEqual(await readdir(dirname(target)), ["fixture"]);
});

test("an existing Ada import from the canonical source updates from a retired 1.0.x label to the 0.0.6 restart; every other downgrade stays refused", async t => {
  const canonical = { root: "ada", repository: skillVersionRestarts.ada.repository, packageName: skillVersionRestarts.ada.package };
  const reader = base => async options => { const fixture = await releaseFixture(base, options); return readRelease(fixture, fixture.pin); };
  const base = await workspace(t), read = reader(base), ada = join(base, "source/imports/ada");
  await materializeSkillImport(await read({ ...canonical, version: "1.0.6" }), { repositoryRoot: base, target: ada });
  for (const version of ["0.0.5", "1.0.3"]) {
    await assert.rejects(materializeSkillImport(await read({ ...canonical, version }), { repositoryRoot: base, target: ada }), /newer version/);
  }
  assert.equal((await materializeSkillImport(await read({ ...canonical, version: "0.0.6" }), { repositoryRoot: base, target: ada })).status, "imported");
  assert.match(await readFile(join(ada, "ada/SKILL.md"), "utf8"), /version: "0.0.6"/);
  await assert.rejects(materializeSkillImport(await read({ ...canonical, version: "0.0.5" }), { repositoryRoot: base, target: ada }), /newer version/);
  // After the restart, the retired 1.0.0-1.0.6 labels stay unusable; versions past either end still update.
  for (const version of ["1.0.0", "1.0.3", "1.0.6"]) {
    await assert.rejects(materializeSkillImport(await read({ ...canonical, version }), { repositoryRoot: base, target: ada }), /newer version/);
    assert.match(await readFile(join(ada, "ada/SKILL.md"), "utf8"), /version: "0.0.6"/);
  }
  for (const version of ["0.0.7", "1.0.7"]) {
    const restartedBase = await workspace(t), readRestarted = reader(restartedBase), target = join(restartedBase, "source/imports/ada");
    await materializeSkillImport(await readRestarted({ ...canonical, version: "0.0.6" }), { repositoryRoot: restartedBase, target });
    assert.equal((await materializeSkillImport(await readRestarted({ ...canonical, version }), { repositoryRoot: restartedBase, target })).status, "imported");
  }
  // An "ada" skill from another repository or package keeps the strict floor.
  for (const source of [{ root: "ada" }, { ...canonical, packageName: "fixture" }]) {
    const other = await workspace(t), readOther = reader(other), target = join(other, "source/imports/ada");
    await materializeSkillImport(await readOther({ ...source, version: "1.0.6" }), { repositoryRoot: other, target });
    await assert.rejects(materializeSkillImport(await readOther({ ...source, version: "0.0.6" }), { repositoryRoot: other, target }), /newer version/);
  }
  // Other skills keep their floors even from the canonical source.
  const other = await workspace(t), readOther = reader(other), alpha = join(other, "source/imports/alpha");
  await materializeSkillImport(await readOther({ repository: canonical.repository, packageName: canonical.packageName, version: "1.0.6" }), { repositoryRoot: other, target: alpha });
  await assert.rejects(materializeSkillImport(await readOther({ repository: canonical.repository, packageName: canonical.packageName, version: "0.0.6" }), { repositoryRoot: other, target: alpha }), /newer version/);
});

test("listed 1.0.x skills from the canonical source restart on 0.0.x at root and transitive positions; foreign, unlisted and retired imports stay refused", async t => {
  const canonical = { repository: skillVersionRestarts.planning.repository, packageName: skillVersionRestarts.planning.package };
  const reader = base => async options => { const fixture = await releaseFixture(base, options); return readRelease(fixture, fixture.pin); };
  // Root position: planning 1.0.16 restarts at 0.0.16; its transitive dependency bos-mcp-client 1.0.16 restarts at 0.0.16.
  const release = (version, dependencyVersion, source = canonical) => ({ ...source, root: "planning", version, dependency: "bos-mcp-client", dependencyVersion });
  const base = await workspace(t), read = reader(base), target = join(base, "source/imports/planning");
  await materializeSkillImport(await read(release("1.0.16", "1.0.16")), { repositoryRoot: base, target });
  await assert.rejects(materializeSkillImport(await read(release("0.0.15", "0.0.16")), { repositoryRoot: base, target }), /newer version/);
  await assert.rejects(materializeSkillImport(await read(release("0.0.16", "0.0.15")), { repositoryRoot: base, target }), /newer version: bos-mcp-client/);
  assert.equal((await materializeSkillImport(await read(release("0.0.16", "0.0.16")), { repositoryRoot: base, target })).status, "imported");
  assert.match(await readFile(join(target, "planning/SKILL.md"), "utf8"), /version: "0.0.16"/);
  assert.match(await readFile(join(target, "bos-mcp-client/SKILL.md"), "utf8"), /version: "0.0.16"/);
  // Retired labels stay unusable after the restart, at root and transitive positions; later 0.0.x versions update.
  await assert.rejects(materializeSkillImport(await read(release("1.0.16", "0.0.16")), { repositoryRoot: base, target }), /newer version/);
  await assert.rejects(materializeSkillImport(await read(release("0.0.17", "1.0.16")), { repositoryRoot: base, target }), /newer version: bos-mcp-client/);
  assert.equal((await materializeSkillImport(await read(release("0.0.17", "0.0.17")), { repositoryRoot: base, target })).status, "imported");
  // Another repository or package keeps the strict floor for the same listed names.
  for (const source of [{ repository: "https://example.test/skills.git", packageName: "fixture" }, { ...canonical, packageName: "fixture" }]) {
    const other = await workspace(t), readOther = reader(other), otherTarget = join(other, "source/imports/planning");
    await materializeSkillImport(await readOther(release("1.0.16", "1.0.16", source)), { repositoryRoot: other, target: otherTarget });
    await assert.rejects(materializeSkillImport(await readOther(release("0.0.16", "0.0.16", source)), { repositoryRoot: other, target: otherTarget }), /newer version/);
  }
  // Unlisted skills keep their floors even from the canonical source.
  const other = await workspace(t), readOther = reader(other), alpha = join(other, "source/imports/alpha");
  await materializeSkillImport(await readOther({ ...canonical, version: "1.0.16" }), { repositoryRoot: other, target: alpha });
  await assert.rejects(materializeSkillImport(await readOther({ ...canonical, version: "0.0.16" }), { repositoryRoot: other, target: alpha }), /newer version/);
});

test("the restart's canonical source is the runtime export repository", () => {
  assert.equal(skillVersionRestarts.ada.repository, runtimeRepository);
});

test("imports refuse existing authored roots, symlink destinations, installed paths and mutable pin arguments", async t => {
  const base = await workspace(t), fixture = await releaseFixture(base), release = await readRelease(fixture, fixture.pin);
  const target = join(base, "source/authored"); await mkdir(target); await writeFile(join(target, "keep.md"), "Keep");
  await assert.rejects(materializeSkillImport(release, { repositoryRoot: base, target }), /authored/);
  await symlink(target, join(base, "source/link"));
  await assert.rejects(materializeSkillImport(release, { repositoryRoot: base, target: join(base, "source/link/import") }), /Unsafe source destination/);
  await assert.rejects(materializeSkillImport(release, { repositoryRoot: base, target: join(base, ".codex/skills/fixture") }), /source/);
  const args = ["--repository", fixture.pin.repository, "--commit", fixture.pin.commit, "--release", fixture.pin.release, "--skill", "alpha@1.0.0", "--target", "source/imports/fixture"];
  assert.equal(parseImportArguments(args).pin.commit, fixture.pin.commit);
  assert.throws(() => parseImportArguments(args.map(value => value === fixture.pin.commit ? "main" : value)), /immutable/);
  assert.throws(() => parseImportArguments([...args, "--release", "2.0.1"]), /duplicate/);
});

test("global canonical names conflict before source mutation, including exact dependencies in other import targets", async t => {
  const base = await workspace(t), fixture = await releaseFixture(base), release = await readRelease(fixture, fixture.pin);
  const existing = join(base, "source/platform/beta");
  await mkdir(existing, { recursive: true });
  const authored = text("beta", "9.0.0");
  await writeFile(join(existing, "SKILL.md"), authored);
  const target = join(base, "source/imports/fixture");
  await assert.rejects(materializeSkillImport(release, { repositoryRoot: base, target }), /Canonical skill name conflict: beta@9.0.0/);
  assert.equal(await readFile(join(existing, "SKILL.md"), "utf8"), authored);
  await assert.rejects(access(target));
  await rm(join(base, "source/platform"), { recursive: true });
  await materializeSkillImport(release, { repositoryRoot: base, target });
  const secondTarget = join(base, "source/imports/second");
  await assert.rejects(materializeSkillImport(release, { repositoryRoot: base, target: secondTarget }), /Canonical skill name conflict: alpha@1.0.0/);
  await assert.rejects(access(secondTarget));
  assert.equal((await materializeSkillImport(release, { repositoryRoot: base, target })).status, "already_current");
});

test("concurrent source replacement after preflight is detected and its authored work survives rollback", async t => {
  const base = await workspace(t), fixture = await releaseFixture(base), release = await readRelease(fixture, fixture.pin);
  const target = join(base, "source/imports/fixture");
  await materializeSkillImport(release, { repositoryRoot: base, target });
  const next = await releaseFixture(base, { version: "1.0.1" }), update = await readRelease(next, next.pin);
  const displaced = `${target}-concurrent-original`;
  let changed = false;
  await assert.rejects(materializeSkillImport(update, { repositoryRoot: base, target, renamePath: async (...args) => {
    if (!changed) { changed = true; await rename(target, displaced); await mkdir(target); await writeFile(join(target, "authored.md"), "Concurrent work survives.\n"); }
    return rename(...args);
  } }), /authored|concurrently replaced/);
  assert.equal(await readFile(join(target, "authored.md"), "utf8"), "Concurrent work survives.\n");
  assert.match(await readFile(join(displaced, "alpha/SKILL.md"), "utf8"), /version: "1.0.0"/);
});

test("a supporting file named __proto__ is read as an ordinary own inventory entry", async t => {
  const base = await workspace(t), fixture = await releaseFixture(base, { proto: true });
  const release = await readRelease(fixture);
  assert.equal(Object.hasOwn(release.files, "alpha/__proto__"), true);
  assert.match(release.files["alpha/__proto__"].bytes.toString("utf8"), /ordinary named supporting file/);
  assert.equal(Object.hasOwn(release.skills.alpha.files, "__proto__"), true);
  assert.equal(Object.getPrototypeOf(release.files), null);
});

// The importer fetches the exact pin into the one canonical checkout's object database
// (owner direction, Cody, 2026-12-10: no throw-away repositories). These cases drive it
// against the in-process fake and prove the checkout's refs, HEAD, configuration, working
// files, shallow state and FETCH_HEAD stay unchanged on success, failure and timeout.
async function canonicalCheckout(t) {
  const base = await workspace(t), fixture = await releaseFixture(base), world = fixture.world;
  const upstream = world.repository("upstream", { gitDir: join(base, "upstream-objects"), bare: true, url: fixture.pin.repository });
  upstream.refs.set("refs/heads/main", fixture.pin.commit);
  const canonical = world.repository("canonical", { root: join(base, "canonical") });
  canonical.write("README.md", "Canonical line\n");
  const head = canonical.commit({ message: "canonical" });
  canonical.refs.set("refs/remotes/origin/main", head);
  canonical.setConfig("remote.origin.url", "https://example.test/canonical.git");
  canonical.fetchHead = head;
  const state = () => JSON.stringify({ refs: [...canonical.refs].sort(), head: canonical.head, config: [...canonical.config].sort(),
    shallow: canonical.shallow, fetchHead: canonical.fetchHead, files: [...canonical.files].map(([path, row]) => [path, row.mode, row.bytes.toString("base64")]),
    repositories: [...world.repositories.keys()].sort() });
  const calls = [];
  const environments = [];
  const git = async (file, args, options) => { calls.push(args); environments.push(options?.env ?? {}); return world.exec(file, args, options); };
  return { base, fixture, world, canonical, state, calls, environments, git, before: state() };
}

test("the importer fetches the exact pin into the canonical object database without a ref, depth or FETCH_HEAD", async t => {
  const { fixture, canonical, state, calls, git, before } = await canonicalCheckout(t);
  const release = await fetchPinnedGitSkills(fixture.pin, { gitDirectory: canonical.gitDir, git });
  assert.deepEqual(Object.keys(release.skills), ["alpha", "beta"]);
  assert.equal(release.pin.commit, fixture.pin.commit);
  assert.deepEqual(calls[0].slice(4), ["config", "--local", "--includes", "--name-only", "--list"]);
  assert.deepEqual(calls[1], ["-c", "core.hooksPath=/dev/null", "--git-dir", canonical.gitDir, "-c", "protocol.allow=never", "-c", "protocol.https.allow=always",
    "-c", "protocol.file.allow=never", "-c", "protocol.ext.allow=never", "-c", "credential.helper=", "-c", "http.extraHeader=",
    "fetch", "--no-tags", "--no-write-fetch-head", fixture.pin.repository, fixture.pin.commit]);
  assert.deepEqual(calls[2].slice(4), ["rev-parse", "--verify", "--quiet", `${fixture.pin.commit}^{commit}`]);
  for (const args of calls) {
    assert.equal(args[3], canonical.gitDir, "every Git command reads the canonical object database");
    assert.equal(args.some(arg => /^--(depth|deepen|shallow-)/u.test(arg) || arg === "init" || arg === "clone" || arg === "--bare"), false, args.join(" "));
    assert.equal(args.some(arg => /^\+|:refs\//u.test(arg)), false, "no destination ref");
  }
  assert.equal(state(), before, "no ref, HEAD, configuration, working file, shallow state, FETCH_HEAD or repository changed");
});

test("the checkout's own configuration never shapes the import transport", async t => {
  const { fixture, canonical, state, calls, environments, git } = await canonicalCheckout(t);
  // The caller's askpass, SSH, proxy and injected-configuration variables never reach Git.
  const saved = { ...process.env };
  t.after(() => { for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]; Object.assign(process.env, saved); });
  Object.assign(process.env, { GIT_ASKPASS: "/synthetic/askpass", SSH_ASKPASS: "/synthetic/askpass", GIT_SSH_COMMAND: "synthetic-ssh",
    GIT_PROXY_COMMAND: "synthetic-proxy", GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "url.ssh://example.test/.insteadOf", GIT_CONFIG_VALUE_0: "https://example.test/",
    GIT_CONFIG_PARAMETERS: "'http.extraheader'='Authorization: synthetic'" });
  await fetchPinnedGitSkills(fixture.pin, { gitDirectory: canonical.gitDir, git });
  for (const env of environments) {
    for (const key of ["GIT_ASKPASS", "SSH_ASKPASS", "GIT_SSH_COMMAND", "GIT_PROXY_COMMAND", "GIT_CONFIG_COUNT", "GIT_CONFIG_KEY_0", "GIT_CONFIG_VALUE_0", "GIT_CONFIG_PARAMETERS"])
      assert.equal(key in env, false, key);
    assert.equal(env.GIT_CONFIG_GLOBAL, "/dev/null"); assert.equal(env.GIT_CONFIG_NOSYSTEM, "1"); assert.equal(env.GIT_TERMINAL_PROMPT, "0");
  }
  // Local URL rewrites, HTTP settings (extra headers included) and credential settings refuse
  // the import before any fetch, and the checkout stays exactly as it was.
  for (const [key, value] of [["url.ssh://git@example.test/.insteadOf", "https://example.test/"], ["url.https://other.example/.insteadOf", "https://example.test/"],
    ["http.extraHeader", "Authorization: synthetic"], ["http.https://example.test/.extraHeader", "Authorization: synthetic"],
    ["credential.helper", "store"], ["credential.https://example.test.username", "synthetic"], ["core.askPass", "/synthetic/askpass"]]) {
    canonical.setConfig(key, value);
    const before = state();
    calls.length = 0;
    await assert.rejects(fetchPinnedGitSkills(fixture.pin, { gitDirectory: canonical.gitDir, git }), /configuration would shape the import transport/, key);
    assert.equal(calls.some(args => args.includes("fetch")), false, `${key}: nothing was fetched`);
    assert.equal(state(), before, key);
    canonical.config.delete(key);
  }
  // The checkout's other settings, such as its own SSH command for its origin, are untouched and permitted:
  // the import admits only HTTPS, so no SSH command can run.
  canonical.setConfig("core.sshCommand", "ssh -i synthetic");
  await fetchPinnedGitSkills(fixture.pin, { gitDirectory: canonical.gitDir, git });
});

test("a failed, timed-out or unresolved fetch leaves the canonical checkout unchanged and deletes nothing", async t => {
  const { fixture, world, canonical, state, git, before } = await canonicalCheckout(t);
  const objects = world.objects.size;
  await assert.rejects(fetchPinnedGitSkills({ ...fixture.pin, repository: "https://example.test/missing.git" }, { gitDirectory: canonical.gitDir, git }), /does not appear to be a git repository/);
  assert.equal(state(), before);
  const timedOut = async (file, args, options) => {
    if (args.includes("fetch")) throw Object.assign(new Error("Command failed: git fetch (timed out)"), { killed: true, signal: "SIGTERM" });
    return world.exec(file, args, options);
  };
  await assert.rejects(fetchPinnedGitSkills(fixture.pin, { gitDirectory: canonical.gitDir, git: timedOut }), /timed out/);
  assert.equal(state(), before);
  await assert.rejects(fetchPinnedGitSkills(fixture.pin, { gitDirectory: canonical.gitDir, git, deadline: 0 }), /overall deadline/);
  await assert.rejects(fetchPinnedGitSkills({ ...fixture.pin, commit: "f".repeat(40) }, { gitDirectory: canonical.gitDir, git }), /couldn't find remote ref/);
  assert.equal(state(), before);
  assert.equal(world.objects.size, objects, "the shared object database keeps every object");
});

test("the fetch path keeps the immutable pin and content integrity rejections", async t => {
  const { base, fixture, canonical, state, git, before } = await canonicalCheckout(t);
  for (const pin of [{ ...fixture.pin, repository: "http://example.test/skills.git" }, { ...fixture.pin, repository: "https://user:secret@example.test/skills.git" },
    { ...fixture.pin, commit: fixture.pin.commit.slice(0, 12) }, { ...fixture.pin, commit: "main" }])
    await assert.rejects(fetchPinnedGitSkills(pin, { gitDirectory: canonical.gitDir, git }), /HTTPS|immutable/);
  await assert.rejects(fetchPinnedGitSkills(fixture.pin, { git }), /canonical checkout's Git directory/);
  await assert.rejects(fetchPinnedGitSkills({ ...fixture.pin, release: "2.0.1" }, { gitDirectory: canonical.gitDir, git }), /release/);
  const tampered = await releaseFixture(base, { gitDirectory: fixture.directory, mutate: ({ entries }) => { entries["source/alpha/scripts/run.txt"].bytes = Buffer.from("Tampered"); } });
  await assert.rejects(fetchPinnedGitSkills(tampered.pin, { gitDirectory: canonical.gitDir, git }), /integrity/);
  assert.equal(state(), before);
  await assert.rejects(access(join(base, "source/imports")));
});
