// BOS Operations Center's reviewer is Vitr: its pinned wrapper, configuration, complete-pass
// test runner, CI gate and instructions, and the absence of the reviewer it replaced.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmod, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { ensureVitr, line, vitrPython } from "./helpers/vitr-fixture.mjs";

const PIN = "482d432c176150654e5e9b1d56b7c33f36b797d2";
const read = path => readFile(join(line, path), "utf8");
const python = (program, ...args) => execFileSync(vitrPython, ["-I", "-c", program, ...args], { encoding: "utf8" });

test("the wrapper installs Vitr at the pin with the repository's runner into ignored state", async () => {
  assert.equal((await read("tools/vitr.pin")).trim(), PIN);
  const wrapper = await read("tools/vitr");
  assert.match(wrapper, /^#!\/bin\/sh\n/);
  assert.match(wrapper, /pin=\$\(cat "\$ROOT\/tools\/vitr\.pin"\)/);
  assert.match(wrapper, /"vitr @ git\+https:\/\/github\.com\/cody-marcel-dfsm\/vitr@\$pin" "\$runner"/);
  assert.match(wrapper, /TMPDIR="\$ROOT\/\.vitr\/tmp"/);
  assert.match(wrapper, /exec "\$venv\/bin\/vitr" -C "\$ROOT" "\$@"/);
  assert.match(await read(".gitignore"), /^\.vitr\/$/m);
  ensureVitr();
  assert.ok((await readFile(join(line, ".vitr/venv/pin"), "utf8")).startsWith(`${PIN} `));
  assert.match(execFileSync(join(line, "tools/vitr"), ["--version"], { encoding: "utf8" }), /^vitr /);
  assert.equal(python("from importlib.metadata import entry_points\n" +
    "print([e.value for e in entry_points(group='vitr.runners') if e.name == 'node-complete'][0])").trim(),
  "boc_vitr_node_runner:node_complete");
  assert.equal(execFileSync("git", ["check-ignore", ".vitr/venv/pin"], { cwd: line, encoding: "utf8" }).trim(), ".vitr/venv/pin");
});

test("a failed installation exits unsuccessfully with a plain diagnostic", async t => {
  const root = await mkdtemp(join(tmpdir(), "boc-vitr-install-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "tools"));
  await mkdir(join(root, "bin"));
  for (const name of ["vitr", "vitr.pin", "vitr-node-runner"]) await cp(join(line, "tools", name), join(root, "tools", name), { recursive: true });
  await writeFile(join(root, "bin/python3"), "#!/bin/sh\nexit 1\n");
  await chmod(join(root, "bin/python3"), 0o755);
  const result = spawnSync(join(root, "tools/vitr"), ["--version"], { encoding: "utf8", env: { ...process.env, PATH: `${join(root, "bin")}:/usr/bin:/bin` } });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /tools\/vitr: could not create .*\.vitr\/venv/);
});

test("vitr.toml names the private corpus without an index, the code, the runner and a deterministic build", () => {
  ensureVitr();
  const config = JSON.parse(python("import json,sys\nfrom pathlib import Path\nfrom vitr import config\n" +
    "c=config.load(Path(sys.argv[1]))\nprint(json.dumps({'name':c.name,'specs':c.specs,'authorities':c.authorities," +
    "'decisions':c.decisions,'history':c.history,'index':c.index,'instructions':c.instructions,'engines':c.engines," +
    "'models':c.models,'classes':{k:v.tests for k,v in c.change_classes.items()},'include':c.code_include," +
    "'exclude':c.code_exclude,'runner':c.runner,'layers':c.layers,'effects':c.protected_effects," +
    "'policies':{k:[v.allow,v.gate] for k,v in c.policies.items()}}))", line));
  assert.equal(config.name, "bos-operations-center");
  assert.equal(config.specs, "specs");
  assert.deepEqual(config.authorities, ["Vault/docs/CONSTITUTION.md", "Vault/docs/architecture.md"]);
  assert.equal(config.decisions, "Vault/decisions/");
  assert.equal(config.history, "Vault/docs/issues/");
  assert.equal(config.index, null);
  assert.equal(config.instructions, "tools/vitr-reviewer.md");
  assert.deepEqual(config.engines, ["codex", "claude"]);
  assert.deepEqual(config.models, { codex: "gpt-6.1-sol" });
  assert.deepEqual(config.classes, { docs_only: "changed", bug_fix: "spec", deep_bug_fix: "spec", feature: "spec" });
  assert.deepEqual(config.include, ["**"]);
  assert.equal(config.runner, "node-complete");
  assert.deepEqual(config.layers, { unit: "tests/", acceptance: "acceptance/" });
  assert.deepEqual(config.effects, ["credential-trust", "permission-authority", "tenant-isolation", "incompatible-public-contract"]);
  assert.deepEqual(config.policies, { implementation: [["deterministic", "model"], ["deterministic", "model"]],
    build: [["deterministic"], ["deterministic"]] });
  const classified = JSON.parse(python("import json,sys\nfrom vitr import gitio\nc=json.loads(sys.argv[1])\n" +
    "print(json.dumps({p: gitio.matches(p, tuple(c['include'])) and not gitio.matches(p, tuple(c['exclude'])) for p in json.loads(sys.argv[2])}))",
  JSON.stringify(config), JSON.stringify(["README.md", "CONTRIBUTING.md", "LICENSE", "NOTICE", "specs/a.json",
    "AGENTS.md", "CLAUDE.md", ".agents/skills/ship-it/SKILL.md", "source/platform/bos-mcp-client/SKILL.md",
    "clients/codex/plugins/bos/.bos-product.json", "vitr.toml", "tools/vitr-reviewer.md", "package.json", "tests/x.test.mjs"])));
  for (const path of ["README.md", "CONTRIBUTING.md", "LICENSE", "NOTICE", "specs/a.json"]) assert.equal(classified[path], false, path);
  for (const path of ["AGENTS.md", "CLAUDE.md", ".agents/skills/ship-it/SKILL.md", "source/platform/bos-mcp-client/SKILL.md",
    "clients/codex/plugins/bos/.bos-product.json", "vitr.toml", "tools/vitr-reviewer.md", "package.json", "tests/x.test.mjs"]) {
    assert.equal(classified[path], true, path);
  }
});

const SUITES = {
  passing: ["import test from 'node:test';test('a',()=>{});test('b',()=>{});\n", true],
  nested: ["import {describe,it} from 'node:test';describe('s',()=>{it('a',()=>{});describe('t',()=>{it('b',()=>{});});});\n", true],
  failing: ["import test from 'node:test';test('a',()=>{throw new Error('no');});\n", false],
  skipped: ["import test from 'node:test';test('a',{skip:true},()=>{});test('b',()=>{});\n", false],
  todo: ["import test from 'node:test';test('a',{todo:true},()=>{});\n", false],
  nestedSkipped: ["import {describe,it} from 'node:test';describe('s',()=>{it('a',()=>{});it.skip('b',()=>{});});\n", false],
  empty: ["// declares no tests\n", false],
  crashing: ["throw new Error('cannot load');\n", false],
};

test("node-complete passes a target only when at least one test ran and every test passed", async t => {
  ensureVitr();
  // CI runs this test on Node 20 as well as the current runtime; the runner uses the same node.
  t.diagnostic(`node ${process.version}`);
  const root = await mkdtemp(join(tmpdir(), "boc-vitr-runner-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "tests"));
  for (const [name, [body]] of Object.entries(SUITES)) await writeFile(join(root, "tests", `${name}.test.mjs`), body);
  const outcomes = JSON.parse(python("import json,sys\nfrom types import SimpleNamespace\nfrom boc_vitr_node_runner import node_complete\n" +
    "print(json.dumps({n: node_complete(SimpleNamespace(root=sys.argv[1]), f'tests/{n}.test.mjs') for n in json.loads(sys.argv[2])}))",
  root, JSON.stringify(Object.keys(SUITES))));
  for (const [name, [, passes]] of Object.entries(SUITES)) {
    assert.equal(outcomes[name].outcome, passes ? "passed" : "failed", `${name}: ${JSON.stringify(outcomes[name].problems)}\n${outcomes[name].output}`);
    if (!passes) assert.ok(outcomes[name].problems.length, name);
  }
  assert.match(outcomes.empty.problems.join(), /no tests ran/);
  // Cancelled, malformed and unsuccessful results fail even when node exits 0 or the count looks passing.
  const judged = JSON.parse(python("import json\nfrom boc_vitr_node_runner import judge\n" +
    "ok='# tests 1\\n# pass 1\\n# fail 0\\n# cancelled 0\\n# skipped 0\\n# todo 0\\n'\n" +
    "print(json.dumps([judge(0,'# tests 1\\n# pass 1\\n','t.mjs')[0], judge(1,ok,'t.mjs')[0], judge(0,ok.replace('cancelled 0','cancelled 1'),'t.mjs')[0],\n" +
    " judge(0,'# tests 1\\n# pass 0\\n# fail 1\\n'+ok,'t.mjs')[0], judge(0,ok+'# fail nope\\n','t.mjs')[0],\n" +
    " judge(0,ok+'# fail -1\\n','t.mjs')[0], judge(0,ok.replace('# todo 0','# todo 01'),'t.mjs')[0], judge(0,ok,'t.mjs')[0]]))"));
  assert.deepEqual(judged, ["failed", "failed", "failed", "failed", "failed", "failed", "failed", "passed"]);
  // Node 20 wraps each file in a top-level result named after it: nested results are a real run.
  const wrapped = JSON.parse(python("import json\nfrom boc_vitr_node_runner import judge\n" +
    "s='# tests 2\\n# pass 2\\n# fail 0\\n# cancelled 0\\n# skipped 0\\n# todo 0\\n'\n" +
    "run='# Subtest: tests/a.test.mjs\\n    # Subtest: a\\n    ok 1 - a\\nok 1 - tests/a.test.mjs\\n1..1\\n'+s\n" +
    "empty='# Subtest: tests/a.test.mjs\\nok 1 - tests/a.test.mjs\\n1..1\\n'+s\n" +
    // Node 20 may name the wrapper by the file's absolute path; a different file's name is no wrapper.
    "absolute='# Subtest: /work/line/tests/a.test.mjs\\nok 1 - /work/line/tests/a.test.mjs\\n  ---\\n  duration_ms: 1\\n  ...\\n1..1\\n'+s\n" +
    "absoluteRun='# Subtest: /work/line/tests/a.test.mjs\\n    # Subtest: a\\n    ok 1 - a\\nok 1 - /work/line/tests/a.test.mjs\\n1..1\\n'+s\n" +
    "other='# Subtest: /work/line/tests/other-a.test.mjs.bak\\nok 1 - /work/line/tests/other-a.test.mjs.bak\\n1..1\\n'+s\n" +
    "print(json.dumps([judge(0,run,'tests/a.test.mjs')[0], judge(0,empty,'tests/a.test.mjs')[0], judge(0,absolute,'tests/a.test.mjs')[0],\n" +
    " judge(0,absoluteRun,'tests/a.test.mjs')[0], judge(0,other,'tests/a.test.mjs')[0], judge(0,absolute,'./tests/a.test.mjs')[0]]))"));
  assert.deepEqual(wrapped, ["passed", "failed", "failed", "passed", "passed", "failed"]);
});

test("npm scripts expose Vitr and the release tool and keep the build host's script names", async () => {
  const scripts = JSON.parse(await read("package.json")).scripts;
  assert.equal(scripts.vitr, "tools/vitr");
  assert.equal(scripts["spec:check"], "tools/vitr check --base origin/main --context build");
  assert.equal(scripts["release:prepare"], "python3 tools/release.py prepare");
  assert.equal(scripts["release:publish"], "python3 tools/release.py publish");
  for (const name of ["check:privacy", "check:publication", "check", "contract:check", "version:next", "release", "release:check"]) {
    assert.equal(typeof scripts[name], "string", name);
  }
  for (const [name, command] of Object.entries(scripts)) {
    assert.doesNotMatch(name, /^oracle/, name);
    assert.doesNotMatch(command, /oracle|deterministic_package|validation_contract|publication_admission|shipment_state|vault_index/, name);
  }
  const definition = JSON.parse(await read("build-project.json"));
  assert.equal(definition.categories.spec.label, "Sealed Vitr spec gate and its tests");
  assert.deepEqual(definition.categories.spec.selection, ["spec:check"]);
});

const RETIRED = /oracle|deterministic_package|deterministic_source|validation_contract|validation-selection|publication_admission|shipment_state|vault_index|codex_child_model|command_coverage|privacy_coverage/i;

test("no hook, tool, workflow or instruction depends on the retired reviewer", async () => {
  assert.deepEqual((await readdir(join(line, ".githooks"))).sort(), ["pre-commit"]);
  assert.match(await read("scripts/install-git-hooks.mjs"), /for \(const hook of \["pre-commit"\]\)/);
  const tools = await readdir(join(line, "tools"));
  assert.deepEqual(tools.filter(name => RETIRED.test(name) || /^deterministic|^validation|^publication|requirements-dev/.test(name)), []);
  for (const kept of ["native_auth_acceptance.py", "native_auth_evidence.py", "native_auth_issuer.py",
    "native_auth_observation.py", "native_auth_semantics.py", "vault_paths.py", "release.py"]) assert.ok(tools.includes(kept), kept);
  const tracked = execFileSync("git", ["ls-files"], { cwd: line, encoding: "utf8" }).split("\n").filter(Boolean);
  for (const path of [".github/workflows/publication-safety.yml", "AGENTS.md", "CLAUDE.md", "README.md", "CONTRIBUTING.md",
    ".github/pull_request_template.md", "vitr.toml", "tools/vitr-reviewer.md",
    ...tracked.filter(path => /^(\.agents|\.claude)\/skills\//.test(path) || /^scripts\/.*\.(mjs|sh)$/.test(path) && !/check-customer-data|check-publication-history|verify-codex-login-evidence|lib\/product-contracts/.test(path))]) {
    assert.doesNotMatch(await read(path), RETIRED, path);
  }
  assert.equal(tracked.some(path => /^(\.agents|\.claude)\/skills\/oracle\//.test(path)), false);
});

test("skills and instructions describe one Vitr flow and keep the owner's standing rules", async () => {
  const agents = await read("AGENTS.md");
  for (const step of ["tools/vitr propose", "tools/vitr test", "tools/vitr review", "npm run release:prepare", "npm run release:publish"]) {
    assert.ok(agents.includes(step), step);
  }
  assert.ok(agents.indexOf("tools/vitr propose") < agents.indexOf("tools/vitr test"));
  assert.ok(agents.indexOf("tools/vitr test") < agents.indexOf("tools/vitr review"));
  assert.match(agents, /docs_only120s, bug_fix180s,\ndeep_bug_fix300s and feature300s/);
  assert.match(agents, /## Public API version request gate/);
  assert.match(agents, /`Vault\/` is private maintainer material/);
  assert.match(agents, /Builds run deterministic steps only/);
  assert.doesNotMatch(agents, /boc-owner-instruction|--owner-instruction/);
  assert.match(agents, /settles them in the\s+sealed specification at proposal time/);
  assert.match(agents, /The release tool reads no specification/);
  assert.match(agents, /spending-approval questions/);
  assert.match(agents, /never IDE- or\s+client-specific/);
  for (const name of ["operations-center-implementation", "operations-center-planning", "operations-center-review", "ship-it"]) {
    const skill = await read(`.agents/skills/${name}/SKILL.md`);
    assert.match(skill, /tools\/vitr (propose|review)/, name);
    assert.match(skill, /## Validation delivery limits/, name);
    assert.match(skill, /## Release-only client delivery/, name);
  }
  for (const path of execFileSync("git", ["ls-files", ".claude/skills"], { cwd: line, encoding: "utf8" }).split("\n").filter(Boolean)) {
    assert.equal(await read(path), await read(path.replace(/^\.claude\//, ".agents/")), `${path} mirrors .agents`);
  }
  const reviewer = await read("tools/vitr-reviewer.md");
  const shipIt = await read(".agents/skills/ship-it/SKILL.md");
  for (const [name, text] of [["AGENTS.md", agents], ["ship-it", shipIt], ["tools/vitr-reviewer.md", reviewer]]) {
    assert.doesNotMatch(text, /boc-owner-instruction|--owner-instruction|records the protected effects/, name);
    assert.match(text, /reads no\s+specification/, name);
    assert.match(text, /proposal time/, name);
  }
  for (const rule of ["Architecture and family boundaries", "Repository execution boundary", "Vault privacy",
    "Customer package isolation", "Release-only client delivery", "Public API version request gate", "Protected effects",
    "## The reviewer itself", "decisions 0002", "0003"]) assert.ok(reviewer.includes(rule), rule);
  // Owner direction, Cody, 2026-12-05: protected effects receive heightened scrutiny, as behavior.
  const flat = reviewer.replace(/\s+/g, " ");
  for (const rule of ["## Protected effects receive heightened scrutiny", "## Protected effects at release",
    "This is not a gate. This is not an approval request. This is behavior.",
    "Trace every enforcement path the change reaches", "Require tests aimed at the risk",
    "denied and negative cases", "cross-tenant access attempts", "permission boundaries", "credential lifecycle",
    "compatibility for existing callers", "Name each missing test as a finding",
    "Approve once that coverage passes and enforcement holds"]) assert.ok(flat.includes(rule), rule);
  assert.ok(flat.indexOf("## Protected effects receive heightened scrutiny") < flat.indexOf("## Protected effects at release"));
});

test("Vitr and its records stay out of customer packages and carry no private material", async () => {
  const tracked = execFileSync("git", ["ls-files", "clients", "products"], { cwd: line, encoding: "utf8" }).split("\n").filter(Boolean);
  assert.equal(tracked.some(path => /vitr|oracle/i.test(path)), false);
  const specs = execFileSync("git", ["ls-files", "specs"], { cwd: line, encoding: "utf8" }).split("\n").filter(Boolean);
  assert.ok(specs.length > 0);
  for (const path of [...specs, "vitr.toml", "tools/vitr-reviewer.md", "tools/vitr", "tools/release.py"]) {
    const text = await read(path);
    assert.doesNotMatch(text, /\/home\/|\/Users\/|BEGIN [A-Z ]*PRIVATE KEY|@dfsm\.ai/, path);
  }
});
