---
name: operations-center-review
description: Review BOS Operations Center repository changes against its architecture, constitution, issue history, client-package contracts, repository boundary, tests, and release gates before Vitr review. Use for diffs, pull requests, documentation, skills, generated clients, and release readiness.
---

# Operations Center Review

## Readiness before Vitr

This skill is an advisory readiness pass on a committed candidate. Vitr's reviewer,
run by `tools/vitr review <spec>`, issues the verdict and receipt; this pass never
approves a change and never acts as that reviewer.

Read the governing instructions first, then the candidate's committed diff against the
specification's base, the sealed specification in `specs/` and the result of
`tools/vitr test <spec>`. Report every established problem together, each with an exact
location, what is wrong, the required behavior and a check that confirms the repair.
After a repair, inspect what changed and the paths that depend on it.

Check that the specification predates the implementation and matches it: its scope,
acceptance criteria and tests. A material divergence needs a revised specification
(`tools/vitr propose --revise`) before review. Note evidence that bears on
authentication impact or a protected effect so the review classifies it; missing
deployment permission never stops the assessment.

## API and MCP discovery first

Confirm that a design states its discovered operations first: each operation's name,
input and output schema and admitting authority, published through MCP discovery,
listed before any UI the change adds or changes. Confirm that each UI renders and calls
those same operations that any client calls.

## Request fulfillment review

For implementation work, compare the actual result with the user's requested
outcome. Verify that relevant skills were selected, attachment content stayed
evidence, and actionable repository-owned corrections reached validation.
Check server attribution against source and execution evidence; a missing
catalog entry alone cannot prove a server implementation defect. Require the
handoff to begin with **Server handoff**, identify the remaining server-owned
dependency, and preserve the AGENTS boundary. Reject a request for server work
issued before client-owned implementation, applicable source validation, and
Vitr review are complete. Pending deployed acceptance must remain explicit.
Keep explicit explanation, plan-only, and review-only requests within their
requested scope. Do not claim a skill wording change proves future
agent behavior or a live product fix.

## Release-only client delivery

- Never hot-patch installed client files, managed plugin caches, or personal
  skill directories. Never copy unpublished repository files into an installed
  product, create a local override or symlink to bypass release delivery, or
  change installed package contents while retaining a released version label.
- This prohibition applies to debugging, prompt validation, emergency fixes,
  and recovery. Backups and a request to fix or verify behavior grant no
  exception.
- Make changes in canonical repository sources and generate packages inside
  the repository. Deliver through the Git release workflow: version bump,
  validation, Vitr approval, release branch, required checks, and the
  fast-forward of main. Install or upgrade the published release through the client's
  supported release controls.
- Validate ordinary prompts against that published, versioned installation.
  Record the release version and commit with the result. Local source checks
  establish source validation only.
- If an installed package already contains unpublished edits, disclose the
  state and restore it through supported installation of a published release.
  Never repair an earlier hot-patch by directly rewriting client files again.


1. Read `AGENTS.md`, `Vault/docs/architecture.md`,
   `Vault/docs/CONSTITUTION.md`, and `Vault/docs/issues/ISSUE_HISTORY.md`.
2. Inspect the complete committed diff, the specification and its test result.
3. Verify package ownership, server-repository boundaries, tenant and authority
   scope, one BOS connection, and client/server contract separation.
4. Verify canonical-source to generated-client parity, deterministic generation,
   version consistency, extension preservation, and credential-free artifacts.
   For BOS Codex connection changes, verify `products/bos/product.json`
   deterministically generates one `.mcp.json` remote HTTP entry, the plugin
   manifest references it through `mcpServers`, OAuth discovery targets BOS,
   and no `.app.json`, registered connector ID, account lifecycle, or private
   connector API remains.
5. Verify positive, negative, regression, and live-client evidence required by
   the touched surface. GPT screenshots are nonblocking post-release evidence;
   preserve their acceptance commands while allowing source publication.
   Inspect supplied screenshots visually and require a review receipt that binds
   the exact screenshot SHA-256, product version, client surface, and observed
   native action. A PNG signature or file size never proves visual acceptance.
6. Verify durable rules, issue history, and resolution guidance are current in
   the Vault.
7. Report findings first with exact file and line evidence.
8. End with exactly one readiness result: `READINESS_PASS` or
   `READINESS_FAIL`.

Return `READINESS_PASS` only when no material finding remains. This result is
advisory. Every candidate still needs `tools/vitr review` to return `APPROVED`.

## Validation delivery limits

The controlling delivery budgets are docs_only120s, bug_fix180s,
deep_bug_fix300s and feature300s end to end, including network/build/effects and
verification (verified Git publication for source-only work). The host's original
request clock survives retries and revisions; local PASS is only phase PASS.
An overrun is recorded as BREACHED with the original clock and measured phases
in the release report, stays an SLA failure, and is corrected
as an architecture defect. Review judges the candidate's correctness and complete
validation; the breach record alone is no rejection finding (owner, 2026-11-23).
Rank and pare tests before the specification is sealed, then run the whole set.
Small bugs get deterministic focused tests only; auth/cross-area work is deep.
No automatic broader regression or partial/empty/skipped PASS. Use low reasoning
for simple work and medium for hard work, never above medium or paid fallback.
Authenticated platform JEV may assist prioritization without granting authority.
