import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { defaultBase, defaultTargets, runTests } from "../scripts/run-tests.mjs";
import { temporaryDirectory } from "./helpers/temporary-directory.mjs";

const repositoryRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const runner = join(repositoryRoot, "scripts", "run-tests.mjs");
const helperUrl = pathToFileURL(join(repositoryRoot, "tests", "helpers", "temporary-directory.mjs")).href;

// The eleven test files whose temporary directories this change repaired.
const repairedTests = [
  "installer", "customer-extension", "bos-customer-profile", "release-version", "bosl-authoring",
  "client-cache-reset", "codex-runtime-verification", "feedback-customization",
  "codex-login-surface-contract", "codex-clean-install", "marketplace-reviewer-host"
].map(name => `tests/${name}.test.mjs`);

function run(command, args, { env, cwd = repositoryRoot } = {}) {
  return new Promise((resolve, reject) => {
    const { NODE_TEST_CONTEXT, ...inherited } = process.env;
    const child = spawn(command, args, { cwd, env: { ...inherited, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", code => resolve({ code, stdout, stderr }));
  });
}

async function fixture(t, files) {
  const directory = await temporaryDirectory(t, "fixture-");
  for (const [name, body] of Object.entries(files)) await writeFile(join(directory, name), body);
  return directory;
}

// A caller TMPDIR holding a sentinel, so a run can prove it touched nothing it did not create.
async function callerRoot(t) {
  const root = await temporaryDirectory(t, "caller-");
  await mkdir(join(root, "caller-owned"));
  await writeFile(join(root, "caller-owned", "sentinel"), "kept\n");
  return root;
}

async function assertOnlySentinel(root) {
  assert.deepEqual(await readdir(root), ["caller-owned"]);
  assert.equal(await readFile(join(root, "caller-owned", "sentinel"), "utf8"), "kept\n");
}

const cleanTest = `
import test from "node:test";
import { writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { temporaryDirectory } from ${JSON.stringify(helperUrl)};
test("clean", async t => {
  const directory = await temporaryDirectory(t, "clean-");
  await mkdir(join(directory, "nested", "deeper"), { recursive: true });
  await writeFile(join(directory, "nested", "deeper", "image.png"), "png");
  if (process.env.NODE_DISABLE_COMPILE_CACHE !== "1") throw new Error("compile cache is enabled");
  if (!process.env.TMPDIR?.includes("/Vault/tmp/tr/t")) throw new Error("TMPDIR is not the run's Vault/tmp/tr directory");
});
`;

test("npm test runs the cleanup runner over the existing test selection", async () => {
  const manifest = JSON.parse(await readFile(join(repositoryRoot, "package.json"), "utf8"));
  assert.equal(manifest.scripts.test, "node scripts/run-tests.mjs");
  const expected = (await readdir(join(repositoryRoot, "tests"), { withFileTypes: true }))
    .filter(entry => entry.isFile() && /^[^/]*\.test\.mjs$/u.test(entry.name)).map(entry => join(repositoryRoot, "tests", entry.name)).sort();
  assert.ok(expected.length > 100);
  assert.deepEqual(defaultTargets(), expected);
  assert.ok(defaultTargets().includes(fileURLToPath(import.meta.url)));
  assert.ok(defaultTargets().every(target => !target.includes("*")));
});

test("the helper removes nested contents after passing and deliberately failing tests", async t => {
  const root = await callerRoot(t);
  const directory = await fixture(t, {
    "helper.test.mjs": `
import test from "node:test";
import { writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { temporaryDirectory } from ${JSON.stringify(helperUrl)};
for (const outcome of ["passes", "fails"]) test(outcome, async t => {
  const directory = await temporaryDirectory(t, "helper-" + outcome + "-");
  await mkdir(join(directory, "a", "b"), { recursive: true });
  await writeFile(join(directory, "a", "b", ".hidden"), "x");
  if (outcome === "fails") throw new Error("deliberate failure");
});
`
  });
  const result = await run(process.execPath, ["--test", join(directory, "helper.test.mjs")], { env: { TMPDIR: root } });
  assert.notEqual(result.code, 0);
  assert.match(result.stdout, /deliberate failure/);
  await assertOnlySentinel(root);
  // The helper's directories live in the one checkout's Vault/tmp/temporary-directory/ and are gone.
  const scratch = join(defaultBase(), "..", "temporary-directory");
  assert.deepEqual((await readdir(scratch)).filter(name => /^helper-(passes|fails)-/u.test(name)), []);
});

test("the runner passes a clean run, disables the compile cache and keeps the caller's TMPDIR", async t => {
  const root = await callerRoot(t);
  const directory = await fixture(t, { "clean.test.mjs": cleanTest });
  const result = await run(process.execPath, [runner, join(directory, "clean.test.mjs")], { env: { TMPDIR: root } });
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.doesNotMatch(result.stderr, /left/);
  await assertOnlySentinel(root);
  assert.match(defaultBase(), /\/Vault\/tmp\/tr$/u);
});

test("the runner fails a run that leaks and names every entry, dotfiles included", async t => {
  const root = await callerRoot(t);
  const directory = await fixture(t, {
    "leak.test.mjs": `
import test from "node:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
test("passes but leaks", async () => {
  await mkdtemp(join(process.env.TMPDIR, "leaked-"));
  await writeFile(join(process.env.TMPDIR, ".hidden-leak"), "x");
});
`
  });
  const result = await run(process.execPath, [runner, join(directory, "leak.test.mjs")], { env: { TMPDIR: root } });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /left 2 entries in their temporary directory/);
  assert.match(result.stderr, /^ {2}\.hidden-leak$/mu);
  assert.match(result.stderr, /^ {2}leaked-[A-Za-z0-9]{6}$/mu);
  await assertOnlySentinel(root);
});

test("the runner fails a failing run that leaks nothing", async t => {
  const root = await callerRoot(t);
  const directory = await fixture(t, {
    "failing.test.mjs": `import test from "node:test";\ntest("fails", () => { throw new Error("deliberate failure"); });\n`
  });
  const result = await run(process.execPath, [runner, join(directory, "failing.test.mjs")], { env: { TMPDIR: root } });
  assert.equal(result.code, 1);
  assert.doesNotMatch(result.stderr, /left/);
  await assertOnlySentinel(root);
});

test("the runner fails when node --test cannot start and removes its directory", async t => {
  const root = await callerRoot(t), messages = [];
  const status = await runTests(["unused.test.mjs"], { node: join(repositoryRoot, "missing", "node"), stdio: "ignore", base: root, log: message => messages.push(message) });
  assert.equal(status, 1);
  assert.match(messages.join("\n"), /could not start node --test/);
  await assertOnlySentinel(root);
});

test("the eleven repaired test files pass through the runner and leave nothing behind", async () => {
  const result = await run(process.execPath, [runner, ...repairedTests]);
  assert.equal(result.code, 0, (result.stdout + result.stderr).slice(-4000));
  assert.doesNotMatch(result.stderr, /left \d+ entr/);
  assert.match(result.stdout, /^(ℹ|#) fail 0$/mu);
});
