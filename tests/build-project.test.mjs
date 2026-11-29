import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {promisify} from "node:util";

import {validatePublicationPaths} from "../scripts/check-publication-safety.mjs";
import {PASSING, syntheticRepository} from "./helpers/vitr-fixture.mjs";

const root = new URL("../", import.meta.url);
const definition = JSON.parse(await readFile(new URL("build-project.json", root), "utf8"));
const scripts = JSON.parse(await readFile(new URL("package.json", root), "utf8")).scripts;
const HOST_RUNNERS = new Set(["npm_script", "node_tests", "release_check"]);
const ALLOWED = {npm_script: ["check", "check:privacy", "check:publication", "contract:check"], release_check: ["spec:check"]};

const exec = promisify(execFile);
const glob = (pattern) => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`);
const matches = (patterns, name) => patterns.some((pattern) => glob(pattern).test(name));

test("the definition is Operations Center's own build-project/1 and names no command", () => {
  assert.equal(definition.kind, "build-project/1");
  assert.equal(definition.project, "bosops");
  for (const [key, category] of Object.entries(definition.categories)) {
    assert.ok(HOST_RUNNERS.has(category.runner), `${key} uses a host plugin runner`);
    for (const field of ["argv", "command", "script"]) assert.equal(category[field], undefined, `${key} names no ${field}`);
    assert.equal(category.process ?? "commit", "commit", `${key} releases from the commit build`);
  }
});

test("every selected npm script is allowlisted and defined by package.json", () => {
  for (const [key, category] of Object.entries(definition.categories)) {
    if (!(category.runner in ALLOWED)) continue;
    for (const name of category.selection) {
      assert.ok(ALLOWED[category.runner].includes(name), `${key} selects allowlisted ${name}`);
      assert.equal(typeof scripts[name], "string", `package.json defines ${name}`);
    }
  }
  assert.deepEqual(definition.categories.spec.selection, ["spec:check"]);
  assert.equal(definition.categories.spec.runner, "release_check");
});

test("the definition is a public path the publication check admits", () => {
  assert.deepEqual(validatePublicationPaths(["build-project.json"]), []);
  assert.notDeepEqual(validatePublicationPaths(["build-project.local.json"]), []);
});

test("rules and classification name only defined categories and every class", () => {
  const known = new Set(Object.keys(definition.categories));
  for (const rule of definition.rules) for (const check of rule.checks) assert.ok(known.has(check), check);
  const rules = definition.classification;
  for (const check of [...rules.always, ...rules.non_code, rules.docs_category]) assert.ok(known.has(check), check);
  assert.deepEqual(Object.keys(rules.selection).sort(), ["bug_fix", "deep_bug_fix", "docs_only", "feature"]);
  for (const tier of Object.values(rules.selection)) for (const check of tier.add) assert.ok(known.has(check), check);
});

test("every tracked path is routed by a rule or classified non-runtime", async () => {
  const {stdout} = await promisify(execFile)("git", ["ls-files"], {cwd: root, maxBuffer: 64 * 1024 * 1024});
  const routed = definition.rules.flatMap((rule) => rule.paths);
  const unrouted = stdout.split("\n").filter(Boolean)
    .filter((name) => !matches(routed, name) && !matches(definition.classification.non_runtime, name));
  assert.deepEqual(unrouted, []);
});

test("the sealed-spec gate and sanity run for every class; executable classes take changelist tests", () => {
  const rules = definition.classification;
  assert.deepEqual([...rules.always].sort(), ["sanity", "spec"]);
  // A documentation build keeps docs_category plus the non_code checks its path rules select,
  // so plain documentation selects spec too and keeps it.
  assert.deepEqual([...rules.non_code].sort(), ["sanity", "spec"]);
  for (const name of ["README.md", "LICENSE", ".gitignore"]) {
    const checks = definition.rules.filter((rule) => matches(rule.paths, name)).flatMap((rule) => rule.checks);
    assert.ok(checks.includes("spec") && checks.includes("sanity"), `${name} selects sanity and spec`);
  }
  for (const [name, tier] of Object.entries(rules.selection)) {
    assert.equal(tier.changelist, name !== "docs_only", `${name} changelist tests`);
    assert.deepEqual(tier.add, [], `${name} adds nothing beyond always and path rules`);
  }
  const changelist = Object.values(definition.categories).filter((category) => category.dynamic === "changelist");
  assert.equal(changelist.length, 1);
  assert.equal(changelist[0].runner, "node_tests");
});

test("only plain documentation is non-runtime; skills, agent instructions and the definition are executable", () => {
  const nonRuntime = definition.classification.non_runtime;
  for (const name of ["README.md", "SECURITY.md", "LICENSE", "Vault/docs/architecture.md"]) assert.ok(matches(nonRuntime, name), name);
  for (const name of ["source/platform/bos-mcp-client/SKILL.md", "AGENTS.md", "CLAUDE.md", "tools/vitr-reviewer.md",
    "vitr.toml", ".agents/skills/operations-center-implementation/SKILL.md", "build-project.json", "package.json",
    "tests/build-project.test.mjs"]) {
    assert.ok(!matches(nonRuntime, name), `${name} is executable`);
    const checks = definition.rules.filter((rule) => matches(rule.paths, name)).flatMap((rule) => rule.checks);
    assert.ok(checks.includes("contracts"), `${name} selects contracts`);
  }
});

// spec:check is the universal sealed-spec gate: Vitr's range check against origin/main in
// the build context. These isolated repositories run the exact package.json script line.
async function synthetic(t) {
  const fixture = await syntheticRepository(t, "bosops-spec-check-");
  await fixture.write("package.json", JSON.stringify({scripts: {"spec:check": scripts["spec:check"]}}));
  fixture.commit("package");
  // The script compares against origin/main, as on the build host's line.
  fixture.git("update-ref", "refs/remotes/origin/main", "HEAD");
  const base = fixture.git("rev-parse", "HEAD");
  const check = () => exec("npm", ["run", "--silent", "spec:check"], {cwd: fixture.repo, maxBuffer: 16 * 1024 * 1024})
    .then(({stdout, stderr}) => ({code: 0, output: stdout + stderr}), (error) => ({code: error.code, output: `${error.stdout}${error.stderr}`}));
  return {...fixture, check, seal: (path, fields = {}) => fixture.seal(path, {base, ...fields})};
}

test("spec:check runs Vitr's build-context range check against origin/main; release:check stays deterministic", () => {
  assert.equal(scripts["spec:check"], "tools/vitr check --base origin/main --context build");
  assert.equal(scripts["release:check"], "npm run check && npm run check:privacy && npm run check:publication && npm test");
});

test("spec:check admits a documentation-only range without a spec", {timeout: 120_000}, async (t) => {
  const {write, commit, check} = await synthetic(t);
  await write("README.md", "synthetic documentation\n");
  commit();
  const {code, output} = await check();
  assert.equal(code, 0, output);
  assert.match(output, /"verdict": "APPROVED"/);
  assert.match(output, /"code_paths": \[\]/);
});

test("spec:check refuses absent and invalid specs", {timeout: 120_000}, async (t) => {
  const {write, commit, check, seal} = await synthetic(t);
  await write("source.mjs", "export default true;\n");
  commit();
  let result = await check();
  assert.notEqual(result.code, 0);
  assert.match(result.output, /code changed without a specification: source\.mjs/);

  await write("specs/fixed.json", "{\"kind\": \"forged\"}\n");
  commit();
  result = await check();
  assert.notEqual(result.code, 0, result.output);
  assert.match(result.output, /"verdict": "REJECTED"/);

  const sealed = await seal("specs/fixed.json");
  await write("specs/fixed.json", JSON.stringify({...sealed, title: "edited after sealing"}));
  await write("tests/fixed.test.mjs", PASSING);
  commit();
  result = await check();
  assert.notEqual(result.code, 0, result.output);
  assert.match(result.output, /seal/);
});

test("spec:check runs a valid spec's tests and refuses failed, todo, skipped and empty results", {timeout: 240_000}, async (t) => {
  const cases = [
    ["passing", PASSING, true],
    ["failing", "import test from 'node:test';import assert from 'node:assert/strict';test('fixed',()=>assert.equal(1,2));\n", false],
    ["todo", "import test from 'node:test';test('fixed',{todo:true},()=>{});\n", false],
    ["skipped", "import test from 'node:test';test('fixed',{skip:true},()=>{});\n", false],
    ["empty", "// declares no tests\n", false],
  ];
  for (const [name, body, passes] of cases) {
    const {write, commit, check, seal} = await synthetic(t);
    await write("source.mjs", "export default true;\n");
    await write("tests/fixed.test.mjs", body);
    await seal("specs/fixed.json");
    commit();
    const {code, output} = await check();
    if (passes) {
      assert.equal(code, 0, output);
      assert.match(output, /"test": "APPROVED"/);
    } else {
      assert.notEqual(code, 0, `${name} result must be refused: ${output}`);
      assert.match(output, /"test": "REJECTED"/, name);
    }
  }
});
