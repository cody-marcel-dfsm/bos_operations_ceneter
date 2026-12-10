// Owner direction, Cody, 2026-12-10: "we don't have throw away repositories. you should have
// exactly 1 code line on this machine." Tests and tools never create a Git repository: no
// `git init`, `git clone`, bare repository or added worktree, and a test's own commits, tags and
// configuration go to the in-process fake (tests/helpers/fake-git.mjs), never to real Git, which
// under Vitr's candidate run sees the project's one repository. This scan fails when any file
// under tests/, scripts/ or tools/ spawns one of those forms, directly or through a wrapper.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const self = "tests/no-temporary-git-repositories.test.mjs";
const SCANNED = /\.(?:mjs|cjs|js|py|sh)$/u;
const SKIPPED = new Set(["node_modules", "vendor", "__pycache__", ".vitr"]);
// The commit the original offending sources are read from, read-only: the base this change's
// sealed specification records.
const BEFORE = "465b7584716fc1dd7b3f086efd1ad88e308dd1db";
const ORIGINAL_OFFENDERS = ["tests/marketplace-publication.test.mjs", "tests/marketplace-update.test.mjs",
  "tests/marketplace-reviewer-tools.test.mjs", "tests/publication-history.test.mjs", "tests/feedback-event-subscriber.test.mjs",
  "tests/skill-import.test.mjs", "tests/notification-host-installer.test.mjs", "tests/versioned-skills.test.mjs",
  "tests/privacy-coverage.test.mjs", "tests/release-version.test.mjs", "tests/release-tool.test.mjs",
  "tests/helpers/vitr-fixture.mjs", "scripts/lib/skill-import.mjs", "tools/vitr"];

const CREATING = "init|clone|worktree";
const WRITING = "commit|tag";
const SPAWN = String.raw`(?:execFileSync|execFile|spawnSync|spawn|execSync|exec|execute|run|subprocess\.(?:run|check_output|check_call|Popen|call))`;
const GIT = String.raw`\(?\s*\[?\s*["'\x60]git["'\x60]`;

// Every repository-creating form in one source text, and with `writes` every real-Git commit,
// tag or configuration write a test makes: [form, excerpt]. Repository scripts (the hook
// installer's `config core.hooksPath`) configure the one checkout and are scanned for creation.
export function repositoryCreation(text, { writes = true } = {}) {
  const found = [];
  const add = (form, match) => found.push([form, match[0].slice(0, 120)]);
  // A spawn of the literal git executable whose argument list names a forbidden subcommand.
  for (const match of text.matchAll(new RegExp(String.raw`${SPAWN}${GIT}\s*,?\s*\[?([^)]{0,400})`, "gu"))) {
    const argv = match[1];
    if (new RegExp(String.raw`["'\x60](?:${CREATING})["'\x60]|["'\x60]--bare["'\x60]`, "u").test(argv)) add("spawn", match);
    else if (writes && new RegExp(String.raw`["'\x60](?:${WRITING})["'\x60]`, "u").test(argv)) add("spawn-write", match);
    else if (writes && /["'`]config["'`]\s*,\s*(?!["'`]--(?:get|list))/u.test(argv)) add("spawn-config", match);
  }
  // A shell command line that runs git init, clone or worktree add and, in tests, commit, tag
  // or a configuration write.
  const shellCommands = writes ? String.raw`init|clone|worktree\s+add|commit|tag|config(?!\s+--(?:get|list)|\s+-l\b)` : String.raw`init|clone|worktree\s+add`;
  for (const match of text.matchAll(new RegExp(String.raw`(?:^|[\s;&|("'\x60])git\s+(?:-[-\w.=]+(?:\s+[^\s-][^\s]*)?\s+)*(?:${shellCommands})\b(?=\s|$|["'\x60])`, "gmu"))) {
    if (/(?:execSync|exec|spawn|run|system)\s*\(\s*["'`][^"'`]*$/u.test(text.slice(Math.max(0, match.index - 80), match.index + 1)) || /^\s*git\s/u.test(match[0])) add("shell", match);
  }
  // A wrapper this file defines over the real git executable, called with a forbidden subcommand.
  const wrappers = new Set();
  for (const match of text.matchAll(new RegExp(String.raw`(?:const|let|var|function|def)\s+([A-Za-z_$][\w$]*)\s*=?\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)?\s*(?:=>|:)?\s*\{?[^;]{0,240}?${SPAWN}${GIT}`, "gu"))) wrappers.add(match[1]);
  for (const name of wrappers) {
    const call = new RegExp(String.raw`(?<![\w$.])${name.replace(/\$/gu, "\\$")}\(\s*(?:[\w$.]+\s*,\s*)*\[?\s*["'\x60](${CREATING}|${WRITING}|config)["'\x60]\s*(,\s*["'\x60]([^"'\x60]*)["'\x60])?`, "gu");
    for (const match of text.matchAll(call)) {
      if (!writes && !new RegExp(`^(?:${CREATING})$`, "u").test(match[1])) continue;
      if (match[1] === "config" && /^--(?:get|list)/u.test(match[3] ?? "")) continue;
      add(`wrapper ${name}`, match);
    }
  }
  // A package installation from a Git URL, which clones the repository (pip's git+https).
  for (const match of text.matchAll(/git\+(?:https?|ssh|file|git):\/\//gu)) add("vcs-install", match);
  // Argument lists of a repository creation, however they reach git.
  for (const match of text.matchAll(/\[\s*\[\s*["'`](?:init|clone)["'`]|["'`]init["'`]\s*,\s*["'`](?:-q|--quiet|--bare|-b|--initial-branch[^"'`]*)["'`]|["'`]clone["'`]\s*,\s*["'`](?:-q|--quiet|--bare|--depth[^"'`]*|--mirror)["'`]|["'`]init["'`]\s*,\s*["'`]--bare["'`]/gu)) add("argv", match);
  return found;
}

function scanned() {
  const files = [];
  const walk = directory => {
    for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
      const path = `${directory}/${entry.name}`;
      if (entry.isDirectory()) { if (!SKIPPED.has(entry.name)) walk(path); }
      else if (entry.isFile() && path !== self && (SCANNED.test(entry.name) || (!entry.name.includes(".") &&
        readFileSync(join(root, path)).subarray(0, 2).toString() === "#!"))) files.push(path);
    }
  };
  for (const directory of ["tests", "scripts", "tools"]) walk(directory);
  return files.sort();
}

test("no test, script or tool creates a Git repository or writes with real Git", () => {
  const files = scanned();
  assert.ok(files.length > 50, "the scan reads the repository's tests, scripts and tools");
  const offenders = files.flatMap(path => repositoryCreation(readFileSync(join(root, path), "utf8"), { writes: path.startsWith("tests/") }).map(([form, excerpt]) => `${path}: ${form}: ${excerpt}`));
  assert.deepEqual(offenders, []);
});

test("the scan detects direct, shell, wrapper and argument-list repository creation", () => {
  const q = "\"";
  const offending = [
    `execFileSync(${q}git${q}, [${q}init${q}, ${q}-q${q}]);`,
    `await run('git',['init','--quiet'],{cwd:root});`,
    `execFileSync("git", ["-C", other, "clone", "--quiet", origin, other]);`,
    `await exec("git", ["init", "--bare", directory]);`,
    `spawnSync("git", ["worktree", "add", path]);`,
    `execFileSync("git", ["-C", root, "commit", "-m", "x"]);`,
    `execFileSync("git", ["tag", "v1"]);`,
    `execFileSync("git", ["config", "user.name", "Synthetic"]);`,
    `const git=(root,...args)=>execFileSync("git",["-C",root,...args]);\ngit(source,"init","--initial-branch=main");`,
    `const git = (...args) => execFileSync("git", args, { cwd });\ngit("commit", "-qm", "x");`,
    `const git = (...args) => execFileSync("git", args, { cwd });\ngit("config", "user.email", "x@example.invalid");`,
    `for (const args of [["init", "-q"], ["config", "user.name", "x"]]) await exec("git", args);`,
    `subprocess.run(["git", "clone", url, path])`,
    `execSync("git init -q " + path);`,
    `git clone https://example.invalid/r.git\n`,
    `execSync("git worktree add /synthetic/another-line");`,
    `execSync("git commit -am synthetic");`,
    `execSync("git -C root tag v1");`,
    `execSync("git config user.name Synthetic");`,
    `pip install "vitr @ git+https://example.invalid/vitr@${"0".repeat(40)}"`,
  ];
  for (const text of offending) assert.ok(repositoryCreation(text).length, `undetected: ${text}`);
  const permitted = [
    `execFileSync("git", ["ls-files", "scripts"], { cwd });`,
    `execFileSync("git", ["--no-replace-objects", "cat-file", "blob", blob]);`,
    `const git = (...args) => execFileSync("git", args, { cwd });\ngit("config", "--get", "remote.origin.url");`,
    `world.execSync("git", ["-C", repo, "push", "--quiet", "origin", "main"]);`,
    `const text = \`remote: \${remote}\`; // data that names a clone URL`,
    `subprocess.run([*GIT, "-C", str(root), "config", "--get-all", key])`,
    `pip install "vitr @ https://example.invalid/vitr/archive/${"0".repeat(40)}.tar.gz"`,
    `execSync("git config --get remote.origin.url");`,
    `execSync("git log --format=%H -- tag");`,
    `execSync("git ls-files scripts");`,
  ];
  for (const text of permitted) assert.deepEqual(repositoryCreation(text), [], text);
  // Outside tests a configuration write to the one checkout is permitted; creation never is.
  assert.deepEqual(repositoryCreation(`spawnSync("git", ["config", "--local", "core.hooksPath", ".githooks"]);`, { writes: false }), []);
  assert.ok(repositoryCreation(`spawnSync("git", ["init", "--bare", directory]);`, { writes: false }).length);
  assert.ok(repositoryCreation(`execSync("git worktree add /synthetic/another-line");`, { writes: false }).length);
  assert.deepEqual(repositoryCreation(`execSync("git config core.hooksPath .githooks");`, { writes: false }), []);
});

test("fail before, pass after: every original offending source is detected and its current source is clean", () => {
  for (const path of ORIGINAL_OFFENDERS) {
    const before = execFileSync("git", ["cat-file", "blob", `${BEFORE}:${path}`], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    assert.ok(repositoryCreation(before).length, `the original ${path} is detected`);
    assert.deepEqual(repositoryCreation(readFileSync(join(root, path), "utf8"), { writes: path.startsWith("tests/") }), [], `the current ${path} is clean`);
  }
});

// Owner direction, 2026-12-10: test working files live only in the one checkout's
// Vault/tmp/<workflow>/ (tests/helpers/scratch.mjs) and are removed when their test ends; tests
// and the test runner never acquire the system temporary directory. Synthetic "/tmp/..." strings
// that are only data, and TMPDIR values a test sets to a Vault/tmp directory, are allowed.
export function systemTemporaryUse(text) {
  const found = [];
  const add = (form, match) => found.push([form, match[0].trim().slice(0, 120)]);
  for (const match of text.matchAll(/\btmpdir\s*\(|\bos\.tmpdir\b|\{[^}]*\btmpdir\b[^}]*\}\s*(?:from\s*["']node:os["']|=\s*(?:await\s+)?(?:import|require)\(\s*["'](?:node:)?os["'])/gu)) add("tmpdir", match);
  for (const match of text.matchAll(/\bgettempdir\s*\(|\btempfile\.(?:TemporaryDirectory|mkdtemp|mkstemp|NamedTemporaryFile|TemporaryFile|SpooledTemporaryFile)\((?![^)]*\bdir\s*=)[^)]*\)/gu)) add("tempfile", match);
  for (const match of text.matchAll(/\bmkdtemp(?:Sync)?\(\s*(?:join\(\s*)?["'`]\/(?:var\/)?tmp\b/gu)) add("system-path", match);
  return found;
}

const SYSTEM_TEMPORARY_BEFORE = "0330b31186823dcf26f61adb0904b5d0e71fd6c9";
const SYSTEM_TEMPORARY_OFFENDERS = ["tests/marketplace-reviewer-host.test.mjs", "tests/notification-host.test.mjs",
  "tests/helpers/temporary-directory.mjs", "tests/test-temp-cleanup.test.mjs", "tests/native_auth_acceptance_test.py",
  "tests/package-model.test.mjs", "tests/customer-data-privacy.test.mjs", "tests/context-selection.test.mjs", "scripts/run-tests.mjs"];

test("no test, test helper or the test runner uses the system temporary directory", () => {
  const files = [...scanned().filter(path => path.startsWith("tests/")), "scripts/run-tests.mjs", self];
  const offenders = files.flatMap(path => systemTemporaryUse(readFileSync(join(root, path), "utf8")
    .replace(path === self ? /\/\/ fixtures:start[\s\S]*?\/\/ fixtures:end/gu : /$^/u, "")).map(([form, excerpt]) => `${path}: ${form}: ${excerpt}`));
  assert.deepEqual(offenders, []);
});

test("the system-temporary scan detects each acquisition form and allows data strings and Vault TMPDIR", () => {
  // fixtures:start
  for (const text of [
    `import { tmpdir } from "node:os";`, `const { tmpdir } = await import('node:os');`, `mkdtemp(join(tmpdir(), "x-"))`,
    `const root = os.tmpdir();`, `with tempfile.TemporaryDirectory() as tmp:`, `tempfile.mkdtemp(prefix="x")`,
    `tempfile.gettempdir()`, `mkdtempSync("/tmp/x-")`, `await mkdtemp(join("/var/tmp", "x-"))`
  ]) assert.ok(systemTemporaryUse(text).length, text);
  for (const text of [
    `const scratch = scratchRoot("package-model");`, `tempfile.TemporaryDirectory(dir=SCRATCH)`,
    `{ candidate_acceptance: "/tmp/evidence.json" }`, `env: { TMPDIR: root }`, `join(process.env.TMPDIR, "leaked-")`,
    `"video-ads@bos-education-center installed /tmp/video-ads"`
  ]) assert.deepEqual(systemTemporaryUse(text), [], text);
  // fixtures:end
});

test("fail before, pass after: the former system-temporary users are detected and now clean", () => {
  for (const path of SYSTEM_TEMPORARY_OFFENDERS) {
    const before = execFileSync("git", ["cat-file", "blob", `${SYSTEM_TEMPORARY_BEFORE}:${path}`], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    assert.ok(systemTemporaryUse(before).length, `the original ${path} is detected`);
    assert.deepEqual(systemTemporaryUse(readFileSync(join(root, path), "utf8")), [], `the current ${path} is clean`);
  }
});
