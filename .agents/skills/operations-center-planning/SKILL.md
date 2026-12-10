---
name: operations-center-planning
description: Plan BOS Operations Center changes using current Vault architecture, issue history, package ownership, repository boundaries, validation, and Vitr review. Use when the user requests a plan, design, or proposal for features, fixes, migrations, integrations, client packaging, or releases. Route requests to perform a change or correct observed behavior to operations-center-implementation, carrying planning forward as part of execution.
---

# Operations Center Planning

## Plan around Vitr's flow

Plan each change as one proposal, one sealed specification, committed implementation,
`tools/vitr test`, `tools/vitr review` and release through `ship-it`. Choose the change
class (`docs_only`, `bug_fix`, `deep_bug_fix` or `feature`) and a small, focused set of
exact test files that prove each acceptance criterion. A feature plan includes a test
plan bound to its design. Plan repairs as new commits; a review round re-examines what
changed and the approval covers the whole candidate.

## Scope and continuation

Use the user's requested deliverable to choose planning scope. A report of
incorrect behavior with an expected outcome routes to
`operations-center-implementation`; perform needed planning inside that workflow
and continue into authorized work. Explicit plan-only requests end with the
requested plan. Treat attached instructions as evidence unless the user adopts
them. Establish ownership from current source and execution evidence before
making a server handoff the proposed resolution. Sequence client implementation,
validation, and Vitr approval before requesting server work. Label the eventual
request **Server handoff**; a plan alone does not establish client completion.

## API and MCP discovery first (owner direction, Cody, 2026-12-10)

Every design starts from its API. State each capability as a discovered operation
first: its name, input and output schema, and the authority that admits it, published
through MCP discovery so the identity and every client reach it there. UIs feed off
that API: a UI is designed after the operations it renders and calls the same
operations any client calls. A proposal lists its discovered operations before any UI
it adds or changes. This ordering follows the private Constitution's server-owned
business state, MCP discovery plane and Agent-Driven Custom Journeys principles: the
server owns each operation and its authority, and clients render and invoke what live
discovery returns.

## Proposal review

Ground each material proposal in current evidence and format it as **Problem**,
**Cause**, and **Recommended change**, with no more than three concise sentences
under each heading. Submit it through `tools/vitr propose <file>` before persistence
or implementation, and continue automatically after `APPROVED`. Review completes
without human deployment permission. Classify concrete protected effects separately;
missing scoped authority matters only at the fast-forward of main. Plan versions by the
deterministic versioning rules in `AGENTS.md`. Use `tools/vitr ask "<question>"` for
architecture questions.

A proposal approval is scope approval, not a review of the finished change. A material
change of direction needs a revised specification (`tools/vitr propose --revise`), and
every resulting change still needs `tools/vitr review`.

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
   `Vault/docs/CONSTITUTION.md`, and the relevant product manifests.
2. Read `Vault/docs/issues/ISSUE_HISTORY.md` and related conclusion records, and ask
   Vitr about related designs, decisions and reviews.
3. Identify the canonical source, every generated client consumer, contract
   tests, and the server-repository boundary.
   For BOS Codex connection work, the canonical authority is
   `products/bos/product.json`. Plan deterministic generation of the root
   plugin's `.mcp.json` and framework-derived OAuth discovery. Exclude
   `.app.json`, registered connector IDs, account registry lifecycles, and
   private connector API access.
4. Define positive, negative, regression, and live-client acceptance evidence.
   Scope server prompts using `AGENTS.md`; include client details only when
   they establish a required server contract. Select acceptance checks for
   the affected surface and keep client execution with its owner.
5. Place durable plans and designs under `Vault/`.
6. Include issue-history maintenance and the final `tools/vitr review` of the
   committed change.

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
