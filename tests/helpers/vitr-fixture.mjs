// Synthetic Git repositories that run this checkout's installed Vitr with its
// vitr.toml and node-complete runner. tools/vitr installs Vitr at the pin first.
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const line = fileURLToPath(new URL("../../", import.meta.url)).replace(/\/$/, "");
export const vitrPython = join(line, ".vitr/venv/bin/python");
const vitrBinary = join(line, ".vitr/venv/bin/vitr");

let installed = false;
export function ensureVitr() {
  if (!installed) execFileSync(join(line, "tools/vitr"), ["--version"], { stdio: "pipe" });
  installed = true;
}

const SEAL = `
import json, sys
from vitr import spec
fields = json.loads(sys.stdin.read())
print(json.dumps(spec.sealed(fields), indent=2))
`;

export async function syntheticRepository(t, prefix = "boc-vitr-") {
  ensureVitr();
  const repo = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(repo, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: "pipe" }).trim();
  git("init", "--quiet", "--initial-branch=main");
  git("config", "user.name", "Synthetic");
  git("config", "user.email", "synthetic@example.invalid");
  git("config", "commit.gpgsign", "false");
  await mkdir(join(repo, "tools"));
  await mkdir(join(repo, "tests"));
  await mkdir(join(repo, "specs"));
  await writeFile(join(repo, "vitr.toml"), await readFile(join(line, "vitr.toml")));
  await writeFile(join(repo, "tools/vitr"), `#!/bin/sh\nexec "${vitrBinary}" -C "$(dirname "$0")/.." "$@"\n`);
  await chmod(join(repo, "tools/vitr"), 0o755);
  await writeFile(join(repo, ".gitignore"), ".vitr/\n");
  await writeFile(join(repo, "README.md"), "synthetic\n");
  await writeFile(join(repo, "source.mjs"), "export default false;\n");
  const write = async (path, body) => {
    await mkdir(dirname(join(repo, path)), { recursive: true });
    await writeFile(join(repo, path), body);
  };
  const commit = (message = "change") => { git("add", "-A"); git("commit", "--quiet", "-m", message); return git("rev-parse", "HEAD"); };
  const base = commit("base");
  const seal = async (path, fields) => {
    const document = { kind: "vitr-spec/1", title: "Synthetic change", change_class: "bug_fix", base,
      scope: ["source.mjs", "tests/"], acceptance: [{ id: "A1", criterion: "Synthetic criterion" }],
      tests: [{ id: "T1", layer: "unit", target: "tests/fixed.test.mjs", covers: ["A1"], purpose: "Synthetic proof" }],
      data_types: [], findings: [], classifications: { api_version: "none", protected_effects: [], authentication: "none" },
      references: [], verdict: "APPROVED", stamp: { vitr: "synthetic", engine: "synthetic", model: "synthetic", time: "2026-11-28T00:00:00Z" },
      ...fields };
    const sealed = execFileSync(vitrPython, ["-I", "-c", SEAL], { input: JSON.stringify(document), encoding: "utf8" });
    await write(path, sealed);
    return JSON.parse(sealed);
  };
  const vitr = (...args) => {
    try {
      return { code: 0, output: execFileSync(join(repo, "tools/vitr"), args, { cwd: repo, encoding: "utf8", stdio: "pipe" }) };
    } catch (error) {
      return { code: error.status, output: `${error.stdout}${error.stderr}` };
    }
  };
  return { repo, git, write, commit, seal, vitr, base };
}

export const PASSING = "import test from 'node:test';import assert from 'node:assert/strict';import value from '../source.mjs';test('fixed',()=>assert.equal(value,true));\n";
