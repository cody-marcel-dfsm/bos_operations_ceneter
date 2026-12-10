import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const line = new URL("../", import.meta.url);
const read = path => readFile(new URL(path, line), "utf8");
const words = text => text.replace(/\s+/g, " ");
const section = (text, heading) => {
  const start = text.indexOf(heading);
  assert.ok(start >= 0, heading);
  const end = text.indexOf("\n## ", start + 1);
  return { start, text: words(text.slice(start, end < 0 ? undefined : end)) };
};

// Every client surface that ships the BOS plugin's design skills.
const clientSkillRoots = [
  "clients/claude/plugins/bos/skills",
  "clients/codex/plugins/bos/skills",
  "clients/copilot/products/bos/skills",
  "clients/gemini/extensions/bos/skills",
  "clients/muse/plugins/bos/skills"
];
const copies = name => [`source/platform/${name}`, ...clientSkillRoots].map(root => root.startsWith("source/") ? `${root}/SKILL.md` : `${root}/${name}/SKILL.md`);

function assertPlanning(planning, path) {
  const { start, text } = section(planning, "## API and MCP discovery first");
  assert.match(text, /Every design starts from its API\./, path);
  assert.match(text, /State each capability as a discovered operation first: its name, input and output schema, and the authority that admits it, published through MCP discovery so the identity and every client reach it there\./, path);
  assert.match(text, /UIs feed off that API: a UI is designed after the operations it renders and calls the same operations any client calls\./, path);
  assert.ok(start < planning.indexOf("## Platform invariants"), `${path}: precedes platform invariants`);
}

function assertReview(review, path) {
  const { text } = section(review, "## API and MCP discovery first");
  assert.match(text, /Confirm that a design states its discovered operations first/, path);
  assert.match(text, /input and output schema and admitting authority, published through MCP discovery, before any UI the change adds or changes/, path);
  assert.match(text, /each UI renders and calls those same operations that any client calls/, path);
}

function assertImplementation(implementation, path) {
  const { text } = section(implementation, "## Workflow");
  assert.match(text, /Build each discovered operation first, then the UI on that operation\./, path);
}

for (const [name, check] of [["planning", assertPlanning], ["review", assertReview], ["implementation", assertImplementation]]) {
  test(`${name} carries API and MCP discovery first in source and every generated client copy`, async () => {
    const paths = copies(name);
    assert.equal(paths.length, 6);
    for (const path of paths) check(await read(path), path);
  });
}

test("the customer design guidance names no organization", async () => {
  for (const name of ["planning", "review", "implementation"]) {
    const text = await read(`source/platform/${name}/SKILL.md`);
    const { text: guidance } = section(text, name === "implementation" ? "## Workflow" : "## API and MCP discovery first");
    assert.doesNotMatch(guidance, /Cody|owner direction|Infinite State|dfsm/i, name);
  }
});
