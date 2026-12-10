import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { scratchRoot } from "./scratch.mjs";

// Creates a private directory under the one checkout's Vault/tmp/temporary-directory/ and
// registers its recursive removal on the test, so it is removed whether the test passes or fails.
export async function temporaryDirectory(t, prefix) {
  if (typeof t?.after !== "function") throw new TypeError("temporaryDirectory needs the test context");
  const directory = await mkdtemp(join(scratchRoot("temporary-directory"), prefix));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}
