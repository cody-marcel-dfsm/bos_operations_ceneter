// The one statement of the model mode for every model process this repository starts.
// Owner direction, Cody, 2026-12-10: run in the "cheapest possible mode, optimized for
// speed", naming the model and its lowest effort explicitly and never inheriting a CLI
// default or a private configuration's model. Vitr's reviewer takes the same pairs from
// vitr.toml [reviewer] models and efforts.
export const CODEX_MODEL = "gpt-6-luna";
export const CODEX_EFFORT = "none";
export const CLAUDE_MODEL = "claude-haiku-5-5";
export const CLAUDE_EFFORT = "low";

// `codex exec` arguments that select the model and its reasoning effort.
export function codexModelArgs() {
  return ["--model", CODEX_MODEL, "-c", `model_reasoning_effort="${CODEX_EFFORT}"`];
}
