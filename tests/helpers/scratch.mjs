// The one checkout's Vault/tmp/<workflow>/, for test working files. Under Vitr's candidate run the tests
// execute from a copy of the commit whose Git commands see the project's one repository through
// GIT_DIR, and the copy's longer path would push private socket paths past the AF_UNIX limit;
// the checkout that owns that Git directory keeps them compact. Read-only Git: no repository is
// created or changed.
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));

export function scratchRoot(workflow) {
  if (!/^[a-z][a-z0-9-]{0,23}$/u.test(workflow ?? "")) throw new Error("A short workflow name is required");
  const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: here, encoding: "utf8" }).trim();
  const directory = join(dirname(common), "Vault", "tmp", workflow);
  mkdirSync(directory, { recursive: true });
  return directory;
}
