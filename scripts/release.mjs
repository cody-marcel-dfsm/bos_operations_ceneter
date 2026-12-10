import { execFileSync, spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptRoot = fileURLToPath(new URL("../", import.meta.url));

export const releaseStatus = root => JSON.parse(execFileSync("python3", ["tools/release.py", "status"],
  { cwd: root, encoding: "utf8" }));
export const runScript = (root, script) => spawnSync("npm", ["run", script], { cwd: root, stdio: "inherit" }).status ?? 1;

// npm run release: committed work runs the deterministic release check and no model step.
// The status reader and script runner are injectable for tests; callers use the defaults.
export function release({ root = scriptRoot, status = releaseStatus, run = runScript, log = console.log } = {}) {
  const selected = status(root);
  if (["NO_CHANGES", "DELIVER"].includes(selected.state)) {
    log(selected.state);
    return 0;
  }
  if (["INTEGRATE", "BASELINE_UNAVAILABLE"].includes(selected.state)) throw new Error(selected.reason);
  return run(root, "release:check");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = release();
