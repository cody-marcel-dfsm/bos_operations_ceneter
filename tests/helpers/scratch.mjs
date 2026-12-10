// The one checkout's Vault/tmp/<workflow>/, for test working files. Under Vitr's candidate run the tests
// execute from a copy of the commit whose Git commands see the project's one repository through
// GIT_DIR, and the copy's longer path would push private socket paths past the AF_UNIX limit;
// the checkout that owns that Git directory keeps them compact. Read-only Git: no repository is
// created or changed.
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));

let checkout;
// Vault/tmp/<workflow>/ of the one checkout; each test removes what it creates there.
export function scratchRoot(workflow) {
  if (!/^[a-z][a-z0-9-]{0,47}$/u.test(workflow ?? "")) throw new Error("A workflow name is required");
  checkout ??= dirname(execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: here, encoding: "utf8" }).trim());
  const directory = join(checkout, "Vault", "tmp", workflow);
  mkdirSync(directory, { recursive: true });
  return directory;
}

// A fresh, compact directory Vault/tmp/<workflow>/<four characters> for fixtures that bind
// private sockets: with a two-character workflow name a CI checkout prefix such as
// /home/runner/work/<repository>/<repository>/ still leaves "<directory>/run/<16 characters>"
// within the 103-byte AF_UNIX path budget.
export function compactScratch(workflow) {
  if (!/^[a-z]{2}$/u.test(workflow ?? "")) throw new Error("A two-letter workflow name is required");
  const parent = scratchRoot(workflow);
  for (;;) {
    const directory = join(parent, randomBytes(3).toString("base64url").toLowerCase().replace(/[^a-z0-9]/gu, "x"));
    try { mkdirSync(directory, { mode: 0o700 }); return directory; }
    catch (error) { if (error.code !== "EEXIST") throw error; }
  }
}
