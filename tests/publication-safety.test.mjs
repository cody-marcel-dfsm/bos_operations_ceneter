import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import test from "node:test";

import {
  publicationFailures,
  validatePublicationPaths,
} from "../scripts/check-publication-safety.mjs";

test("publication safety rejects Vault and unclassified top-level paths", () => {
  assert.deepEqual(validatePublicationPaths(["package-lock.json"]), []);
  assert.deepEqual(validatePublicationPaths(["skill-release-manifest.json"]), []);
  assert.deepEqual(validatePublicationPaths(["CLAUDE.md", ".claude/skills/operations-center-implementation/SKILL.md"]), []);
  assert.deepEqual(validatePublicationPaths(["vitr.toml", "specs/adopt-vitr.json", "tools/vitr-reviewer.md"]), []);
  assert.deepEqual(validatePublicationPaths(["vitr.toml.backup"]), ["Path is outside the public allowlist: vitr.toml.backup"]);
  assert.deepEqual(validatePublicationPaths(["CLAUDE.md.backup"]), [
    "Path is outside the public allowlist: CLAUDE.md.backup",
  ]);
  assert.deepEqual(validatePublicationPaths(["skill-release-manifest.json.backup"]), [
    "Path is outside the public allowlist: skill-release-manifest.json.backup",
  ]);
  assert.deepEqual(validatePublicationPaths(["package-lock.json.backup"]), [
    "Path is outside the public allowlist: package-lock.json.backup",
  ]);
  assert.deepEqual(validatePublicationPaths(["Vault/docs/private.md"]), [
    "Private Vault path is public: Vault/docs/private.md",
  ]);
  assert.deepEqual(validatePublicationPaths(["private-notes/incident.md"]), [
    "Path is outside the public allowlist: private-notes/incident.md",
  ]);
});

test("current tracked files and reachable refs contain no Vault history", async () => {
  assert.deepEqual(await publicationFailures(), []);
});

test("publication workflow runs the safety checks unconditionally, then Vitr's range check", async () => {
  const workflow = await readFile(new URL("../.github/workflows/publication-safety.yml", import.meta.url), "utf8");
  const packageJson = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.doesNotMatch(workflow, /refs\/pull|publication-audit/);
  assert.match(workflow, /^  verify-public-repository:$/m);
  const order = ["npm ci", "npm run check:privacy", "npm run check:publication", "npm run check:history",
    "tools/vitr --version", "node-version: 20",
    'run: node --version && node --test --test-name-pattern="^node-complete " tests/vitr-adoption.test.mjs',
    "node-version: 22\n      - name: Check the range's sealed", 'tools/vitr check --base "$RANGE_BASE" --context build'].map(step => workflow.indexOf(step));
  for (const [index, position] of order.entries()) {
    assert.ok(position > 0, `workflow step ${index} is present`);
    if (index) assert.ok(position > order[index - 1], `workflow step ${index} follows step ${index - 1}`);
  }
  assert.doesNotMatch(workflow, /^\s+if:/m, "no step is conditional");
  assert.equal(packageJson.scripts["check:history"], "node scripts/check-publication-history.mjs");
  assert.match(workflow, /BOC_PUBLICATION_BASE="\$RANGE_BASE" BOC_PUBLICATION_SOURCE="\$\(git rev-parse HEAD\)" npm run check:history/);
});

test("the single release branch is version-named and IDE-neutral", async () => {
  // Owner direction (Cody): one release branch named by version, never IDE specific.
  const workflow = await readFile(new URL("../.github/workflows/publication-safety.yml", import.meta.url), "utf8");
  const release = await readFile(new URL("../tools/release.py", import.meta.url), "utf8");
  const shipIt = await readFile(new URL("../.agents/skills/ship-it/SKILL.md", import.meta.url), "utf8");
  assert.match(workflow, /branches: \[main, 'release\/\*'/);
  assert.match(workflow, /refs\/heads\/release\/\*\)/);
  for (const text of [workflow, release, shipIt]) assert.doesNotMatch(text, /codex\/release/);
  assert.match(release, /branch = f"release\/\{versions\['version'\]\}"/);
  assert.match(shipIt, /`release\/<version>`/);
});
