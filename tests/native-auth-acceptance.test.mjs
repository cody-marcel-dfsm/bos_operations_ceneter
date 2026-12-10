// Runs the native auth Python suite (tests/native_auth_acceptance_test.py) under node --test,
// so the Node runner and Vitr's node-complete runner execute it. A run counts only when it ran
// at least one test and every test passed; Python's own failure output is reported.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = fileURLToPath(new URL("../", import.meta.url));

test("the native auth Python suite runs at least one test and passes", () => {
  const result = spawnSync("python3", ["-B", "-m", "unittest", "tests/native_auth_acceptance_test.py"], { cwd: root, encoding: "utf8" });
  assert.equal(result.error, undefined, String(result.error));
  const output = result.stdout + result.stderr;
  assert.equal(result.status, 0, output.slice(-4000));
  const ran = /^Ran (\d+) tests? in /mu.exec(output);
  assert.ok(ran && Number(ran[1]) > 0, output.slice(-2000));
  assert.match(output, /^OK\b/mu);
});
