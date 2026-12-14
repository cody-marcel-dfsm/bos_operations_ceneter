// Runs the publication workflow's own confinement probe with the pinned Vitr. On the GitHub
// runner the admission step has exported VITR_CI_PROFILE and the whole probe runs, proving the
// admitted interpreter carries that profile. Elsewhere no CI profile exists, so the two profile
// lines are left out. Either way the confined run is unprivileged, writes its own run directory
// and cannot write vitr.toml.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { ensureVitr, line, vitrPython } from "../tests/helpers/vitr-fixture.mjs";

function workflowProbe() {
  const workflow = readFileSync(join(line, ".github/workflows/publication-safety.yml"), "utf8");
  const step = workflow.slice(workflow.indexOf("- name: Verify Vitr's confinement"));
  const body = step.slice(step.indexOf("<<'PYTHON'\n") + "<<'PYTHON'\n".length, step.indexOf("\n          PYTHON\n"));
  assert.ok(body.includes("gitio.confine(root, writable, probe)"), "the workflow carries the confinement probe");
  return body.split("\n").map(row => row.replace(/^ {10}/u, "")).join("\n") + "\n";
}

test("the workflow's confinement probe passes with the pinned Vitr interpreter", () => {
  ensureVitr();
  const profileLines = /^(profile = Path\('\/proc\/self\/attr\/current'\)|assert profile\.split)/u;
  const body = workflowProbe();
  assert.equal(body.split("\n").filter(row => profileLines.test(row)).length, 2);
  const probe = process.env.VITR_CI_PROFILE ? body : body.split("\n").filter(row => !profileLines.test(row)).join("\n");
  const output = execFileSync(vitrPython, ["-I", "-"], { cwd: line, input: probe, encoding: "utf8" });
  assert.equal(output, "");
});
