import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Creates a private directory under the current TMPDIR and registers its recursive
// removal on the test, so it is removed whether the test passes or fails.
export async function temporaryDirectory(t, prefix) {
  if (typeof t?.after !== "function") throw new TypeError("temporaryDirectory needs the test context");
  const directory = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}
