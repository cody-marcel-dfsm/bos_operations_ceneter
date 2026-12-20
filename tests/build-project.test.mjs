import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {readFile, readdir} from "node:fs/promises";
import test from "node:test";
import {join} from "node:path";
import {promisify} from "node:util";

import {validatePublicationPaths} from "../scripts/check-publication-safety.mjs";
import {ensureVitr, line, vitrPython} from "./helpers/vitr-fixture.mjs";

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

// spec:check is the universal sealed-spec gate: Vitr's range check against origin/main in the
// build context. Tests never create a Git repository for it (owner direction, Cody, 2026-12-10:
// "we don't have throw away repositories. you should have exactly 1 code line on this
// machine."), so these cases run Vitr's own check step in-process with this checkout's
// vitr.toml over a Git-free view of a range (its Git reads answered from the case's files),
// and judge real node:test output with this repository's node-complete runner.
const SEAL = `
import json, sys
from vitr import spec
print(json.dumps(spec.sealed(json.loads(sys.stdin.read())), indent=2))
`;
const CHECK = `
import hashlib, json, sys
from pathlib import Path
from vitr import config, gitio, steps
from vitr.errors import VitrError
project = config.load(Path(sys.argv[1]))
case = json.loads(sys.stdin.read())
BASE, HEAD = case["base"], "c" * 40
blob = lambda text: hashlib.sha1(b"blob %d\\0" % len(text.encode()) + text.encode()).hexdigest()
trees = {BASE: case["before"], HEAD: case["after"]}
def resolve(root, revision):
    if revision in ("origin/main", BASE): return BASE
    if revision == "HEAD": return HEAD
    raise VitrError(f"{revision} is not a commit")
gitio.resolve = resolve
gitio.tree = lambda root, commit: {path: blob(text) for path, text in trees[commit].items()}
gitio.show = lambda root, commit, path: trees[commit][path].encode()
gitio.exists = lambda root, commit: commit == BASE
# The synthetic range has no Git history: a replaces edge resolves only against the case's files.
class NoHistory:
    ancestors = []
    def __init__(self, root, commit): pass
    def __call__(self, path, seal): return None
gitio.HistoricalPredecessors = NoHistory
# Nor commit messages: no synthetic commit names a specification (Vitr 0.0.21 reads them with git log).
gitio.own_commits = lambda *args, **kwargs: []
ran = []
steps._uncommitted = lambda config: []
steps._candidate_copy = lambda config, commit: None
steps.diagnostics.Execution = lambda *args, **kwargs: None
def run_targets(config, commit, candidate, targets, diagnostic_context=None):
    ran.append(list(targets))
    return {target: {} for target in targets}
steps._run_targets = run_targets
steps._record_tests = lambda config, document, commit, outcomes, seconds, context, uncommitted: {
    "verdict": case.get("test_verdict", "APPROVED")}
result = steps.check(project, "origin/main", context="build")
print(json.dumps({"result": result, "ran": ran}))
`;
const JUDGE = `
import json, sys
from boc_vitr_node_runner import judge
for row in json.loads(sys.stdin.read()):
    outcome, counts, problems = judge(row["code"], row["output"], row["target"])
    print(json.dumps({"name": row["name"], "outcome": outcome, "problems": problems}))
`;
const BASE = "b".repeat(40);
const committed = {"vitr.toml": "synthetic\n", "README.md": "synthetic\n", "source.mjs": "export default false;\n"};
const python = (program, input) => {
  ensureVitr();
  return new Promise((resolve, reject) => {
    const child = execFile(vitrPython, ["-I", "-c", program, line], {maxBuffer: 16 * 1024 * 1024}, (error, stdout, stderr) => error ? reject(Object.assign(error, {stderr})) : resolve(stdout));
    child.stdin.end(input);
  });
};
const seal = async (fields = {}) => JSON.parse(await python(SEAL, JSON.stringify({kind: "vitr-spec/1", title: "Synthetic change",
  change_class: "bug_fix", base: BASE, scope: ["source.mjs", "tests/"], acceptance: [{id: "A1", criterion: "Synthetic criterion"}],
  tests: [{id: "T1", layer: "unit", target: "tests/fixed.test.mjs", covers: ["A1"], purpose: "Synthetic proof"}],
  data_types: [], findings: [], classifications: {api_version: "none", protected_effects: [], authentication: "none"},
  references: [], verdict: "APPROVED", stamp: {vitr: "synthetic", engine: "synthetic", model: "synthetic", time: "2026-11-28T00:00:00Z"},
  ...fields})));
const check = async (changes, extra = {}) => JSON.parse(await python(CHECK, JSON.stringify({base: BASE, before: committed,
  after: {...committed, ...changes}, ...extra})));

test("spec:check runs Vitr's build-context range check against origin/main; release:check stays deterministic", () => {
  assert.equal(scripts["spec:check"], "tools/vitr check --base origin/main --context build");
  assert.equal(scripts["release:check"], "npm run check && npm run check:privacy && npm run check:publication && npm test");
});

test("spec:check admits a documentation-only range without a spec", {timeout: 120_000}, async () => {
  const {result, ran} = await check({"README.md": "synthetic documentation\n"});
  assert.equal(result.verdict, "APPROVED", JSON.stringify(result));
  assert.deepEqual(result.code_paths, []);
  assert.deepEqual(ran, []);
});

test("spec:check refuses absent and invalid specs", {timeout: 120_000}, async () => {
  let {result} = await check({"source.mjs": "export default true;\n"});
  assert.equal(result.verdict, "REJECTED");
  assert.match(result.problems.join("\n"), /code changed without a specification: source\.mjs/);

  ({result} = await check({"source.mjs": "export default true;\n", "specs/fixed.json": "{\"kind\": \"forged\"}\n"}));
  assert.equal(result.verdict, "REJECTED", JSON.stringify(result));

  const sealed = await seal();
  let ran;
  ({result, ran} = await check({"source.mjs": "export default true;\n", "tests/fixed.test.mjs": "synthetic\n",
    "specs/fixed.json": JSON.stringify({...sealed, title: "edited after sealing"})}));
  assert.equal(result.verdict, "REJECTED", JSON.stringify(result));
  assert.match(JSON.stringify(result.specs), /seal/);
  assert.deepEqual(ran, [], "an unsealed specification runs no tests");
});

test("spec:check runs a valid spec's tests and its verdict follows the test verdict", {timeout: 120_000}, async () => {
  const sealed = JSON.stringify(await seal());
  const changes = {"source.mjs": "export default true;\n", "tests/fixed.test.mjs": "synthetic\n", "specs/fixed.json": sealed};
  let {result, ran} = await check(changes);
  assert.equal(result.verdict, "APPROVED", JSON.stringify(result));
  assert.equal(result.specs[0].test, "APPROVED");
  assert.deepEqual(ran, [["tests/fixed.test.mjs"]]);
  ({result} = await check(changes, {test_verdict: "REJECTED"}));
  assert.equal(result.verdict, "REJECTED");
  assert.equal(result.specs[0].test, "REJECTED");
});

test("spec:check refuses a replacement of an uncommitted seal and admits a fresh spec in its place", {timeout: 120_000}, async () => {
  // A --revise of a never-committed specification names a seal no file or history carries
  // (the 2026-12-10 model-mode spec); the fix is a fresh specification without replaces.
  const code = {"source.mjs": "export default true;\n", "tests/fixed.test.mjs": "synthetic\n"};
  const orphan = JSON.stringify(await seal({replaces: "a".repeat(64)}));
  let {result, ran} = await check({...code, "specs/fixed.json": orphan});
  assert.equal(result.verdict, "REJECTED", JSON.stringify(result));
  assert.match(JSON.stringify(result.specs), /unknown replaces seal a{64}/);
  assert.deepEqual(ran, []);
  ({result, ran} = await check({...code, "specs/fresh.json": JSON.stringify(await seal())}));
  assert.equal(result.verdict, "APPROVED", JSON.stringify(result));
  assert.deepEqual(ran, [["tests/fixed.test.mjs"]]);
});

test("the committed specifications carry no unresolvable model-mode replacement", async () => {
  const removed = "specs/select-explicit-low-cost-model-and-effort-for-repository-mod.json";
  await assert.rejects(readFile(join(line, removed), "utf8"), {code: "ENOENT"});
  const retired = new Set(["a655a01d073d334140e70d80b91ec6cee006c2a9c3fafd31b5361d653eca3d14",
    "5cd1cba52bfb7274d8a8a64d5eee9372bc17e9cb942fdfc95dfe97457cc4f69f",
    "d35bd09f42ac0ea9a35174debe9cfe93554dad19e5fb74474f0152f03ea2f02c"]);
  for (const name of (await readdir(join(line, "specs"))).filter(name => name.endsWith(".json"))) {
    const document = JSON.parse(await readFile(join(line, "specs", name), "utf8"));
    for (const edge of [document.replaces, ...(document.reconciles ?? [])]) assert.ok(!retired.has(edge), `specs/${name} names ${edge}`);
  }
});

test("the node-complete runner accepts only a complete pass of real node:test output", {timeout: 120_000}, async () => {
  // Real node:test runs from inline modules, and node --test over an empty file (/dev/null).
  const inline = async (name, body) => {
    try {
      const {stdout, stderr} = await exec(process.execPath, ["--test-reporter=tap", "--input-type=module", "-e", body], {env: {...process.env, NODE_TEST_CONTEXT: ""}});
      return {name, code: 0, output: stdout + stderr, target: "inline"};
    } catch (error) { return {name, code: error.code, output: `${error.stdout}${error.stderr}`, target: "inline"}; }
  };
  const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== "NODE_TEST_CONTEXT"));
  const empty = await exec(process.execPath, ["--test", "--test-reporter=tap", "/dev/null"], {env: environment})
    .then(({stdout, stderr}) => ({name: "empty", code: 0, output: stdout + stderr, target: "/dev/null"}));
  const head = "import test from 'node:test';import assert from 'node:assert/strict';";
  const rows = [
    await inline("passing", `${head}test('fixed',()=>assert.equal(1,1));`),
    await inline("failing", `${head}test('fixed',()=>assert.equal(1,2));`),
    await inline("cancelled", `${head}test('fixed',{signal:AbortSignal.abort()},()=>{});`),
    await inline("skipped", `${head}test('fixed',{skip:true},()=>{});`),
    await inline("todo", `${head}test('fixed',{todo:true},()=>{});`),
    await inline("none", "// declares no tests\n"),
    empty,
  ];
  const verdicts = Object.fromEntries((await python(JUDGE, JSON.stringify(rows))).trim().split("\n").map(row => JSON.parse(row)).map(row => [row.name, row]));
  assert.equal(verdicts.passing.outcome, "passed", JSON.stringify(verdicts.passing));
  for (const name of ["failing", "cancelled", "skipped", "todo", "none", "empty"]) assert.equal(verdicts[name].outcome, "failed", `${name} must be refused`);
  assert.match(verdicts.empty.problems.join(" "), /no tests ran/);
  assert.match(verdicts.cancelled.problems.join(" "), /cancelled/);
  assert.match(verdicts.skipped.problems.join(" "), /skipped/);
  assert.match(verdicts.todo.problems.join(" "), /todo/);
});
