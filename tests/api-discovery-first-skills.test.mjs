import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const line = new URL("../", import.meta.url);
const read = path => readFile(new URL(path, line), "utf8");
const words = text => text.replace(/\s+/g, " ");

test("planning starts every design from discovered operations and feeds UIs off that API", async () => {
  const planning = await read(".agents/skills/operations-center-planning/SKILL.md");
  const start = planning.indexOf("## API and MCP discovery first (owner direction, Cody, 2026-12-10)");
  assert.ok(start >= 0, "planning section");
  const section = words(planning.slice(start, planning.indexOf("\n## ", start + 1)));
  assert.match(section, /Every design starts from its API\./);
  assert.match(section, /State each capability as a discovered operation first: its name, input and output schema, and the authority that admits it, published through MCP discovery so the identity and every client reach it there\./);
  assert.match(section, /UIs feed off that API: a UI is designed after the operations it renders and calls the same operations any client calls\./);
  assert.match(section, /A proposal lists its discovered operations before any UI it adds or changes\./);
  assert.ok(start < planning.indexOf("## Proposal review"), "precedes proposal review");
});

test("review confirms a design states its discovered operations first", async () => {
  const review = await read(".agents/skills/operations-center-review/SKILL.md");
  const start = review.indexOf("## API and MCP discovery first");
  assert.ok(start >= 0, "review check");
  const section = words(review.slice(start, review.indexOf("\n## ", start + 1)));
  assert.match(section, /Confirm that a design states its discovered operations first/);
  assert.match(section, /listed before any UI the change adds or changes/);
  assert.match(section, /renders and calls those same operations that any client calls/);
});

test("implementation's proposal step lists discovered operations before UI and its mirror is identical", async () => {
  const implementation = await read(".agents/skills/operations-center-implementation/SKILL.md");
  const step = words(implementation.slice(implementation.indexOf("1. Investigate current behavior."), implementation.indexOf("2. On `APPROVED`")));
  assert.match(step, /Design from the API first: list each discovered operation \(name, input and output schema, admitting authority, published through MCP discovery\) before any UI the change adds or changes, and have that UI call those same operations\./);
  assert.ok(step.indexOf("Design from the API first") < step.indexOf("tools/vitr propose"));
  assert.equal(await read(".claude/skills/operations-center-implementation/SKILL.md"), implementation);
});
