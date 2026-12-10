import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { bumpSkillVersion, restartSkillVersions, skillVersionCommand } from "../scripts/bump-skill-version.mjs";
import { readSkillMetadata, writeSkillMetadata } from "../scripts/lib/skill-metadata.mjs";
import { assertSkillVersionTransition, buildSkillManifest, canonicalSkillRecords, checkSkillReleaseHistory, retiredSkillLineLabels, skillVersionRestarts, validateSkillManifest } from "../scripts/lib/skill-release.mjs";
import { validateSkillDependencies } from "../scripts/lib/skill-dependencies.mjs";
import { resolveSkillClosure } from "../scripts/lib/skill-import.mjs";
import { listProducts, root, transformProductSkillGuidance } from "../scripts/lib/package-model.mjs";
import { FakeGitWorld } from "./helpers/fake-git.mjs";

// Working files stay under this checkout's Vault/tmp/<workflow>/, as .md/.txt/.json only.
const scratch = fileURLToPath(new URL("../Vault/tmp/versioned-skills/", import.meta.url));
async function workspace(t, prefix) {
  await mkdir(scratch, { recursive: true });
  const base = await mkdtemp(join(scratch, prefix));
  t.after(() => rm(base, { recursive: true, force: true }));
  return base;
}

export function guidance(name, version = "1.0.0", requires = {}) {
  return writeSkillMetadata(`---\nname: ${name}\ndescription: A synthetic fixture for exact versioned skill imports.\n---\n\nUse the synthetic fixture.\n`, { version, requires });
}

async function fixture(t) {
  const base = await workspace(t, "fixture-");
  await mkdir(join(base, "source/platform/alpha/scripts"), { recursive: true });
  await mkdir(join(base, "source/platform/beta"), { recursive: true });
  await mkdir(join(base, "products/fixture"), { recursive: true });
  await writeFile(join(base, "package.json"), JSON.stringify({ name: "fixture", version: "1.2.0" }));
  await writeFile(join(base, "products/fixture/product.json"), JSON.stringify({ name: "fixture", release_status: "active", includes: ["platform/alpha", "platform/beta"] }));
  await writeFile(join(base, "source/platform/alpha/SKILL.md"), guidance("alpha", "1.0.0", { beta: "1.0.0" }));
  await writeFile(join(base, "source/platform/beta/SKILL.md"), guidance("beta", "1.0.0", { alpha: "1.0.0" }));
  // An executable-mode supporting file with a .txt name: fixtures under Vault/tmp stay .md/.txt/.json.
  await writeFile(join(base, "source/platform/alpha/scripts/run.txt"), "Synthetic executable-mode support.\n");
  await chmod(join(base, "source/platform/alpha/scripts/run.txt"), 0o755);
  return base;
}

test("skill frontmatter uses portable string metadata with exact, canonical dependency pins", () => {
  const text = guidance("alpha", "1.2.3", { beta: "2.0.0" });
  assert.deepEqual(readSkillMetadata(text), { name: "alpha", version: "1.2.3", requires: { beta: "2.0.0" } });
  for (const invalid of [text.replace('version: "1.2.3"', 'version: 1.2'), text.replace('version: "1.2.3"', 'version: "^1.2.3"'), text.replace('requires:', 'other:'), guidance("alpha", "1.0.0", { alpha: "1.0.0" })]) assert.throws(() => readSkillMetadata(invalid));
  const extras = text.replace('metadata:\n', 'metadata:\n  category: "fixture"\n');
  assert.match(writeSkillMetadata(extras, { version: "1.2.4", requires: {} }), /category: "fixture"/);
  assert.throws(() => writeSkillMetadata(text, { version: "1.2.4", requires: { beta: "latest" } }), /exact skill version/);
});

test("manifest binds supporting file modes and hashes; changed source and effective guidance need version bumps", async t => {
  const base = await fixture(t), original = await buildSkillManifest(base);
  assert.deepEqual(original, await buildSkillManifest(base));
  assert.equal(original.release, "1.2.0");
  assert.equal(original.skills.alpha.files["scripts/run.txt"].mode, 0o755);
  await writeFile(join(base, "source/platform/alpha/scripts/run.txt"), "Changed synthetic executable-mode support.\n");
  const changed = await buildSkillManifest(base);
  assert.throws(() => assertSkillVersionTransition(changed, original), /strictly newer/);
  const effective = structuredClone(original); effective.skills.alpha.effective.fixture = "a".repeat(64);
  assert.throws(() => assertSkillVersionTransition(effective, original), /guidance/);
  assert.equal(bumpSkillVersion.length, 1);
  const versions = await bumpSkillVersion("alpha", base);
  assert.deepEqual(versions, { alpha: "1.0.1", beta: "1.0.1" });
  const bumped = await buildSkillManifest(base);
  assert.equal(bumped.skills.beta.requires.alpha, "1.0.1");
  assert.doesNotThrow(() => assertSkillVersionTransition(bumped, original));
});

test("the skill bump CLI takes exactly one skill name and advances only the last component", async t => {
  const base = await fixture(t);
  const script = join(root, "scripts/bump-skill-version.mjs");
  const before = await readFile(join(base, "source/platform/alpha/SKILL.md"), "utf8");
  for (const args of [[], ["alpha", "patch"], ["alpha", "minor"], ["alpha", "major"], ["alpha", "2.0.0"], ["alpha", "--release-line", "x"]]) {
    assert.throws(() => execFileSync(process.execPath, [script, ...args], { cwd: base, encoding: "utf8", stdio: "pipe" }),
      /takes exactly one skill name; it advances only the last version component/, args.join(" "));
  }
  assert.equal(await readFile(join(base, "source/platform/alpha/SKILL.md"), "utf8"), before);
  await writeFile(join(base, "source/platform/alpha/SKILL.md"), guidance("alpha", "1.4.9", { beta: "1.0.0" }));
  await writeFile(join(base, "source/platform/beta/SKILL.md"), guidance("beta", "0.0.6", { alpha: "1.4.9" }));
  assert.deepEqual(await bumpSkillVersion("alpha", base), { alpha: "1.4.10", beta: "0.0.7" });
  assert.deepEqual(readSkillMetadata(await readFile(join(base, "source/platform/beta/SKILL.md"), "utf8")).requires, { alpha: "1.4.10" });
});

test("Ada restarts at 0.0.6 below its retired 1.0.x labels and must increase again afterwards", () => {
  const row = version => ({ version, requires: {}, path: "source/platform/ada", files: { "SKILL.md": { sha256: "a".repeat(64), mode: 0o644 } }, effective: {} });
  const manifest = (name, version) => ({ package: "fixture", release: "1.0.0", skills: { [name]: row(version) } });
  for (const retired of ["1.0.0", "1.0.6"]) assert.doesNotThrow(() => assertSkillVersionTransition(manifest("ada", "0.0.6"), manifest("ada", retired)));
  assert.doesNotThrow(() => assertSkillVersionTransition(manifest("ada", "0.0.7"), manifest("ada", "1.0.6")));
  assert.throws(() => assertSkillVersionTransition(manifest("ada", "0.0.5"), manifest("ada", "1.0.6")), /strictly newer/);
  assert.throws(() => assertSkillVersionTransition(manifest("ada", "1.0.3"), manifest("ada", "1.0.6")), /strictly newer/);
  assert.throws(() => assertSkillVersionTransition(manifest("ada", "0.0.6"), manifest("ada", "0.0.7")), /strictly newer/);
  assert.throws(() => assertSkillVersionTransition(manifest("other", "0.0.6"), manifest("other", "1.0.6")), /strictly newer/);
});

test("exact transitive requirements terminate cycles deterministically and reject missing or conflicting versions", async t => {
  const manifest = await buildSkillManifest(await fixture(t));
  assert.deepEqual(Object.keys(resolveSkillClosure(manifest, "alpha", "1.0.0")), ["alpha", "beta"]);
  assert.throws(() => resolveSkillClosure(manifest, "alpha", "1.0.1"), /Unavailable exact/);
  const missing = structuredClone(manifest); delete missing.skills.beta;
  assert.throws(() => resolveSkillClosure(missing, "alpha", "1.0.0"), /unavailable exact/);
  const conflict = structuredClone(manifest); conflict.skills.alpha.requires.beta = "2.0.0";
  assert.throws(() => resolveSkillClosure(conflict, "alpha", "1.0.0"), /unavailable exact/);
});

test("product dependency checks enforce explicit exact requirements in addition to prose availability", () => {
  const alpha = { name: "alpha", version: "1.0.0", include: "platform/alpha", requires: { beta: "1.0.0" }, files: [] };
  const beta = { name: "beta", version: "2.0.0", include: "platform/beta", requires: {}, files: [] };
  const products = [{ name: "fixture", includes: [alpha.include, beta.include], clients: [] }];
  assert.match(validateSkillDependencies(products, [alpha, beta]).join("\n"), /requires exact skill beta@1.0.0/);
});

test("manifest detects nonadjacent canonical directory ancestors", async t => {
  const manifest = await buildSkillManifest(await fixture(t));
  manifest.skills.alpha.path = "source/a"; manifest.skills.alpha.requires = {};
  manifest.skills.beta.path = "source/a-b"; manifest.skills.beta.requires = {};
  manifest.skills.gamma = { ...structuredClone(manifest.skills.beta), path: "source/a/child" };
  assert.throws(() => validateSkillManifest(manifest), /Overlapping canonical skill paths/);
});

test("current products retain canonical skill pins and specialize only their own generated preflight requirements", async () => {
  const manifest = await buildSkillManifest(root);
  assert(Object.keys(manifest.skills).length > 0);
  const products = (await listProducts()).map(row => row.manifest);
  const text = await readFile(join(root, "source/platform/submit-feedback/SKILL.md"), "utf8");
  assert.equal(readSkillMetadata(text).requires["education-center-customer-initialization"], undefined);
  const education = readSkillMetadata(transformProductSkillGuidance(products.find(row => row.name === "education-center"), "submit-feedback", text));
  assert.equal(education.requires["education-center-customer-initialization"], manifest.skills["education-center-customer-initialization"].version);
  const bos = readSkillMetadata(transformProductSkillGuidance(products.find(row => row.name === "bos"), "submit-feedback", text));
  assert.equal(bos.requires["education-center-customer-initialization"], undefined);
});

const lineVersion = /^0\.0\.(0|[1-9]\d*)$/;

async function mixedLineFixture(t) {
  const base = await workspace(t, "line-restart-");
  const skills = {
    "bos-mcp-client": ["1.0.16", {}],
    "bos-plugin-console": ["1.0.36", { "bos-mcp-client": "1.0.16", "bos-plugin-settings": "1.0.36" }],
    "bos-plugin-settings": ["1.0.36", { "bos-mcp-client": "1.0.16", "bos-plugin-console": "1.0.36" }],
    ada: ["0.0.19", { "bos-mcp-client": "1.0.16" }],
    alpha: ["0.0.3", { ada: "0.0.19" }],
    beta: ["0.0.8", {}],
    gamma: ["0.0.4", {}]
  };
  for (const [name, [version, requires]] of Object.entries(skills)) {
    await mkdir(join(base, "source/platform", name), { recursive: true });
    // gamma declares no requirement; its generated product guidance pins bos-mcp-client. beta is in no product.
    const body = name === "gamma" ? "Use `bos-mcp-client` first.\n" : "Use the synthetic fixture.\n";
    await writeFile(join(base, "source/platform", name, "SKILL.md"), writeSkillMetadata(`---\nname: ${name}\ndescription: A synthetic line restart fixture.\n---\n\n${body}`, { version, requires }));
  }
  await mkdir(join(base, "products/fixture"), { recursive: true });
  await writeFile(join(base, "package.json"), JSON.stringify({ name: "fixture", version: "0.0.9" }));
  await writeFile(join(base, "products/fixture/product.json"), JSON.stringify({ name: "fixture", release_status: "active", includes: Object.keys(skills).filter(name => name !== "beta").map(name => `platform/${name}`) }));
  return base;
}

test("the line restart moves listed 1.0.x skills to 0.0.N, pins final versions, advances affected 0.0.x skills once and is idempotent", async t => {
  const base = await mixedLineFixture(t);
  const before = await buildSkillManifest(base);
  const versions = await restartSkillVersions(base);
  assert.deepEqual(versions, { "bos-mcp-client": "0.0.16", "bos-plugin-console": "0.0.36", "bos-plugin-settings": "0.0.36", ada: "0.0.20", alpha: "0.0.4", gamma: "0.0.5" });
  const after = await buildSkillManifest(base);
  assert.deepEqual(after.skills["bos-plugin-console"].requires, { "bos-mcp-client": "0.0.16", "bos-plugin-settings": "0.0.36" });
  assert.deepEqual(after.skills["bos-plugin-settings"].requires, { "bos-mcp-client": "0.0.16", "bos-plugin-console": "0.0.36" });
  assert.deepEqual(after.skills.ada.requires, { "bos-mcp-client": "0.0.16" });
  assert.deepEqual(after.skills.alpha.requires, { ada: "0.0.20" });
  assert.equal(after.skills.beta.version, "0.0.8");
  assert.doesNotThrow(() => assertSkillVersionTransition(after, before));
  const settled = await Promise.all(Object.keys(after.skills).map(name => readFile(join(base, "source/platform", name, "SKILL.md"), "utf8")));
  assert.deepEqual(await restartSkillVersions(base), {});
  assert.deepEqual(await Promise.all(Object.keys(after.skills).map(name => readFile(join(base, "source/platform", name, "SKILL.md"), "utf8"))), settled);
  assert.deepEqual(await bumpSkillVersion("bos-mcp-client", base), { "bos-mcp-client": "0.0.17", "bos-plugin-console": "0.0.37", "bos-plugin-settings": "0.0.37", ada: "0.0.21", alpha: "0.0.5", gamma: "0.0.6" });
});

test("the CLI applies the line restart with --restart and still takes no increment choice", async t => {
  const base = await mixedLineFixture(t);
  // The command runs in-process against the fixture; the script's own argument refusals run as the real CLI.
  const script = join(root, "scripts/bump-skill-version.mjs");
  for (const args of [["--restart", "ada"], ["--restart", "patch"]]) {
    assert.throws(() => execFileSync(process.execPath, [script, ...args], { cwd: base, encoding: "utf8", stdio: "pipe" }), /takes exactly one skill name/);
    await assert.rejects(skillVersionCommand(args, base), /takes exactly one skill name/);
  }
  const run = async (...args) => JSON.parse(JSON.stringify(await skillVersionCommand(args, base)));
  const pinned = async name => readSkillMetadata(await readFile(join(base, "source/platform", name, "SKILL.md"), "utf8"));
  assert.equal((await pinned("bos-mcp-client")).version, "1.0.16");
  assert.deepEqual(await run("--restart"), { "bos-mcp-client": "0.0.16", "bos-plugin-console": "0.0.36", "bos-plugin-settings": "0.0.36", ada: "0.0.20", alpha: "0.0.4", gamma: "0.0.5" });
  assert.deepEqual(await pinned("ada"), { name: "ada", version: "0.0.20", requires: { "bos-mcp-client": "0.0.16" } });
  assert.deepEqual(await pinned("alpha"), { name: "alpha", version: "0.0.4", requires: { ada: "0.0.20" } });
  const settled = await Promise.all(["ada", "alpha", "bos-mcp-client", "bos-plugin-console", "bos-plugin-settings", "beta", "gamma"].map(name => readFile(join(base, "source/platform", name, "SKILL.md"), "utf8")));
  assert.deepEqual(await run("--restart"), {});
  assert.deepEqual(await Promise.all(["ada", "alpha", "bos-mcp-client", "bos-plugin-console", "bos-plugin-settings", "beta", "gamma"].map(name => readFile(join(base, "source/platform", name, "SKILL.md"), "utf8"))), settled);
});

test("listed skills restart below their retired 1.0.x labels; retired labels, lower restarts and unlisted downgrades stay refused", () => {
  const row = version => ({ version, requires: {}, path: "source/platform/x", files: { "SKILL.md": { sha256: "a".repeat(64), mode: 0o644 } }, effective: {} });
  const manifest = (name, version) => ({ package: "fixture", release: "0.0.1", skills: { [name]: row(version) } });
  assert.equal(skillVersionRestarts["bos-mcp-client"].restart, "0.0.16");
  assert.equal(skillVersionRestarts.planning.retiredThrough, "1.0.16");
  assert.deepEqual(skillVersionRestarts.ada, { retiredFrom: "1.0.0", retiredThrough: "1.0.6", restart: "0.0.6", repository: skillVersionRestarts.planning.repository, package: "bos-operations-center" });
  for (const previous of ["1.0.0", "1.0.16"]) assert.doesNotThrow(() => assertSkillVersionTransition(manifest("planning", "0.0.16"), manifest("planning", previous)));
  assert.doesNotThrow(() => assertSkillVersionTransition(manifest("planning", "0.0.17"), manifest("planning", "1.0.16")));
  assert.throws(() => assertSkillVersionTransition(manifest("planning", "0.0.15"), manifest("planning", "1.0.16")), /strictly newer/);
  assert.throws(() => assertSkillVersionTransition(manifest("planning", "0.0.16"), manifest("planning", "1.0.17")), /strictly newer/);
  assert.throws(() => assertSkillVersionTransition(manifest("planning", "0.0.16"), manifest("planning", "0.0.17")), /strictly newer/);
  assert.throws(() => assertSkillVersionTransition(manifest("alpha", "0.0.16"), manifest("alpha", "1.0.16")), /strictly newer/);
  // After a restart, the retired labels stay unusable; versions past the retired range still advance.
  for (const retired of ["1.0.0", "1.0.10", "1.0.16"]) assert.throws(() => assertSkillVersionTransition(manifest("planning", retired), manifest("planning", "0.0.17")), /retired skill label/);
  assert.throws(() => assertSkillVersionTransition(manifest("ada", "1.0.6"), manifest("ada", "0.0.20")), /retired skill label/);
  assert.doesNotThrow(() => assertSkillVersionTransition(manifest("planning", "1.0.17"), manifest("planning", "0.0.17")));
});

test("committed history refuses a return to a retired label, including after removal and reintroduction", async t => {
  const base = await workspace(t, "line-history-");
  // History lives in the in-process fake; its working tree is this fixture directory on disk.
  const world = new FakeGitWorld(), repository = world.repository("fixture", { root: base, disk: true });
  const history = manifest => checkSkillReleaseHistory(manifest, base, { git: world.exec });
  await mkdir(join(base, "products/fixture"), { recursive: true });
  await writeFile(join(base, "package.json"), JSON.stringify({ name: "fixture", version: "0.0.1" }));
  await writeFile(join(base, "products/fixture/product.json"), JSON.stringify({ name: "fixture", release_status: "disabled", includes: [] }));
  const write = async (skills) => {
    await rm(join(base, "source"), { recursive: true, force: true });
    for (const [name, version] of Object.entries(skills)) {
      await mkdir(join(base, "source/platform", name), { recursive: true });
      await writeFile(join(base, "source/platform", name, "SKILL.md"), guidance(name, version));
    }
    const manifest = await buildSkillManifest(base);
    await writeFile(join(base, "skill-release-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    return manifest;
  };
  const commit = async (skills, message) => { const manifest = await write(skills); repository.commit({ message }); return manifest; };
  await commit({ planning: "1.0.16", beta: "0.0.1" }, "retired line");
  await commit({ planning: "0.0.16", beta: "0.0.1" }, "restart");
  await assert.doesNotReject(history(await write({ planning: "0.0.17", beta: "0.0.1" })));
  await assert.rejects(history(await write({ planning: "1.0.10", beta: "0.0.1" })), /retired skill label/);
  await commit({ beta: "0.0.1" }, "remove planning");
  await assert.rejects(history(await write({ planning: "1.0.16", beta: "0.0.1" })), /retired skill label/);
  await assert.doesNotReject(history(await write({ planning: "0.0.18", beta: "0.0.1" })));
  repository.shallow = true;
  await assert.rejects(history(await write({ planning: "0.0.18", beta: "0.0.1" })), /complete Git history/);
});

test("every canonical skill and the release manifest stay on 0.0.x with exact resolving pins across full history", async () => {
  const skills = await canonicalSkillRecords(root);
  assert.equal(Object.keys(retiredSkillLineLabels).length, 50);
  for (const skill of skills) {
    assert.match(skill.version, lineVersion, skill.name);
    for (const [dependency, version] of Object.entries(skill.requires)) assert.equal(version, skills.find(row => row.name === dependency)?.version, `${skill.name} -> ${dependency}`);
  }
  const committed = JSON.parse(await readFile(join(root, "skill-release-manifest.json"), "utf8"));
  const built = await buildSkillManifest(root);
  assert.deepEqual(committed, built);
  for (const [name, row] of Object.entries(built.skills)) {
    assert.match(row.version, lineVersion, name);
    for (const version of Object.values(row.requires)) assert.match(version, lineVersion, name);
  }
  await checkSkillReleaseHistory(built, root);
});
