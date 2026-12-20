// BOS Operations Center's reviewer is Vitr: its pinned wrapper, configuration, complete-pass
// test runner, CI check and instructions, and the absence of the reviewer it replaced.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmod, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

import { checkout, checkoutGitEnvironment, ensureVitr, line, vitrPython } from "./helpers/vitr-fixture.mjs";

const PIN = "e74422e8919737168676ffd5e460db31dbb385b4";
const read = path => readFile(join(line, path), "utf8");
// Working directories live under Vault/tmp/vitr-adoption/, never system tmp.
const scratch = async prefix => { await mkdir(join(line, "Vault/tmp/vitr-adoption"), { recursive: true }); return mkdtemp(join(line, "Vault/tmp/vitr-adoption", prefix)); };
const python = (program, ...args) => execFileSync(vitrPython, ["-I", "-c", program, ...args], { encoding: "utf8" });

test("the wrapper installs Vitr at the pin with the repository's runner into ignored state", async () => {
  assert.equal((await read("tools/vitr.pin")).trim(), PIN);
  const wrapper = await read("tools/vitr");
  assert.match(wrapper, /^#!\/bin\/sh\n/);
  assert.match(wrapper, /pin=\$\(cat "\$ROOT\/tools\/vitr\.pin"\)/);
  // The pinned commit's source archive: installation clones no repository.
  assert.match(wrapper, /source="https:\/\/github\.com\/cody-marcel-dfsm\/vitr\/archive\/\$pin\.tar\.gz"/);
  assert.match(wrapper, /"vitr @ \$source" "\$runner"/);
  assert.doesNotMatch(wrapper, /git\+|git clone/);
  assert.match(wrapper, /--force-reinstall --no-deps/);
  assert.match(wrapper, /read_text\("direct_url\.json"\) or "\{\}"\)\.get\("url", ""\)/);
  assert.match(wrapper, /TMPDIR="\$ROOT\/\.vitr\/tmp"/);
  assert.match(wrapper, /exec "\$venv\/bin\/vitr" -C "\$ROOT" "\$@"/);
  assert.match(await read(".gitignore"), /^\.vitr\/$/m);
  ensureVitr();
  // Vitr is installed in the project's one checkout, which is line itself outside Vitr's candidate copy.
  assert.ok((await readFile(join(checkout, ".vitr/venv/pin"), "utf8")).startsWith(`${PIN} `));
  assert.match(execFileSync(join(checkout, "tools/vitr"), ["--version"], { encoding: "utf8" }), /^vitr /);
  assert.equal(python("from importlib.metadata import entry_points\n" +
    "print([e.value for e in entry_points(group='vitr.runners') if e.name == 'node-complete'][0])").trim(),
  "boc_vitr_node_runner:node_complete");
  assert.equal(execFileSync("git", ["check-ignore", ".vitr/venv/pin"],
    { cwd: checkout, env: checkoutGitEnvironment(), encoding: "utf8" }).trim(), ".vitr/venv/pin");
});

// Stands in for python3 -m venv DIR. DIR/bin/python answers a provenance read (python -c) from
// $STUB_INSTALLED without logging it, and a pip call logs itself and, when it succeeds, records the
// requested commit as installed. DIR/bin/vitr stands in for the installed command.
const STUB_PYTHON3 = `#!/bin/sh
mkdir -p "$3/bin"
cat > "$3/bin/python" <<'INNER'
#!/bin/sh
if [ "$1" = "-c" ]; then cat "$STUB_INSTALLED" 2>/dev/null; exit 0; fi
echo "pip $*" >> "$STUB_LOG"
[ "\${STUB_EXIT:-0}" = 0 ] || exit "$STUB_EXIT"
for argument in "$@"; do
  case $argument in "vitr @ "*) echo "\${argument#vitr @ } \${STUB_VERSION:-0.0.21}" > "$STUB_INSTALLED" ;; esac
done
INNER
printf '#!/bin/sh\necho "vitr stub"\n' > "$3/bin/vitr"
chmod +x "$3/bin/python" "$3/bin/vitr"
`;

async function stubbedWrapper(t) {
  const root = await scratch("provenance-");
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "tools"));
  await mkdir(join(root, "bin"));
  for (const name of ["vitr", "vitr.pin", "vitr-node-runner"]) await cp(join(line, "tools", name), join(root, "tools", name), { recursive: true });
  await writeFile(join(root, "bin/python3"), STUB_PYTHON3);
  await chmod(join(root, "bin/python3"), 0o755);
  const log = join(root, "pip.txt");
  const installed = join(root, "installed.txt");
  const run = (exit = 0, version = "0.0.21") => {
    const result = spawnSync(join(root, "tools/vitr"), ["--version"], { encoding: "utf8",
      env: { ...process.env, PATH: `${join(root, "bin")}:/usr/bin:/bin`, STUB_LOG: log, STUB_INSTALLED: installed, STUB_EXIT: String(exit), STUB_VERSION: version } });
    return result;
  };
  const pipCalls = async () => (await readFile(log, "utf8").catch(() => "")).split("\n").filter(Boolean);
  const reset = () => rm(log, { force: true });
  const marker = () => readFile(join(root, ".vitr/venv/pin"), "utf8");
  return { root, run, pipCalls, reset, marker, installed };
}

test("the wrapper installs by the installed distribution's provenance, not the marker alone", async t => {
  const wrapper = await stubbedWrapper(t);
  const pin = (await readFile(join(wrapper.root, "tools/vitr.pin"), "utf8")).trim();

  let result = wrapper.run();
  assert.equal(result.status, 0, result.stderr);
  let calls = await wrapper.pipCalls();
  assert.equal(calls.length, 1);
  assert.match(calls[0], /--force-reinstall --no-deps/);
  const source = `https://github.com/cody-marcel-dfsm/vitr/archive/${pin}.tar.gz`;
  assert.ok(calls[0].includes(`vitr @ ${source}`), calls[0]);
  const stamp = await wrapper.marker();
  assert.ok(stamp.startsWith(`${pin} `));

  await wrapper.reset();
  assert.equal(wrapper.run().status, 0);
  assert.deepEqual(await wrapper.pipCalls(), [], "a matching marker over the pinned installation installs nothing");

  for (const provenance of [`${source} 0.0.16`, "0".repeat(40) + "\n", `https://github.com/cody-marcel-dfsm/vitr/archive/${"0".repeat(40)}.tar.gz\n`, "", "not json\n"]) {
    await writeFile(wrapper.installed, provenance);
    await wrapper.reset();
    result = wrapper.run();
    assert.equal(result.status, 0, result.stderr);
    calls = await wrapper.pipCalls();
    assert.equal(calls.length, 1, `provenance ${JSON.stringify(provenance)} under a matching marker reinstalls`);
    assert.equal((await readFile(wrapper.installed, "utf8")).trim(), `${source} 0.0.21`);
    assert.equal(await wrapper.marker(), stamp);
  }

  await writeFile(join(wrapper.root, "tools/vitr.pin"), "f".repeat(40) + "\n");
  await wrapper.reset();
  result = wrapper.run(0, "0.0.16");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /installed Vitr provenance or version mismatch/);
  assert.equal(await wrapper.marker(), stamp);
  result = wrapper.run(1);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /tools\/vitr: could not install vitr f{40}/);
  assert.equal(await wrapper.marker(), stamp, "a failed installation leaves the marker unchanged");
});

test("the installed Vitr is exactly the pinned release", async () => {
  ensureVitr();
  const installed = JSON.parse(python("import json, importlib.metadata as m, vitr\n" +
    "print(json.dumps({'url': json.loads(m.distribution('vitr').read_text('direct_url.json') or '{}').get('url'), 'version': vitr.__version__}))"));
  assert.equal(installed.url, `https://github.com/cody-marcel-dfsm/vitr/archive/${PIN}.tar.gz`);
  assert.equal(installed.version, "0.0.21");
  const agents = (await read("AGENTS.md")).replace(/\s+/g, " ");
  assert.ok(agents.includes("`tools/vitr.pin` names Vitr 0.0.21 (e74422e8919737168676ffd5e460db31dbb385b4), whose findings are corrals"));
});

test("a failed installation exits unsuccessfully with a plain diagnostic", async t => {
  const root = await scratch("install-");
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
    "'decisions':c.decisions,'history':c.history,'indexes':c.indexes,'required_fields':c.required_fields,'instructions':c.instructions,'engines':c.engines," +
    "'models':c.models,'efforts':c.efforts,'classes':{k:v.tests for k,v in c.change_classes.items()},'include':c.code_include," +
    "'exclude':c.code_exclude,'runner':c.runner,'layers':c.layers,'effects':c.protected_effects," +
    "'policies':{k:[v.allow,v.decides] for k,v in c.policies.items()}}))", line));
  assert.equal(config.name, "bos-operations-center");
  assert.equal(config.specs, "specs");
  assert.deepEqual(config.authorities, ["Vault/docs/CONSTITUTION.md", "Vault/docs/architecture.md"]);
  assert.equal(config.decisions, "Vault/decisions/");
  assert.equal(config.history, "Vault/docs/issues/");
  assert.deepEqual(config.indexes, {});
  // Every proposal names its governing design (Vault/docs/design/vitr-governing-design.md).
  assert.deepEqual(Object.keys(config.required_fields), ["design_documents"]);
  assert.equal(config.instructions, "tools/vitr-reviewer.md");
  assert.deepEqual(config.engines, ["codex", "claude"]);
  // Owner direction, Cody, 2026-12-10: the fast models; 2026-12-14: "I want to use the fast
  // models. You can use medium reasoning though. None is wrong."
  assert.deepEqual(config.models, { codex: "gpt-6-luna", claude: "claude-haiku-5-5" });
  assert.deepEqual(config.efforts, { codex: "medium", claude: "medium" });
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
  cancelled: ["import test from 'node:test';test('a',{signal:AbortSignal.abort()},()=>{});\n", false],
  empty: ["// declares no tests\n", false],
  crashing: ["throw new Error('cannot load');\n", false],
};

test("node-complete passes a target only when at least one test ran and every test passed", async t => {
  ensureVitr();
  // CI runs this test on Node 20 as well as the current runtime; the runner uses the same node.
  t.diagnostic(`node ${process.version}`);
  // Real node:test output for each suite, run inline: tests write no test files of their own.
  const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== "NODE_TEST_CONTEXT"));
  const rows = Object.entries(SUITES).map(([name, [body]]) => {
    const done = spawnSync(process.execPath, ["--test-reporter=tap", "--input-type=module", "-e", body], { encoding: "utf8", env: environment });
    return { name, code: done.status, output: done.stdout + done.stderr };
  });
  const outcomes = JSON.parse(python("import json,sys\nfrom boc_vitr_node_runner import judge\n" +
    "print(json.dumps({r['name']: dict(zip(('outcome','counts','problems'), judge(r['code'], r['output'], 'inline'))) for r in json.loads(sys.argv[1])}))",
  JSON.stringify(rows)));
  for (const [name, [, passes]] of Object.entries(SUITES)) {
    assert.equal(outcomes[name].outcome, passes ? "passed" : "failed", `${name}: ${JSON.stringify(outcomes[name].problems)}`);
    if (!passes) assert.ok(outcomes[name].problems.length, name);
  }
  // The runner end to end: node --test over this checkout's own guard test passes, and over an
  // empty file (/dev/null, which node --test wraps as one test with nothing nested) ran no tests.
  const complete = JSON.parse(python("import json,sys\nfrom types import SimpleNamespace\nfrom boc_vitr_node_runner import node_complete\n" +
    "print(json.dumps({n: node_complete(SimpleNamespace(root=sys.argv[1]), n) for n in json.loads(sys.argv[2])}))",
  line, JSON.stringify(["tests/no-temporary-git-repositories.test.mjs", "/dev/null"])));
  assert.equal(complete["tests/no-temporary-git-repositories.test.mjs"].outcome, "passed", complete["tests/no-temporary-git-repositories.test.mjs"].output);
  assert.equal(complete["/dev/null"].outcome, "failed");
  assert.match(complete["/dev/null"].problems.join(), /no tests ran/);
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
  assert.equal(definition.categories.spec.label, "Sealed Vitr spec check and its tests");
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
    ...tracked.filter(path => /^(\.agents|\.claude)\/skills\//.test(path) || /^scripts\/.*\.(mjs|sh)$/.test(path) && !/check-customer-data|verify-codex-login-evidence|lib\/product-contracts/.test(path))]) {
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
  assert.match(agents, /## Versioning rules/);
  assert.match(agents, /`npm run version:next` advances only the last component of the 0\.0\.x release\s+line/);
  assert.match(agents, /no\s+code increments them/);
  assert.match(agents, /`Vault\/` is private maintainer material/);
  assert.match(agents, /Builds run deterministic steps only/);
  assert.doesNotMatch(agents, /boc-owner-instruction|--owner-instruction/);
  assert.match(agents, /spending-approval questions/);
  assert.match(agents, /never IDE- or\s+client-specific/);
  for (const name of ["operations-center-implementation", "operations-center-planning", "operations-center-review", "ship-it"]) {
    const skill = await read(`.agents/skills/${name}/SKILL.md`);
    assert.match(skill, /tools\/vitr (propose|review)/, name);
    assert.match(skill, /## Validation delivery limits/, name);
    assert.match(skill, /## Release-only client delivery/, name);
  }
  const implementation = await read(".agents/skills/operations-center-implementation/SKILL.md");
  const validationStep = implementation.slice(implementation.indexOf("8. Run the specification's tests"), implementation.indexOf("9. Update issue history"));
  assert.match(validationStep, /Fix every broken test, check or tool you discover during the work, whoever introduced it/);
  assert.match(validationStep, /commit and validate the repair with the change/);
  assert.match(validationStep, /2026-12-09: "who touchs a file is irrlevent\. If you discover something broken it\s+should be fixed\."/);
  for (const path of execFileSync("git", ["ls-files", ".claude/skills"], { cwd: line, encoding: "utf8" }).split("\n").filter(Boolean)) {
    assert.equal(await read(path), await read(path.replace(/^\.claude\//, ".agents/")), `${path} mirrors .agents`);
  }
  const reviewer = await read("tools/vitr-reviewer.md");
  const shipIt = await read(".agents/skills/ship-it/SKILL.md");
  for (const [name, text] of [["AGENTS.md", agents], ["ship-it", shipIt], ["tools/vitr-reviewer.md", reviewer]]) {
    assert.doesNotMatch(text, /boc-owner-instruction|--owner-instruction|records the protected effects/, name);
    assert.doesNotMatch(text, /reads no\s+specification|Protected effects hold no release|2026-12-05/, name);
  }
  assert.doesNotMatch(reviewer, /## Protected effects receive heightened scrutiny|## Protected effects at release/);
  assert.match(reviewer, /Classify every such effect under\s+`protected_effects`/);
  for (const rule of ["Architecture and family boundaries", "Repository execution boundary", "Vault privacy",
    "Customer package isolation", "Release-only client delivery", "Versioning rules", "Protected effects",
    "Authentication impact", "## The reviewer itself", "decisions 0002", "0003"]) assert.ok(reviewer.includes(rule), rule);
});

// Whitespace-tolerant, so a rule wrapped across Markdown lines is still found.
const VERSION_REQUEST = /version\s+request|request\s+gate|unrequested\s+(public\s+)?API|explicit\s+request\s+for\s+that\s+exact\s+version|(API|version)[^.]{0,80}?require[s]?\s+the\s+human\s+user's\s+explicit\s+request/i;

test("the version-request scan finds a rule wrapped across Markdown lines", () => {
  assert.match("Capability\navailability is independent of API version, and API version changes require the\nhuman user's explicit request.", VERSION_REQUEST);
  assert.match("Public API version changes require the human user's explicit request.", VERSION_REQUEST);
  assert.doesNotMatch("the declared API version stays as\nadvertised and no client code increments it.", VERSION_REQUEST);
});

test("instructions, skills and reviewer guidance state deterministic versioning and carry no version request requirement", async () => {
  const tracked = execFileSync("git", ["ls-files", "AGENTS.md", "CLAUDE.md", "README.md", "tools/vitr-reviewer.md", ".agents", ".claude", "source"],
    { cwd: line, encoding: "utf8" }).split("\n").filter(path => /\.md$/.test(path));
  for (const path of tracked) {
    const text = await read(path);
    assert.doesNotMatch(text, VERSION_REQUEST, path);
    assert.doesNotMatch(text, /--release-line|version:next -- (patch|minor|major)|skill:version -- \S+ (patch|minor|major)/, path);
  }
  const reviewer = await read("tools/vitr-reviewer.md");
  assert.match(reviewer, /\*\*Versioning rules\.\*\* Versioning is deterministic code\./);
  assert.match(reviewer, /increments a public API contract version/);
  for (const name of ["operations-center-implementation", "operations-center-planning"]) {
    assert.match(await read(`.agents/skills/${name}/SKILL.md`), /deterministic versioning rules in `AGENTS\.md`|Versioning is deterministic code: follow the versioning rules in `AGENTS\.md`/, name);
  }
  assert.match(await read(".agents/skills/ship-it/SKILL.md"), /`npm run version:next`\s+advances only the last component of the 0\.0\.x release line and takes no\s+arguments/);
  const manifest = JSON.parse(await read("package-manifest.json"));
  assert.equal("release_line_transitions" in manifest, false);
  assert.match(manifest.version, /^0\.0\.\d+$/);
  const clients = execFileSync("git", ["ls-files", "clients"], { cwd: line, encoding: "utf8" }).split("\n");
  for (const reference of ["bos-app-discovery/references/discovery-contract.md", "bos-workflow-orchestrator/references/bosl-authoring.md"]) {
    const copies = clients.filter(path => path.endsWith(`/skills/${reference}`));
    assert.ok(copies.length > 0, reference);
    for (const client of copies) assert.equal(await read(client), await read(`source/platform/${reference}`), client);
  }
  for (const client of clients.filter(path => path.endsWith("/skills/bos-workflow-orchestrator/SKILL.md"))) {
    assert.doesNotMatch(await read(client), VERSION_REQUEST, client);
    assert.match(await read(client), /declared API version stays as\s+advertised and no client code increments it/, client);
  }
});

// The reviewer is Vitr. Only these exact historical identifiers and absence guards keep the retired name.
const RETIRED_NAME_EXCEPTIONS = [
  ["scripts/check-customer-data.mjs", /native\.kind !== "oracle-validation-record-v1"/g],
  ["tests/package-model.test.mjs", /\/oracle\|vitr\/i|\.agents\/skills\/oracle`|source\/platform\/oracle\/SKILL\.md`|\["oracle", "vitr"/g],
  ["tests/codex-login-surface-contract.test.mjs", /reviewer: "ORACLE" \}/g],
  // This file's own absence guards, as exact expressions, and rows of exactly this table's shape.
  ["tests/vitr-adoption.test.mjs", /\/\^oracle\/|\/oracle\|deterministic_|\/\^\(\\\.agents\|\\\.claude\)\\\/skills\\\/oracle\\\/\/|\/vitr\|oracle\/i|names the reviewer Oracle|\/oracle\/i\.test\(text\)|^ {2}\["[\w./-]+", \/[^\n]*\/gm?\],?$/gm]
];

test("no tracked file outside specs names the reviewer Oracle", async () => {
  const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: line, encoding: "utf8" }).split("\0")
    .filter(path => path && !path.startsWith("specs/") && !/\.(png|jpe?g|gif|zip|ico|woff2?)$/i.test(path));
  const offenders = [];
  for (const path of tracked) {
    let text = await read(path);
    for (const [file, pattern] of RETIRED_NAME_EXCEPTIONS) if (file === path) text = text.replace(pattern, "");
    if (/oracle/i.test(text)) offenders.push(path);
  }
  assert.deepEqual(offenders, []);
  // The exceptions stay narrow: each still matches what it excuses.
  for (const [file, pattern] of RETIRED_NAME_EXCEPTIONS) assert.match(await read(file), new RegExp(pattern.source, pattern.flags.replace("g", "")), file);
  assert.match(await read("tools/release.py"), /Vitr settles protected effects/);
  // An active reference on a guard line stays visible.
  const [, self] = RETIRED_NAME_EXCEPTIONS.find(([file]) => file === "tests/vitr-adoption.test.mjs");
  // The samples assemble the retired name so this fixture is not itself an active reference.
  const retired = ["Or", "acle"].join("");
  for (const sample of [`const reviewer = "${retired.toUpperCase()}"; assert.doesNotMatch("safe", /removed/);`,
    `assert.doesNotMatch(name, /^${retired.toLowerCase()}/, name); const reviewer = "${retired}";`]) {
    const text = sample.replace(self, "");
    assert.ok(/oracle/i.test(text), sample);
  }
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
