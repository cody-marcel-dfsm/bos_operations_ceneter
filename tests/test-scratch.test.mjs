// Test working files live in Vault/tmp/<workflow>/ of the work tree the tests run from: under a
// Vitr candidate run that is the writable candidate copy, otherwise the canonical checkout.
// Socket fixtures keep the Git common-directory checkout for the 103-byte AF_UNIX budget.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { dirname, join, relative } from "node:path";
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

test("compactScratch keeps the common-directory checkout and fits a socket path in the AF_UNIX budget", () => {
  const directory = compactScratch("ts");
  try {
    const checkout = dirname(git(["rev-parse", "--path-format=absolute", "--git-common-dir"]));
    assert.match(relative(checkout, directory), /^Vault\/tmp\/ts\/[a-z0-9x]{4}$/u);
    assert.ok(Buffer.byteLength(join(directory, "run", "0123456789abcdef")) <= 103);
    assert.throws(() => compactScratch("long-name"), /two-letter workflow name/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
