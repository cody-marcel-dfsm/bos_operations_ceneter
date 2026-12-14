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
    "node-version: 22\n      - name: Check the range's sealed", '.vitr/venv/bin/python -I -m vitr -C "$PWD" check --base "$RANGE_BASE" --context build'].map(step => workflow.indexOf(step));
  for (const [index, position] of order.entries()) {
    assert.ok(position > 0, `workflow step ${index} is present`);
    if (index) assert.ok(position > order[index - 1], `workflow step ${index} follows step ${index - 1}`);
  }
  assert.doesNotMatch(workflow, /^\s+if:/m, "no step is conditional");
  // Vitr's candidate tests run in unprivileged user namespaces, which GitHub's Ubuntu 24.04
  // runners restrict through AppArmor: one run-scoped profile admits exactly Vitr's resolved
  // interpreter, and a confinement probe proves the run is unprivileged and read-only.
  const admit = workflow.indexOf("- name: Admit Vitr's interpreter to unprivileged user namespaces");
  const verify = workflow.indexOf("- name: Verify Vitr's confinement");
  assert.ok(workflow.indexOf("tools/vitr --version") < admit && admit < verify
    && verify < workflow.indexOf('-m vitr -C "$PWD" check --base "$RANGE_BASE" --context build'), "admission and probe precede the range check");
  const admission = workflow.slice(admit, verify), probe = workflow.slice(verify, workflow.indexOf("node-version: 20", verify));
  for (const fragment of [".vitr/venv/bin/python -I - <<'PYTHON'",
    "name = 'vitr-ci-' + '-'.join(parts)", "('GITHUB_RUN_ID', 'GITHUB_RUN_ATTEMPT', 'GITHUB_JOB')",
    "executable = Path(sys.executable).resolve(strict=True)",
    "assert not any(line.split(' ', 1)[0] == name for line in loaded.splitlines()), 'CI profile name already loaded'",
    "json.dumps(str(executable)) + ' flags=(unconfined) {\\n  userns,\\n}\\n'",
    "os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW", "['sudo', 'apparmor_parser', '-r', str(policy)]"])
    assert.ok(admission.includes(fragment), `admission: ${fragment}`);
  assert.doesNotMatch(workflow, /sysctl|apparmor_restrict_unprivileged_userns=0/u, "the kernel-wide restriction stays in force");
  // The range check's result is readable without a GitHub sign-in: annotations and step summary,
  // and the step still exits with the check's own status.
  // AppArmor attaches a profile to the executed file, so the range check runs through the admitted
  // interpreter itself (the .vitr/venv/bin/vitr script would carry no profile and its user namespace
  // could not write /proc/self/setgroups, release/0.0.261's ERROR).
  assert.doesNotMatch(workflow, /^\s+(?:run: )?tools\/vitr check/mu);
  assert.match(workflow, /status=0\n(?: {10}#[^\n]*\n)* {10}\.vitr\/venv\/bin\/python -I -m vitr -C "\$PWD" check --base "\$RANGE_BASE" --context build > "\$RUNNER_TEMP\/vitr-check\.json" \|\| status=\$\?\n {10}node scripts\/report-vitr-check\.mjs "\$RUNNER_TEMP\/vitr-check\.json" "\$status" \.vitr\/tests\n {10}exit "\$status"\n/u);
  for (const fragment of [".vitr/venv/bin/python -I - <<'PYTHON'", "assert os.geteuid() != 0",
    "assert profile.split(' ', 1)[0] == os.environ['VITR_CI_PROFILE']",
    "(writable / 'allowed').write_text('confined writable run')", "os.open(root / 'vitr.toml', os.O_WRONLY)",
    "assert error.errno in (errno.EROFS, errno.EACCES, errno.EPERM)", "raise AssertionError('The confined run could write the repository')",
    "assert gitio.confine(root, writable, probe) is True", "assert (writable / 'allowed').read_text() == 'confined writable run'"])
    assert.ok(probe.includes(fragment), `probe: ${fragment}`);
  assert.equal(packageJson.scripts["check:history"], "node scripts/check-publication-history.mjs");
  assert.match(workflow, /BOC_PUBLICATION_BASE="\$RANGE_BASE" BOC_PUBLICATION_SOURCE="\$\(git rev-parse HEAD\)" npm run check:history/);
  // The step checks the range delta only (owner direction, Cody, 2026-12-14).
  assert.match(workflow, /- name: Check the range delta's candidate content for credentials and customer content\n/);
  assert.doesNotMatch(workflow, /every blob/);
  const history = await readFile(new URL("../scripts/check-publication-history.mjs", import.meta.url), "utf8");
  assert.match(history, /\["diff-tree","-r","-z","--raw","--no-renames",base,source\]/);
  assert.doesNotMatch(history, /rev-list|"-m"|historical/);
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
