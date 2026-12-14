// The publication workflow's Vitr range-check report: chosen fields only, credential-shaped text
// redacted, failing-test output tails, GitHub-escaped annotations and an unchanged exit status.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { sha256 } from "../scripts/check-customer-data.mjs";
import { failingTests, findings, parseCheck, redact, report } from "../scripts/report-vitr-check.mjs";
import { scratchRoot } from "./helpers/scratch.mjs";

const COMMIT = "c".repeat(40);

test("an ERROR result surfaces its status, message and diagnostics", () => {
  const result = parseCheck("tools/vitr: vitr installed\n" + JSON.stringify({ step: "check", status: "ERROR", verdict: null,
    message: "The tests of specs/a.json did not complete: OSError: unshare: Operation not permitted", diagnostics: { slot: 1 } }));
  const rows = findings(result, [], 3);
  assert.equal(rows[0][0], "Vitr check ERROR");
  assert.match(rows[0][1], /unshare: Operation not permitted/u);
  assert.match(rows[0][1], /diagnostics: \{"slot":1\}/u);
  const { annotations } = report(result, [], 3);
  assert.match(annotations[0], /^::error title=Vitr check ERROR::The tests of specs\/a\.json did not complete: OSError: unshare/u);
  assert.doesNotMatch(annotations[0], /\n/u);
});

test("spec problems and failing tests become annotations with escaped titles and output tails", () => {
  const directory = mkdtempSync(join(scratchRoot("report-vitr-check"), "records-"));
  try {
    const output = "x".repeat(3000) + "\nnot ok 1 - boundary\n# 100% failed, token ghp_" + "a".repeat(30) + " for ops@example.com";
    writeFileSync(join(directory, "s-1.json"), JSON.stringify({ commit: COMMIT, spec: "seal", tests: [
      { id: "T1", target: "tests/a.test.mjs", outcome: "passed", output: "ok" },
      { id: "T2", target: "tests/b.test.mjs", outcome: "failed", exit: 1, problems: ["1 failed"], output }] }));
    writeFileSync(join(directory, "s-2.json"), JSON.stringify({ commit: "d".repeat(40), spec: "other", tests: [
      { id: "T9", target: "tests/other.test.mjs", outcome: "failed", output: "unrelated" }] }));
    const failures = failingTests(directory, COMMIT);
    assert.deepEqual(failures.map(row => row.target), ["tests/b.test.mjs"]);
    assert.ok(failures[0].output.length <= 1501 && failures[0].output.startsWith("…"));
    assert.doesNotMatch(failures[0].output, /ghp_a|ops@example\.com/u);
    assert.match(failures[0].output, /not ok 1 - boundary/u);
    const result = { status: "COMPLETE", verdict: "REJECTED", commit: COMMIT, problems: [],
      specs: [{ path: "specs/a.json", test: "REJECTED", problems: [] }, { path: "specs/b.json", test: null, problems: ["unknown replaces seal x"] }] };
    const { annotations, summary } = report(result, failures, 1);
    assert.equal(annotations.length, 3);
    assert.match(annotations[1], /^::error title=Spec specs\/b\.json::unknown replaces seal x$/u);
    assert.match(annotations[2], /^::error title=Test T2 tests\/b\.test\.mjs failed::problems: 1 failed%0Aexit 1%0A…x+%0Anot ok 1 - boundary%0A/u);
    assert.match(annotations[2], /100%25 failed/u);
    assert.match(summary, /## Vitr range check: REJECTED \(exit 1\)/u);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("annotation titles escape workflow-command separators and the count stays bounded", () => {
  const result = { status: "COMPLETE", verdict: "REJECTED", problems: Array.from({ length: 12 }, (_, i) => `problem ${i}`), specs: [] };
  const { annotations } = report(result, [], 1);
  assert.equal(annotations.length, 10);
  assert.match(annotations.at(-1), /^::error title=More Vitr findings::3 more in the step summary$/u);
  assert.equal(redact("Authorization: Bearer abc.def-123"), "Authorization: [redacted]");
  assert.match(report({ specs: [{ path: "specs/a,b:c.json", problems: ["p"] }] }, [], 1).annotations[0], /title=Spec specs\/a%2Cb%3Ac\.json::p/u);
});

test("the command prints annotations only on failure and keeps the check's exit status to the workflow", () => {
  const directory = mkdtempSync(join(scratchRoot("report-vitr-check"), "cli-"));
  try {
    const resultPath = join(directory, "check.json"), summaryPath = join(directory, "summary.md");
    mkdirSync(join(directory, "tests"));
    writeFileSync(resultPath, JSON.stringify({ status: "ERROR", verdict: null, message: "confinement failed" }));
    const failed = spawnSync(process.execPath, ["scripts/report-vitr-check.mjs", resultPath, "3", join(directory, "tests")],
      { encoding: "utf8", env: { ...process.env, GITHUB_STEP_SUMMARY: summaryPath } });
    assert.equal(failed.status, 0);
    assert.match(failed.stdout, /^::error title=Vitr check ERROR::confinement failed$/mu);
    assert.match(readFileSync(summaryPath, "utf8"), /## Vitr range check: ERROR \(exit 3\)/u);
    writeFileSync(resultPath, JSON.stringify({ status: "COMPLETE", verdict: "APPROVED", specs: [] }));
    const passed = execFileSync(process.execPath, ["scripts/report-vitr-check.mjs", resultPath, "0", join(directory, "tests")],
      { encoding: "utf8", env: { ...process.env, GITHUB_STEP_SUMMARY: summaryPath } });
    assert.equal(passed, "");
    const missing = spawnSync(process.execPath, ["scripts/report-vitr-check.mjs", join(directory, "absent.json"), "3"], { encoding: "utf8", env: { ...process.env, GITHUB_STEP_SUMMARY: summaryPath } });
    assert.match(missing.stdout, /::error title=Vitr check printed no result::exit status 3/u);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("no private path, customer identifier or private value reaches an annotation or the summary", () => {
  const directory = mkdtempSync(join(scratchRoot("report-vitr-check"), "private-"));
  try {
    // Synthetic values: private maintainer paths, a customer identifier blocked by digest and
    // non-email private assignments. Phone fixtures stay in the fictional range (Constitution 24),
    // which the scan admits, so the digest case exercises the scan's withholding.
    const digests = new Set([sha256("harbor lantern dental")]);
    const roots = { repository: "/srv/checkout/boc", runnerTemp: "/srv/runner-temp", tmp: "/var/tmp-x", home: "/srv/home-x" };
    const options = { roots, digests };
    writeFileSync(join(directory, "r.json"), JSON.stringify({ commit: COMMIT, spec: "seal", tests: [
      { id: "T1", target: "tests/a.test.mjs", outcome: "failed", exit: 1, problems: ["reads /home/maintainer/Projects/notes.md"],
        output: "not ok 1 - reads Vault/docs/customers/plan.md with api_key=s3cr3tValue and /srv/checkout/boc/tests/a.test.mjs" },
      { id: "T2", target: "tests/b.test.mjs", outcome: "failed", exit: 1, output: "Harbor Lantern Dental onboarding failed" } ] }));
    const result = { status: "ERROR", verdict: null, commit: COMMIT, message: "confinement under /srv/runner-temp/x failed for password: hunter2",
      diagnostics: { file: ["", "Users", "maintainer", "Vault", "secret.md"].join("/") }, problems: ["range reads Vault/docs/architecture.md"],
      specs: [{ path: "specs/a.json", problems: ["base in /root/private"] }] };
    const { annotations, summary } = report(result, failingTests(directory, COMMIT, options), 3, options);
    const published = annotations.join("\n") + "\n" + summary;
    for (const secret of ["/home/maintainer", "/Users/maintainer", "/root/private", "/srv/checkout", "/srv/runner-temp",
      "Vault/docs", "Vault/secret", "s3cr3tValue", "hunter2", "Harbor Lantern"]) assert.ok(!published.includes(secret), secret);
    assert.match(published, /Vitr check ERROR/u);
    assert.match(published, /<runner-temp>\/x failed/u);
    assert.match(published, /not ok 1 - reads Vault\/<private>/u);
    assert.match(published, /<repository>\/tests\/a\.test\.mjs/u);
    assert.match(published, /withheld: the repository's customer-data scan flagged this text/u);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
