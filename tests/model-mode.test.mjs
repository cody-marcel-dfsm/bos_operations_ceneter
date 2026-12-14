// Owner direction, Cody, 2026-12-10: every model process runs in the "cheapest possible
// mode, optimized for speed", naming the model and its lowest effort explicitly and never
// inheriting a CLI default or a private configuration's model. Vitr's reviewer keeps the
// same fast models at effort medium (owner direction, Cody, 2026-12-14; vitr.toml [reviewer]).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { CLAUDE_EFFORT, CLAUDE_MODEL, CODEX_EFFORT, CODEX_MODEL, codexModelArgs } from "../scripts/model-mode.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = path => readFile(join(root, path), "utf8");

test("the model mode names the cheapest model and lowest effort for each engine", () => {
  assert.equal(CODEX_MODEL, "gpt-6-luna");
  assert.equal(CODEX_EFFORT, "none");
  assert.equal(CLAUDE_MODEL, "claude-haiku-5-5");
  assert.equal(CLAUDE_EFFORT, "low");
  assert.deepEqual(codexModelArgs(), ["--model", "gpt-6-luna", "-c", 'model_reasoning_effort="none"']);
});

test("both marketplace entrypoints select the repository model and never read the private configuration's", async () => {
  for (const path of ["scripts/run-marketplace-prompts.mjs", "scripts/run-bos-reviewed-cases.mjs"]) {
    const source = await read(path);
    assert.doesNotMatch(source, /config\.model/u, path);
    assert.match(source, /import \{CODEX_MODEL\} from '\.\/model-mode\.mjs';/u, path);
    assert.match(source, /CODEX_MODEL/u, path);
  }
});

test("every model process in the repository names its model and effort from the model mode", async () => {
  const sites = {
    "scripts/marketplace-reviewer-model.mjs": [/spawnImpl\('codex',\['app-server'/u,
      /'-c',`model="\$\{CODEX_MODEL\}"`,'-c',`model_reasoning_effort="\$\{CODEX_EFFORT\}"`\]/u,
      /'thread\/start',\{model:CODEX_MODEL,/u, /'turn\/start',\{threadId,model:CODEX_MODEL,effort:CODEX_EFFORT,/u],
    "scripts/marketplace-native-run.mjs": [/\['exec','--ephemeral','--ignore-user-config','--ignore-rules','--json',\.\.\.codexModelArgs\(\),/u],
    "scripts/verify-agent-driven-journey-live.mjs": [/"exec", "--ephemeral", "--json", "--sandbox", "read-only", "--cd", root,\n\s+\.\.\.codexModelArgs\(\),/u],
    "tools/native_auth_issuer.py": [/^MODEL = 'gpt-6-luna'$/mu, /^EFFORT = 'none'$/mu, /'--model', MODEL,/u,
      /f'model_reasoning_effort="\{EFFORT\}"'/u],
    "tools/native_auth_acceptance.py": [/'--model', issuer\.MODEL, '-c', f'model_reasoning_effort="\{issuer\.EFFORT\}"'/u],
  };
  for (const [path, patterns] of Object.entries(sites)) {
    const source = await read(path);
    for (const pattern of patterns) assert.match(source, pattern, `${path}: ${pattern}`);
    assert.doesNotMatch(source, /gpt-6\.1-sol|model_reasoning_effort="medium"|'--model',model\b/u, path);
  }
  // The Python and Node statements of the codex pair agree.
  assert.match(await read("tools/native_auth_issuer.py"), new RegExp(`MODEL = '${CODEX_MODEL}'\\nEFFORT = '${CODEX_EFFORT}'`, "u"));
});

test("maintainer instructions require explicit cheapest-mode selection and record the trade-off", async () => {
  const agents = await read("AGENTS.md");
  assert.match(agents, /### Model mode — owner direction, Cody, 2026-12-10; reviewer effort 2026-12-14/u);
  assert.match(agents, /"cheapest possible mode, optimized for\nspeed"/u);
  assert.match(agents, /codex `gpt-6-luna` at effort `none`, claude\n`claude-haiku-5-5` at effort `low`/u);
  assert.match(agents, /owner's accepted trade-off/u);
  const shipIt = await read(".agents/skills/ship-it/SKILL.md");
  assert.match(shipIt, /codex `gpt-6-luna` at effort `none`, claude\n`claude-haiku-5-5` at effort `low`/u);
  assert.match(shipIt, /Nothing inherits a CLI default\./u);
  // Owner direction, Cody, 2026-12-14: Vitr's reviewer keeps the fast models at effort medium.
  assert.match(agents, /Vitr's reviewer keeps those fast models and runs both at effort `medium`/u);
  assert.match(agents, /`efforts = \{ codex = "medium", claude = "medium" \}`/u);
  assert.match(agents, /decision `Vault\/decisions\/2026-12-14-reviewer-effort-medium\.md`/u);
  assert.doesNotMatch(agents, /Vitr's reviewer and every model process run in/u);
  assert.match(shipIt, /the same fast models at effort\n`medium` \(owner direction, Cody, 2026-12-14\)/u);
  for (const [path, text] of [["AGENTS.md", agents], [".agents/skills/ship-it/SKILL.md", shipIt]]) {
    assert.doesNotMatch(text, /without a model override|inherit the current task's\s+selected model/u, path);
    assert.doesNotMatch(text, /Use low reasoning\s+for simple work and medium for hard work/u, path);
  }
});
