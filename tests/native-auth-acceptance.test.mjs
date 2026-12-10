// Runs the native auth Python suite (tests/native_auth_acceptance_test.py) under node --test,
// so the Node runner and Vitr's node-complete runner execute it. A run counts only when it ran
// at least one test and every test passed: no failure, error, skip, expected failure or
// unexpected success. Python's own output is reported.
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
  // unittest prints a bare "OK" only for complete success; skips and expected failures add a
  // parenthesized count ("OK (skipped=1)", "OK (expected failures=1)").
  assert.match(output, /^OK$/mu, output.slice(-2000));
  assert.doesNotMatch(output, /\b(?:skipped|expected failures|unexpected successes)=\d+/u, output.slice(-2000));
});
