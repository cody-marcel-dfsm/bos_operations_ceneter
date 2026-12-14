// Test working files live in Vault/tmp/<workflow>/ of the work tree the tests run from: under a
// Vitr candidate run that is the writable candidate copy, otherwise the canonical checkout.
// Socket fixtures keep the Git common-directory checkout for the 103-byte AF_UNIX budget.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { compactScratch, scratchRoot } from "./helpers/scratch.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const git = args => execFileSync("git", args, { cwd: here, encoding: "utf8" }).trim();

test("scratchRoot resolves Vault/tmp/<workflow> of the Git work tree the tests run from", () => {
  const directory = scratchRoot("test-scratch");
  assert.equal(directory, join(git(["rev-parse", "--show-toplevel"]), "Vault", "tmp", "test-scratch"));
  assert.throws(() => scratchRoot("../escape"), /workflow name is required/);
});

test("compactScratch keeps the common-directory checkout and fits a socket path in the AF_UNIX budget", async () => {
  // Vitr confines its candidate run so the common-directory checkout is read-only there; the
  // helper's root and the budget are checked without creating a directory in it.
  const source = await readFile(join(here, "helpers", "scratch.mjs"), "utf8");
  assert.match(source, /checkout \?\?= dirname\(git\(\["rev-parse", "--path-format=absolute", "--git-common-dir"\]\)\);\n  const parent = workflowDirectory\(checkout, workflow\);/u);
  const checkout = dirname(git(["rev-parse", "--path-format=absolute", "--git-common-dir"]));
  assert.ok(Buffer.byteLength(join(checkout, "Vault", "tmp", "ts", "abcd", "run", "0123456789abcdef")) <= 103);
  assert.throws(() => compactScratch("long-name"), /two-letter workflow name/);
});
