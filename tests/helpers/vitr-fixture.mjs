// This checkout's installed Vitr, for tests that run Vitr's own Python code in-process.
// tools/vitr installs Vitr at the pin first. Tests never create a Git repository for Vitr to
// read (owner direction, Cody, 2026-12-10: "we don't have throw away repositories. you should
// have exactly 1 code line on this machine.").
//
// `line` is the tree the tests run in: the checkout itself, or Vitr's candidate copy
// (.vitr/runs/candidate-*/files) when Vitr runs a specification's tests. Vitr is installed only
// in the project's one checkout, `checkout`: the parent of the Git common directory, which the
// candidate copy's Git environment names. Running tools/vitr in the copy would try to install
// Vitr there, which fails offline in the build's sandbox.
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const line = fileURLToPath(new URL("../../", import.meta.url)).replace(/\/$/, "");
export const checkout = dirname(execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"],
  { cwd: line, encoding: "utf8" }).trim());
export const vitrPython = join(checkout, ".vitr/venv/bin/python");

// The environment for a Git command that reads the checkout itself, without the candidate
// copy's Git redirects (GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE and the like).
export const checkoutGitEnvironment = () => Object.fromEntries(Object.entries(process.env)
  .filter(([key]) => !["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES"].includes(key)));

let installed = false;
export function ensureVitr() {
  if (!installed) execFileSync(join(checkout, "tools/vitr"), ["--version"], { stdio: "pipe" });
  installed = true;
}
