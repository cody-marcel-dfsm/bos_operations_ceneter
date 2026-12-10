// Vault/tmp/<workflow>/ of the checkout the tests run from, for test working files. Under Vitr's
// candidate run the tests execute from a copy of the commit whose Git commands see the project's
// one repository through GIT_DIR and GIT_WORK_TREE; Vitr confines that run so the project's own
// checkout is read-only and the copy is writable, so scratchRoot resolves the work tree Git names
// (the copy there, the canonical checkout otherwise). Socket fixtures keep the compact path of the
// checkout that owns the Git directory: the copy's longer path would push private socket paths past
// the AF_UNIX limit. Read-only Git: no repository is created or changed.
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));

let workTree, checkout;
const git = args => execFileSync("git", args, { cwd: here, encoding: "utf8" }).trim();
const workflowDirectory = (root, workflow) => {
  const directory = join(root, "Vault", "tmp", workflow);
  mkdirSync(directory, { recursive: true });
  return directory;
};
// Vault/tmp/<workflow>/ of the work tree the tests run from; each test removes what it creates there.
export function scratchRoot(workflow) {
  if (!/^[a-z][a-z0-9-]{0,47}$/u.test(workflow ?? "")) throw new Error("A workflow name is required");
  workTree ??= git(["rev-parse", "--show-toplevel"]);
  return workflowDirectory(workTree, workflow);
}

// A fresh, compact directory Vault/tmp/<workflow>/<four characters> for fixtures that bind
// private sockets: with a two-character workflow name a CI checkout prefix such as
// /home/runner/work/<repository>/<repository>/ still leaves "<directory>/run/<16 characters>"
// within the 103-byte AF_UNIX path budget.
export function compactScratch(workflow) {
  if (!/^[a-z]{2}$/u.test(workflow ?? "")) throw new Error("A two-letter workflow name is required");
  checkout ??= dirname(git(["rev-parse", "--path-format=absolute", "--git-common-dir"]));
  const parent = workflowDirectory(checkout, workflow);
  for (;;) {
    const directory = join(parent, randomBytes(3).toString("base64url").toLowerCase().replace(/[^a-z0-9]/gu, "x"));
    try { mkdirSync(directory, { mode: 0o700 }); return directory; }
    catch (error) { if (error.code !== "EEXIST") throw error; }
  }
}
