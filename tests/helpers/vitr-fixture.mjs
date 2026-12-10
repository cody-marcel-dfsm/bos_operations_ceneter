// This checkout's installed Vitr, for tests that run Vitr's own Python code in-process.
// tools/vitr installs Vitr at the pin first. Tests never create a Git repository for Vitr to
// read (owner direction, Cody, 2026-12-10: "we don't have throw away repositories. you should
// have exactly 1 code line on this machine.").
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const line = fileURLToPath(new URL("../../", import.meta.url)).replace(/\/$/, "");
export const vitrPython = join(line, ".vitr/venv/bin/python");

let installed = false;
export function ensureVitr() {
  if (!installed) execFileSync(join(line, "tools/vitr"), ["--version"], { stdio: "pipe" });
  installed = true;
}
