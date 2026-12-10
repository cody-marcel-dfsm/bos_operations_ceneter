#!/usr/bin/env node
// Runs `node --test` with TMPDIR set to a fresh private directory under the one checkout's
// Vault/tmp/tr/ and fails when the run leaves anything in it. The directory is always removed
// afterwards; the system temporary directory and the caller's TMPDIR are never used.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

// The default selection, tests/*.test.mjs, expanded here because Node 20's --test takes no globs.
export function defaultTargets(root = repositoryRoot) {
  return readdirSync(join(root, "tests"), { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith(".test.mjs"))
    .map(entry => join(root, "tests", entry.name))
    .sort();
}

// Vault/tmp/tr/ of the checkout that owns this Git directory (under a Vitr candidate run, the
// project's one checkout). Short, so sockets the tests bind under TMPDIR stay within the
// 103-byte path limit.
export function defaultBase(root = repositoryRoot) {
  const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: root, encoding: "utf8" }).trim();
  const base = join(dirname(common), "Vault", "tmp", "tr");
  mkdirSync(base, { recursive: true });
  return base;
}

export async function runTests(targets, { node = process.execPath, stdio = "inherit", env = process.env, base = defaultBase(), log = message => console.error(message) } = {}) {
  const directory = mkdtempSync(join(base, "t"));
  let status = 1;
  try {
    // NODE_TEST_CONTEXT marks a process the test runner spawned; the run is a top-level one.
    const { NODE_TEST_CONTEXT, ...inherited } = env;
    status = await new Promise(resolve => {
      const child = spawn(node, ["--test", ...(targets.length ? targets : defaultTargets())], {
        stdio,
        env: { ...inherited, TMPDIR: directory, NODE_DISABLE_COMPILE_CACHE: "1" }
      });
      child.once("error", error => { log(`run-tests: could not start node --test: ${error.message}`); resolve(1); });
      child.once("close", code => resolve(code ?? 1));
    });
    const leftovers = readdirSync(directory).sort();
    if (leftovers.length) {
      log(`run-tests: the tests left ${leftovers.length} entr${leftovers.length === 1 ? "y" : "ies"} in their temporary directory:`);
      for (const name of leftovers) log(`  ${name}`);
      status = 1;
    }
  } finally {
    try {
      rmSync(directory, { recursive: true, force: true });
    } catch (error) {
      log(`run-tests: could not remove ${directory}: ${error.message}`);
      status = 1;
    }
  }
  return status;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await runTests(process.argv.slice(2));
}
