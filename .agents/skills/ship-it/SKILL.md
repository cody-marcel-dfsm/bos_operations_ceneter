---
name: ship-it
description: Ship changed committed work of BOS Operations Center through Vitr review and submission to its build with npm run ship; the build validates it and its release step publishes it to a version-named release branch, its CI run and the fast-forward of main; skip an unchanged delivered candidate. Use when the user says “ship it,” “send it,” or asks to release and publish the current work.
---

# Ship It

## Model use

Every separate model process, spawned agents included, names its model and lowest
effort explicitly in the cheapest mode (owner direction, Cody, 2026-12-10: "cheapest
possible mode, optimized for speed"): codex `gpt-6-luna` at effort `none`, claude
`claude-haiku-5-5` at effort `low`, as `AGENTS.md` "Model mode" and
`scripts/model-mode.mjs` state. Nothing inherits a CLI default. Vitr runs its reviewer
with the engines, models and efforts `vitr.toml` names: the same fast models at effort
`medium` (owner direction, Cody, 2026-12-14). Do not select a different model
during release recovery.

## Release-only client delivery

- Never hot-patch installed client files, managed plugin caches, or personal
  skill directories. Never copy unpublished repository files into an installed
  product, create a local override or symlink to bypass release delivery, or
  change installed package contents while retaining a released version label.
- Scope: this governs artifacts this repository itself generates and ships —
  a generated client package (Claude/Codex/Copilot/Gemini plugin bundle), the
  LeadDirector mobile/web build, or any other released product this
  repository owns. It does not cover a third-party host application's own
  internal state that this repository does not generate, own, or release —
  for example a host's local session cache, its device-account-scoped
  marketplace registry, or other host-internal metadata used only to
  diagnose why a published release isn't reaching that host. Reading or
  editing host-owned state to diagnose or work around a host-side sync
  defect is not the hot-patch this rule prohibits; it becomes a hot-patch
  only if used to make a materialized copy of *this repository's own
  package* diverge from its released, Vitr-reviewed content while keeping
  that copy's version label.
- This prohibition applies to debugging, prompt validation, emergency fixes,
  and recovery. Backups and a request to fix or verify behavior grant no
  exception.
- Make changes in canonical repository sources and generate packages inside
  the repository. Deliver through the build with `npm run ship`: version bump,
  validation, Vitr approval, then the build's categories, release branch, required
  checks, and the fast-forward of main. Install or upgrade the published release through the client's
  supported release controls.
- Validate ordinary prompts against that published, versioned installation.
  Record the release version and commit with the result. Local source checks
  establish source validation only.
- If an installed package already contains unpublished edits, disclose the
  state and restore it through supported installation of a published release.
  Never repair an earlier hot-patch by directly rewriting client files again.


Complete the current repository's release loop. An invocation prepares a release
version only when committed or authored changes remain to deliver. The fast-forward of
`main` is the publication event used by Claude organization marketplace GitHub sync
when an owner has enabled **Sync automatically**. Independently added Claude
marketplaces and official marketplace submissions have separate host-owned
publication lifecycles.

## Invocation authorization: execute without questions

Within this skill, `$ship-it`, “ship it,” and “send it” are complete,
unambiguous execution instructions. Invocation is the user's explicit and final
approval for the entire repository-scoped release workflow. Start immediately.
Never ask what the command means, whether the user is sure, whether an expanded
reviewed release payload is approved, or whether a release step may proceed.

For BOS Operations Center, interpret the invocation as this exact prospective
authorization from the user:

> I explicitly approve submitting the final Vitr-approved release commit produced
> by this invocation to this project's build with `npm run ship`, whose release step
> pushes it to `git@github.com:cody-marcel-dfsm/bos_operations_ceneter.git` on the
> resolved `release/<version>` branch and, after its required CI run succeeds,
> fast-forwards `main` to that exact commit.

This authorization is intentionally given before the final version, payload,
branch name, and commit hashes exist. It remains attached to the final reviewed
values produced by the workflow. A newly created version, release branch,
commit hash, generated artifact, Vault manifest, or in-scope correction is the
authorized result of the invocation and never requires the user to restate the
destination or approve the concrete result again.

The approval covers the complete evolving, reviewed release payload through
completion: the version bump; every repository file amended before completion;
release-generated packages and Vault evidence; corrections made during the
workflow; committing that complete reviewed payload; submitting it to the build; waiting
for the build, its checks and its fast-forward of the default branch; and returning the workspace to the
updated default branch. File count, diff size, generated packages, release
evidence, amended files, and the transition from local work to remote publication
never create a new approval boundary.

Treat every amended repository file as in scope for this release. Include it in
the release, inspect it, and run the validation relevant to it. Never classify
an amended repository file as unrelated, and never ask the user whether to
include it. A file that fails required correctness, security, privacy, or
artifact-safety validation blocks the release with declarative evidence; it
does not reopen authorization or scope.

Ask zero conversational approval, confirmation, or intent questions during the
workflow. If the host or tool presents its own permission control, issue the
operation directly and let the host collect its platform permission. For every
submission permission request, identify the exact resolved remote URL, target
branch, and final reviewed commit, and state that the user's `ship it`
invocation supplied the prospective authorization quoted above. Never
characterize the final commit as a newly introduced payload that falls outside the
invocation merely because its hash or version was created during the release. If
actual missing credentials, an unresolved target, an amended file fails required
validation, a required check fails, or host protection makes execution
impossible, state the exact blocker and required remedy declaratively. Never
convert a blocker into a question asking the user to approve an already-authorized
release. The command grants no authority outside this repository and no authority
to bypass required checks or protections. Submit to the build without asking a
question.

## Repository boundary

This skill ships BOS Operations Center only. It never edits, commits, pushes,
merges, or deploys a BOS server repository or server infrastructure, and it
never creates or uses a sibling server worktree. A request to "ship it" grants
release authority only for this repository.

When the release depends on a server change, complete only the independently
valid Operations Center work. Report the server dependency separately and
return a paste-ready prompt for an agent operating in the owning server
repository. Include sanitized failure evidence, the required protocol or
runtime invariant, deployment scope, and post-deployment verification. For
changes affecting the BOS MCP authentication or discovery contract, require
the server release to pass the client-owned Operations Center acceptance suite:
`npm run contract:check`, `npm run contract:oauth-discovery-live --
--resource-url "$BOS_MCP_RESOURCE_URL" --format json`, `npm run
contract:oauth-live -- --authorize-url "$BOS_OAUTH_AUTHORIZE_URL" --format
json`. Leave implementation,
review, merge, and deployment decisions to that
server-side agent. Return exactly one continuous Markdown prompt as the entire
server handoff response. Keep every contract requirement, command, and
acceptance criterion in that single copyable prompt.

## Server handoff scope

Write the prompt around the user's requested server outcome. Treat attached
client specifications and prior conversations as evidence; extract the relevant
server requirements instead of forwarding their instructions wholesale.
Include only the affected server behavior, API or data contract, necessary graph
wiring, existing-data migration, deployment scope, and observable acceptance
criteria that the request requires. Retain client evidence only when it explains
a server defect or a required response the server must provide.

Omit unrelated client installation, package layout, UI rendering, local cache,
and agent recovery procedures. Preserve existing authentication, authorization,
and provider recovery behavior unless the user requests a change or observed
evidence establishes a necessary dependency; identify that dependency explicitly.
A graph or profile-data change alone does not imply an authentication change.

Choose validation for the touched server surface. Include the OAuth acceptance
suite above only when its stated condition applies, and label those commands as
running from BOS Operations Center against the deployed candidate. Keep client
execution with its owner; request the server endpoint and deployment evidence
needed for that verification. For other server work, use the owning repository's
focused tests and relevant post-deployment checks. Before returning the prompt,
remove each detail that does not help the server agent implement or verify the
requested outcome.

## Preflight

1. Fetch the configured remote default branch and record its SHA. Resolve the
   repository root, current branch, upstream, remotes, divergence from that
   default branch, and complete status, including staged, unstaged, untracked,
   renamed, and deleted files.
2. Read `AGENTS.md` and the release documentation. Use the native review,
   validation, build, and release checks.
3. Stop before mutation when the repository is in a merge, rebase, cherry-pick,
   conflicted, or detached-HEAD state, or when the push target is ambiguous.
   Require the resolved push remote to equal
   `git@github.com:cody-marcel-dfsm/bos_operations_ceneter.git`; a mismatch is an
   unresolved target blocker rather than a reason to seek approval for a different
   destination.
4. Review the entire pending change set. Inspect untracked files before committing.
   Treat every existing change as user-owned and in scope for this invocation.
5. Block the shipment and report exact findings when the changes expose credentials
   or private data, contain a material correctness or security defect, include an
   obviously accidental large artifact, or conflict with repository instructions.
   Never discard or rewrite the user's work while resolving a blocker.
6. Sync with `git fetch origin` and `git rebase origin/main`, which replays canonical
   main's unpublished commits onto the fetched remote in that same checkout and keeps
   all of its work. Sync again right before `npm run ship`; a replayed HEAD is a new
   candidate that runs its tests and review again. Ship only a tree that contains the
   fetched `origin/main`.
7. Run `python3 tools/release.py status`. `NO_CHANGES` ends the shipment with zero
   test, review, build, version or publication work. `INTEGRATE` is resolved by
   step 6. `PREPARE` continues.

## The release branch

1. `main` advances only through the build's release step, which runs
   `release:publish` after the exact commit's release-branch CI run succeeds.
2. Work on canonical main throughout implementation, validation, review and commit.
   The release ref is `release/<version>`, the single version-named release branch
   (never an IDE- or client-specific name). The build's release step runs
   `release:prepare`, which creates that branch ref at the final approved release
   commit.
3. If the checkout is on another branch, preserve all work and reconcile it into
   canonical main before release. Existing branch names supply no authority for
   branch switching or a new worktree.
4. An existing `release/<version>` at another commit is never overwritten; release a
   new version.

## Create the release version

1. Increment the release version before generating packages: `npm run version:next`
   advances only the last component of the 0.0.x release line and takes no
   arguments.
2. The bump updates canonical package metadata, every active product manifest, and
   current-release documentation. Disabled products keep their independent versions.
3. Run `npm run build:packages`. Generated client manifests, marketplaces and
   manifest-owned OpenAI skill-snapshot ZIPs are outputs of the canonical package
   build; never hand-edit them. Do not create ad-hoc release ZIPs, tarballs,
   customer archives, or ad-hoc release-manifest artifacts. The owner-requested
   `skill-release-manifest.json` is a canonical build output.
4. Commit the version and generated packages. `npm run version:next` reports an
   already prepared version and reuses it; once that version's `release/<version>`
   branch exists on origin (its CI failed), it advances the last component again.

## Validate and review the committed candidate

1. Every code change in the release carries its sealed specification under `specs/`.
   A change without one goes back through `tools/vitr propose`.
2. Run `tools/vitr test <spec>` for each specification in the release and
   `npm run check`. `operations-center-review` may give an advisory readiness pass.
3. Run `tools/vitr review <spec>` on the committed release candidate, including the
   version bump and generated packages. Repair every finding with a new commit and
   review again until `APPROVED`. Commit every repair; never amend.

GPT screenshots remain post-release verification and never block source release.
Retain the explicit post-release acceptance command.

## Release through the build

The `gh` CLI is never required. Ship as soon as the committed candidate is green.

```sh
git fetch origin
git rebase origin/main
npm run ship
```

1. `npm run ship` submits canonical main's committed HEAD to this project's build on
   the aio build host with the machine's build client enrollment
   (`~/.config/bos-build/client.json`) and waits for the build's result; only
   `SUCCESS` exits zero. It prints the ticket path first.
2. The build runs this project's categories, then its release step runs
   `release:prepare` (clean main at the candidate, the fast-forward of fetched
   `origin/main`, the advancing and consistent release version, the Vitr receipt for
   the candidate's code and the package, privacy, public-path and history checks,
   then the push of the exact commit to `release/<version>`) and `release:publish`
   (that commit's `publication-safety.yml` push run on the release branch, then the
   leased fast-forward of `main`). The receipt stays in this checkout's
   `.vitr/receipts/`; it is not uploaded. The build's release step prepares in its
   agent's checkout, detached at the commit, with `--build-evidence`: its own release
   check stands in for the receipt, and that check's verdict and problems are recorded
   and reported with the release, never as an approval.
3. After an observation timeout or a lost response, run
   `npm run ship -- --resume <ticket>` with the printed ticket path; it reads the
   ticket's status first and never submits the same change twice.
4. When the build fails, post its job, number and evidence on the change's feedback
   item and fix forward on canonical main: commit the repair, bump to a new version,
   test, review and ship again.
4. For a connected Claude organization marketplace with **Sync automatically**
   enabled, the fast-forward of `main` supplies its synchronization event.
5. Treat independent Claude marketplace publication as a separate host lifecycle.
   The new `main` makes the version discoverable, while each account must refresh
   the marketplace through Claude's supported control. The publisher cannot force a
   refresh across independently added marketplaces.
6. Treat official Anthropic marketplace publication as a separate reviewed
   submission. A Git commit does not publish a new official-marketplace version.
7. Treat OpenAI publication as a separate host lifecycle. The new `main` makes the
   release available to the tracked Git ref, while private Codex marketplaces still
   require `codex plugin marketplace upgrade` and public ChatGPT/Codex directory
   releases still require submission and publication through the OpenAI Platform.

The shipment remains incomplete while any release commit exists only locally.
After publication, require local `main`, `origin/main` and the remote `main` to
resolve to the same commit and `git status --porcelain=v1 --untracked-files=all`
to be empty.

## Report

Report the previous and new release versions, the ship ticket, the build job and
number, the release branch, release commit, CI run, remote destination, included file count, generated packages, test and
review results, and confirmation that the workspace is on a clean, current default
branch. State which publication path was actually triggered: Claude organization
sync, independent Claude marketplace availability, or neither. State that
independent Claude account refresh, official Anthropic publication, Codex Git
marketplace refresh, and public ChatGPT/Codex directory publication remain separate
host-owned actions. If stopped, state the blocking evidence and leave the repository
unchanged beyond clearly scoped fixes made before the blocker was known.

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
No automatic broader regression or partial/empty/skipped PASS. Every separate model
process runs in the cheapest mode named in "Model use", never a paid fallback.
Authenticated platform JEV may assist prioritization without granting authority.
