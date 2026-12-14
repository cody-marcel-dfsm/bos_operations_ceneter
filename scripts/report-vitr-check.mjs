// Surfaces a `tools/vitr check` result where a reader without a GitHub sign-in can see it: each
// finding becomes a workflow `::error::` annotation (public on the run page) and the whole report
// goes to the step summary. It reads the check's JSON and the test records the check wrote for its
// commit, prints only chosen fields and keeps only the tail of a failing test's output. Every
// published text first passes the safe representation below: credential-shaped values redacted,
// machine paths reduced to placeholders, private Vault paths reduced to "Vault/<private>", and any
// text the repository's own customer-data scan flags withheld whole. It never changes the check's
// exit status; the workflow exits with it.
import { appendFileSync, existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { customerDataFindings } from "./check-customer-data.mjs";

const repository = resolve(fileURLToPath(new URL("../", import.meta.url)));

const TAIL = 1500;
const LIMIT = 4000;
const MAX_ANNOTATIONS = 9; // GitHub shows at most ten error annotations per step.
const credentialPatterns = [
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/gu,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/gu,
  /\b(?:sk|rk|pk)-[A-Za-z0-9_-]{16,}\b/gu,
  /\bAKIA[0-9A-Z]{16}\b/gu,
  /\bBearer\s+[A-Za-z0-9._~+/=-]+/giu,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/gu,
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu,
  /\b(?:password|passwd|secret|token|api[_-]?key|client[_-]?secret)\b\s*[=:]\s*["']?[^\s"',;]+/giu,
];

let blockedDigests;
function customerIdentifierDigests() {
  if (!blockedDigests) {
    const path = join(repository, "privacy", "customer-identifiers.sha256");
    blockedDigests = new Set(existsSync(path) ? readFileSync(path, "utf8").split(/\s+/u).filter(Boolean) : []);
  }
  return blockedDigests;
}

const literal = value => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

// The safe representation of one published text.
export function redact(text, { roots = {}, digests = customerIdentifierDigests() } = {}) {
  let value = String(text ?? "");
  for (const pattern of credentialPatterns) value = value.replace(pattern, "[redacted]");
  const places = [["<repository>", roots.repository ?? process.env.GITHUB_WORKSPACE ?? repository],
    ["<runner-temp>", roots.runnerTemp ?? process.env.RUNNER_TEMP], ["<tmp>", roots.tmp ?? tmpdir()],
    ["<home>", roots.home ?? homedir()]];
  for (const [label, place] of places) {
    if (typeof place === "string" && place.length > 1) value = value.replace(new RegExp(literal(place.replace(/\/$/u, "")), "gu"), label);
  }
  value = value.replace(/(?:\/(?:home|Users|root)\/[^\s/'"`:,)\]]+)/gu, "<home>");
  value = value.replace(/\bVault\/[^\s'"`:,)\]]+/gu, "Vault/<private>");
  if (customerDataFindings(value, "vitr-check-report.txt", digests).length) {
    return "[withheld: the repository's customer-data scan flagged this text]";
  }
  return value;
}

const tail = (text, options) => { const value = redact(text, options); return value.length > TAIL ? "…" + value.slice(-TAIL) : value; };

// The JSON object a `vitr check` run printed, from its first "{" (stderr lines may precede it).
export function parseCheck(text) {
  const start = String(text ?? "").indexOf("{");
  if (start < 0) return null;
  try { return JSON.parse(text.slice(start)); } catch { return null; }
}

// Failing tests the check recorded for its commit, from Vitr's test records.
export function failingTests(recordsDirectory, commit, options = {}) {
  if (!commit || !existsSync(recordsDirectory)) return [];
  const rows = [];
  for (const name of readdirSync(recordsDirectory).filter(name => name.endsWith(".json")).sort()) {
    let record;
    try { record = JSON.parse(readFileSync(join(recordsDirectory, name), "utf8")); } catch { continue; }
    if (record?.commit !== commit || !Array.isArray(record.tests)) continue;
    for (const test of record.tests) {
      if (test?.outcome === "passed") continue;
      rows.push({ spec: record.spec, id: test.id, target: test.target, outcome: test.outcome,
        exit: test.exit, problems: Array.isArray(test.problems) ? test.problems.map(problem => redact(problem, options)) : [], output: tail(test.output, options) });
    }
  }
  return rows;
}

// The findings of one check result, as [title, message] pairs.
export function findings(result, failures, exitStatus, options = {}) {
  if (!result) return [["Vitr check printed no result", `exit status ${exitStatus}`]];
  const rows = [];
  if (result.status && result.status !== "COMPLETE") {
    rows.push([`Vitr check ${result.status}`, [result.message, result.missing && `missing: ${JSON.stringify(result.missing)}`,
      result.diagnostics && `diagnostics: ${JSON.stringify(result.diagnostics)}`].filter(Boolean).join("\n")]);
  }
  for (const problem of result.problems ?? []) rows.push(["Vitr range problem", problem]);
  for (const spec of result.specs ?? []) {
    if (spec.problems?.length) rows.push([`Spec ${spec.path}`, spec.problems.join("\n")]);
    else if (spec.test && spec.test !== "APPROVED") rows.push([`Spec ${spec.path} tests ${spec.test}`, "see the failing tests below"]);
  }
  for (const test of failures) {
    rows.push([`Test ${test.id} ${test.target} ${test.outcome}`,
      [test.problems.length && `problems: ${test.problems.join("; ")}`, `exit ${test.exit}`, test.output].filter(Boolean).join("\n")]);
  }
  if (!rows.length && exitStatus !== 0) rows.push([`Vitr check exit ${exitStatus}`, `verdict ${result.verdict}`]);
  // Test outputs are already tails; a message keeps its beginning, where the cause is stated.
  return rows.map(([title, message]) => { const text = redact(message, options);
    return [redact(title, options), text.length > LIMIT ? text.slice(0, LIMIT) + "…" : text]; });
}

// GitHub workflow-command escaping for a property (title) and for the message.
const escapeData = value => value.replace(/%/gu, "%25").replace(/\r/gu, "%0D").replace(/\n/gu, "%0A");
const escapeProperty = value => escapeData(value).replace(/:/gu, "%3A").replace(/,/gu, "%2C");

export function report(result, failures, exitStatus, options = {}) {
  const rows = findings(result, failures, exitStatus, options);
  const annotations = rows.slice(0, MAX_ANNOTATIONS).map(([title, message]) => `::error title=${escapeProperty(title)}::${escapeData(message)}`);
  if (rows.length > MAX_ANNOTATIONS) annotations.push(`::error title=More Vitr findings::${rows.length - MAX_ANNOTATIONS} more in the step summary`);
  const summary = [`## Vitr range check: ${redact(result?.verdict ?? result?.status ?? "no result", options)} (exit ${Number(exitStatus)})`, "",
    ...(result?.specs ?? []).map(spec => `- \`${redact(spec.path, options)}\`: tests ${redact(spec.test ?? "not run", options)}${spec.problems?.length ? ", problems" : ""}`), "",
    ...rows.flatMap(([title, message]) => [`### ${title}`, "", "```", message.replace(/```/gu, "'''"), "```", ""])].join("\n");
  return { annotations, summary };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [resultPath, status, recordsDirectory = ".vitr/tests"] = process.argv.slice(2);
  const exitStatus = Number(status);
  const result = parseCheck(existsSync(resultPath) ? readFileSync(resultPath, "utf8") : "");
  const { annotations, summary } = report(result, failingTests(recordsDirectory, result?.commit), exitStatus);
  if (exitStatus !== 0) for (const line of annotations) console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + "\n");
  else console.log(summary);
}
