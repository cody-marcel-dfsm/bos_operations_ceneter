## Review with Vitr — owner direction

BOS Operations Center's reviewer is [Vitr](https://github.com/cody-marcel-dfsm/vitr),
run as `tools/vitr` (npm: `npm run vitr --`). The wrapper installs Vitr at the commit in
`tools/vitr.pin`, with this repository's `node-complete` test runner, into the ignored
`.vitr/venv`. `vitr.toml` names the private corpus, the reviewer instructions in
`tools/vitr-reviewer.md`, the change classes, what counts as code and the test layers.
Owner direction, Cody: each project adopts Vitr and removes its old reviewer.

### Model mode — owner direction, Cody, 2026-12-10; reviewer effort 2026-12-14

Every model process runs in the "cheapest possible mode, optimized for
speed", naming the model and its lowest effort explicitly and never inheriting a CLI
default or a private configuration's model: codex `gpt-6-luna` at effort `none`, claude
`claude-haiku-5-5` at effort `low`, codex first. `scripts/model-mode.mjs` names them for the repository's own
model processes (marketplace actor and judge, agent-journey live verifier), and
`tools/native_auth_issuer.py` `MODEL`/`EFFORT` for the native-auth assessor and collector.
Acceptance judges and assessors keep their schemas and evidence rules; their judgment
quality at the cheapest model is the owner's accepted trade-off.

Vitr's reviewer keeps those fast models and runs both at effort `medium` (owner direction,
Cody, 2026-12-14: "I want to use the fast models. You can use medium reasoning though.
None is wrong."; decision `Vault/decisions/2026-12-14-reviewer-effort-medium.md`):
`vitr.toml` `[reviewer]` names `models = { codex = "gpt-6-luna", claude = "claude-haiku-5-5" }`
and `efforts = { codex = "medium", claude = "medium" }`, codex first. That decision
supersedes only the reviewer's effort above, and states that Vitr 0.0.12 does not
guarantee one-round completion.
`tools/vitr.pin` names Vitr 0.0.21 (e74422e8919737168676ffd5e460db31dbb385b4), whose findings are corrals: it carries
every finding into the sealed specification or receipt as an open requirement and never rejects
on one (owner direction, Cody, 2026-12-14). Codex source review supports bounded continuation.
Vitr includes prior summaries and coverage gaps for the selected review lineage.
Report any remaining gap with the verdict and follow up on the affected coverage.

Every change follows one flow on canonical `main`:

1. Sync: `git fetch origin` and `git rebase origin/main`, which replays canonical
   `main`'s unpublished commits onto the fetched `origin/main` (a fast-forward when
   nothing is unpublished). Sync before each piece of work and again right before
   shipping.
2. Write the proposal (**Problem**, **Cause**, **Recommended change**, at most three
   concise sentences each) under `Vault/tmp/<workflow>/` and run
   `tools/vitr propose <file>`. On approval Vitr writes a sealed specification to
   `specs/`: scope, acceptance criteria, the tests that prove them, the change class
   and the classifications. Never edit or reseal it; a change of direction gets a new
   specification through `tools/vitr propose --revise <spec> <file>`. Use
   `tools/vitr ask "<question>"` for architecture questions.
3. Implement within the specification's scope and commit the specification with the
   change. Commit every unit of work; commits need no review verdict.
4. Run `tools/vitr test <spec>`. It runs exactly the specification's tests on the
   committed code; a test passes only when it ran at least one test and every test
   passed, so failing, cancelled, skipped, TODO and empty runs fail.
5. Run `tools/vitr review <spec>`. Repair every finding, commit, and review again until
   `APPROVED`; an approved review writes a receipt bound to the candidate's code.
6. Ship with `npm run ship` as soon as the committed change is green: it submits
   canonical main's HEAD to this project's build, whose release step publishes it
   (see Review and release process). After a lost response or an observation timeout,
   run `npm run ship -- --resume <ticket>`. A change whose build does not end `SUCCESS`
   gets its build job, number and evidence posted on its feedback item, and its repair
   ships forward as a new commit through the same path.

Genuine documentation-only changes, which change no `[code]` path in `vitr.toml`,
need no specification. Non-code changes never affect a review, its receipt or the
build's tests. Builds run deterministic steps only: `tools/vitr check --base <commit>
--context build` (`npm run spec:check` on the build host) verifies each changed
specification and runs its tests. Vitr's propose, ask and review are model steps and
run only in the implementation context.

## Change classes and test selection — owner direction, 2026-10-29

The proposal's specification selects `docs_only`, `bug_fix`, `deep_bug_fix` or
`feature` and a small, focused set of exact test files. Implementation, build and
release run the same selected tests. Bug fixes carry an actual fail-before/pass-after
reproduction; deep fixes cover all relevant interactions; features carry thorough
acceptance and a test plan bound to the design. Unknown impact expands scrutiny.
Keep regression small and curated by recurrence rationale; do not accumulate every
feature test. This replaces blanket full-suite baselines without removing the
security, privacy and publication checks CI and the release tool always run.

# BOS Operations Center

Private local architecture: `Vault/docs/architecture.md`
Private local constitution: `Vault/docs/CONSTITUTION.md`
Private knowledge root: `Vault/` (never tracked or published)

Private callback authoring design: `Vault/docs/design/bosl-callback-authoring.md`
Private callback implementation tasks: `Vault/docs/implementation/bosl-callback-implementation.md`
Private notification client design: `Vault/docs/design/journey-notifications-client.md`
Private notification implementation tasks: `Vault/docs/implementation/journey-notifications-implementation.md`
Private native continuation design: `Vault/docs/design/native-callback-continuation.md`
Private native continuation tasks: `Vault/docs/implementation/native-callback-continuation.md`

## Canonical main checkout and project agent context

- Work on `main` in the canonical checkout of this repository.
  Run the project-specific implementation agent from this directory and use
  this project's skills, validation commands, and Vitr review.
- Preserve staged, unstaged, and untracked work. Fetch the configured remote
  default branch before implementation and before shipping, record the base commit,
  and replay canonical `main`'s unpublished commits onto it with
  `git rebase origin/main` in this canonical checkout.
- Do not create, switch to, or use Git worktrees for planning, implementation,
  validation, review, or release. Inspect existing worktree sources solely to
  recover changes into canonical `main`; preserve them until recovery is verified.
- Validate the sealed specification's tests against the integrated candidate on
  `main` and keep its Vitr approval current. Recheck remote divergence before
  publication.
- Release through the build (owner direction, Cody, 2026-12-19): `npm run ship`
  submits the committed candidate to this project's build on the aio build host,
  whose categories validate it and whose release step publishes it over SSH Git
  without the `gh` CLI. Each release therefore has its build job and number.

## BOS Product Family coordination

- This repository participates in the BOS Product Family as the **BOS client
  product**. It owns operating-system client skills, prompt interpretation,
  discovery use, explain planning, BOSL authoring, client-owned journey work,
  recovery, caching, presentation, packaging, and release.
- Read the canonical family relationship document identified by the
  private maintainer workspace configuration
  for family membership, cross-project ownership, and shared public-contract
  obligations.
- Request Projects-level review through the reviewer identified by the private
  maintainer workspace configuration for family membership, ownership boundaries,
  and shared public-contract alignment. Request repository review through
  `tools/vitr review`. Each reviewer runs as its own process with its own
  instructions and authority.
- A change to a cross-project public contract requires Projects-level review and
  every affected project's own review. Each approval stays within its own
  authority.
- Family documents provide architecture navigation and public contracts.
  Sibling repositories remain independent source, build, runtime, database,
  and release units.
- Report a conflict between the family architecture and local authority to both
  review scopes and preserve the existing contract until the conflict is
  explicitly resolved. The owner-approved authentication topology is one
  BOS-managed connection for every accessible MCP; dependent products such as
  My CRM delegate authentication to BOS and declare no second login or
  credential lifecycle. Deployment of specifically protected authentication and authorization effects
  follows the publication-authority process defined below.

## Owner-approved feedback recommendation compatibility exception

The owner-approved transport exception is limited to the read-only
`feedback.recommendations.query` operation. Consume its exact freshly advertised
`bos_list_context_tools` name through existing authenticated `bos_execute`, using
the current BOS login, the selected primary installation, and exactly `{}`.
Preserve current server authorization, permissions, ranking, restricted-grant
ceilings, organization isolation, and sanitized results. Deterministic HTTPS
remains the default for other new business operations; this exception grants no
generic proxy, additional authority selector, credential access, or second login.
The personal recommendation skill stays outside generated customer packages.
Existing client execution supports this operation; this maintainer notice changes
no package contents or release version. See private Constitution principle 15
and the client-owned discovery design for detailed governance and acceptance.

## Native callback observation — approved scoped compatibility exception

For the requested callback-continuation scope, consume exactly the freshly
advertised `journeys.notifications.read` and `journeys.state.read` through
existing authenticated `bos_execute` and its fresh selected authorized context.
BOS Service owns their closed schemas, original author/source pins, current
authorization, committed journal/replay and canonical state semantics. BOC owns
closed consumption, protected queue/cursor persistence, verified current-task
and registration-generation continuation, state refetch and terminal retirement.
Active held reads and finite scheduled same-conversation observation disclose
their latency and lifetime; immediate event-triggered wake requires actual host
support and native evidence. This exact exception adds no generic proxy, token
export, second login, alternate state store, provider/source or mutation authority,
new API/protocol version, persistent server worker or unbounded scheduled work.
Existing deterministic HTTPS/SSE and lifecycle mutation boundaries remain in
force. Scope admission requires current actual native tools and discovery;
package parity, source tests and captured frames supply no native wake proof.

## Native BOSL execution — owner-directed exception, 2026-11-19

Owner direction, Cody, verbatim: "you should use the normal plugin", "the bos
plugin is loged n the same way it always it", "why are you asking me this when
it's a fundametnal part of the skill definitions". A signed-in plugin host
registers and runs BOSL and completes its client steps through its normal BOS
connection. When the host supplies no authenticated HTTPS, consume exactly the
freshly advertised `lead-director.journeys.register` (`{document}`),
`lead-director.journeys.action` (`{href, payload?}` with the returned href
verbatim) and `bos.graph_export.read` (`{}`) through existing `bos_execute` and
the fresh selected context, before reporting `host_capability_unavailable`.
BOS Service owns their POs, authority and admission (its Constitution v2.13.7);
the family architecture carries the matching exception. HTTPS remains the
default; never invent the tools, and keep handles, credentials and authority
selectors out of arguments. Returned envelopes keep their validation, explicit
Start, approvals and recovery. This adds no proxy, token export, second login
or API/protocol version. The client contract is in `bos-mcp-client`'s
identity-context reference and `scripts/native-bosl-execution.mjs`.

## Customer installation routing

- This repository owns customer installation instructions for BOS Operations
  Center products across Claude, Codex, Copilot, and Gemini.
- Answer installation and upgrade questions from `README.md`, product
  manifests, and generated client packages in this repository.
- Lead with the paste-ready instruction for the customer's named client.
- Application repositories, including Lead Director, are outside the package
  installation dependency chain. Consult them only when the request explicitly
  concerns that application's server deployment or runtime implementation.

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

## Repository execution boundary

- This checkout owns BOS package contracts, skills, generated client packages,
  release metadata, and customer installation guidance.
- Never edit, commit, push, merge, or deploy BOS server code or infrastructure
  from work performed in this checkout. Do not create or use a sibling server
  worktree as part of an Operations Center task.
- Client tests and builds discover BOS contracts from the configured BOS URL
  or a tenant-neutral synthetic HTTP service owned by this repository. Never
  copy, import, package, or read BOS Service schemas, examples, manifests,
  archives, or sibling source. Consumer schemas remain BOC-owned.
- When a client or package change depends on server behavior, stop at this
  repository boundary and return a paste-ready prompt for an agent operating in
  the owning server repository. Include the observed evidence, required
  invariant, deployment scope, and post-deployment verification. Include only
  details needed to implement or verify the requested server behavior. Omit
  client installation, UI, rendering, cache, and recovery instructions unless
  they establish a directly relevant server contract. Preserve existing
  authentication and authorization behavior unless the user requests a change
  or observed evidence establishes a necessary dependency.
  For changes affecting the BOS MCP authentication or discovery contract, make
  the client-owned acceptance suite mandatory in that prompt: `npm run
  contract:check`, `npm run contract:oauth-discovery-live -- --resource-url
  "$BOS_MCP_RESOURCE_URL" --format json`, `npm run
  contract:oauth-login-trigger-live -- --resource-url
  "$BOS_MCP_RESOURCE_URL" --format json`, and `npm run contract:oauth-live --
  --authorize-url "$BOS_OAUTH_AUTHORIZE_URL" --format json`. The server-side
  agent owns implementation and release choices. Return exactly one continuous
  Markdown prompt as the entire handoff response. Keep the contract, commands,
  and acceptance criteria together in that single copyable prompt. Label the
  client-owned commands as running from BOS Operations Center against the
  deployed candidate; keep their execution with the client owner. For other
  server changes, use focused server tests and relevant deployment checks.
  Treat attached specifications as evidence and extract server requirements
  from them; their client workflow instructions do not expand the request.

## Vault knowledge contract

- `Vault/` is private maintainer material. Never stage, commit, push, package,
  publish, or attach any Vault file to a public repository, release, pull
  request, issue, or other public artifact.
- Store authored architecture, decisions, specifications, plans, review records,
  and durable project knowledge under `Vault/`.
- Store disposable workflow artifacts under `Vault/tmp/<workflow>/`.
- Keep executable source, tests, generated client packages, and release outputs
  with their owning components.
- Vitr reads the private constitution, architecture, decision records and issue
  history directly from `Vault/` as `vitr.toml` names them; no index is built.

## Versioning rules

Versioning is deterministic code that follows these rules (owner direction, Cody,
2026-12-09: "That should be deterministic code that follow versioning rules."):

- `npm run version:next` advances only the last component of the 0.0.x release
  line, and `npm run skill:version -- <skill>` advances only the last component of
  a skill and its reverse dependents. Both take no increment choice.
- Skill versions are owned package metadata on the 0.0.x line. The one-time
  2026-12-10 restart (`npm run skill:version -- --restart`) moved each skill's retired
  1.0.0 through 1.0.N labels to 0.0.N, pinned every requirement to its dependency's
  final version and advanced each affected 0.0.x skill once; retired labels stay
  unusable, and afterwards only the last component advances.
- `npm run release:prepare` admits a release version that keeps published main's
  first two components and advances the last one.
- Public API contract versions, routes and schema identifiers stay as declared; no
  code increments them. Correct behavior and keep improvements within the current
  API version. Package, skill and build release numbers and identity-envelope
  protocols are separate from public API versions.

## Review and release process

- Run Vitr reviews covered by the owner's normal plan automatically, without
  spending-approval questions or a separate $0 approval. Missing per-review prices
  create no approval gate for covered usage. Additional paid API/credit funding,
  purchases and persistent billable costs retain explicit spending approval;
  unavailable included allowance authorizes no automatic paid fallback.
- Proposal and completed reviews finish without human deployment permission. They
  reject technical defects. Authentication
  labels, filenames and ordinary compatible corrections create no human gate.
- Vitr's reviewer classifies concrete credential-trust, permission-authority,
  tenant-isolation or incompatible-public-contract effects in the sealed
  specification.
- Every implementation, fix, refactor, test, documentation, generated-package and
  release change uses the `operations-center-implementation` workflow. A code change
  is complete when `tools/vitr review` returns `APPROVED` for the committed
  candidate. Vitr reports every finding at once; only high-risk findings block.
  Repairs start a delta round that re-examines what changed, and the final approval
  covers the whole candidate.
- The reviewer reads durable issue history under `Vault/docs/issues/`. Apply its
  issue-history corrections and resubmit.
- Vitr and its client tooling are repository-maintainer workflows. Customer BOS
  plugins and generated client packages never distribute them.
- `npm run ship` (`tools/ship.py`) is how an implementation releases. It reads the
  machine's build client enrollment `~/.config/bos-build/client.json` (exactly
  `endpoint`, an HTTPS origin; `certificate_sha256`, the SHA-256 pin of the host's
  DER certificate; `token`, one run of visible ASCII), or the file named by
  `BOSOPS_BUILD_CONFIG`. On every connection it checks the pin before it sends the
  bearer token, follows no redirect, and redacts the token from every host answer it
  prints; the token appears only in the `Authorization` header. On clean canonical
  `main` whose HEAD contains the freshly fetched `origin/main`, it reads `GET /v1/info`
  (admission `host-owned-deterministic-source-v1`, purpose `build`, and exactly one
  enrolled project whose `allowed_source_urls` names this origin), writes a private
  ticket (`~/.config/bos-build/tickets/` or `BOSOPS_BUILD_TICKETS`: id, endpoint,
  commit, tree, project, request text and its SHA-256) before the upload, sends
  `POST /v1/builds/<id>` (one metadata line, then a Git bundle of HEAD as
  `refs/heads/candidate`), and reads `GET /v1/builds/<id>` until a terminal status,
  accepting only results bound to the ticket's commit and tree; only `SUCCESS` exits
  zero. A 503 upload is answered by the ticket's own status; other refusals keep the
  ticket. `npm run ship -- --resume <ticket>` reads the ticket's status first and
  re-sends the identical request under the same id only when the host answers 404,
  so one change is never submitted twice. The build runs its categories, then
  `npm run release:prepare` and `npm run release:publish` below on its code line,
  reports any failed check, and owns the SLA clock from its original admission. The
  approved receipt the implementation's own review writes stays in its checkout's
  `.vitr/receipts/`; it is not uploaded, and the build runs no model review. The build
  releases from its agent's checkout, detached at the commit, with its own release check
  (`npm run spec:check`, deterministic `vitr check`) as the evidence for the code, handed to
  `release:prepare` as `--build-evidence` (production-utilities "Plugin publication on
  agents").
- `npm run release:prepare -- --candidate <sha>` (`tools/release.py prepare`)
  requires clean canonical `main` at the candidate and a fast-forward of the fetched
  `origin/main`; a release version that advances only the last component of
  published main's, carried by every canonical and generated version and host manifest; the
  newest approved receipt in `.vitr/receipts/` for the candidate's code whose
  approving review record matches its specification seal, code, commit and request
  (a range whose code is unchanged needs none); and passing `check`, `check:privacy`,
  `check:publication` and `check:history` over the range. `check:history` validates the range
  delta: one `git diff-tree` of the base and candidate, with the candidate blob of every added
  or changed path scanned for credentials, customer content, private paths, binaries and
  archive entries. Intermediate commits, reverted content and merge parents are outside it
  (owner direction, Cody, 2026-12-14: "the process itself should only be validating changes,
  not the full commit history"); an implementation squashes its own unpublished iteration
  commits on the same files before preparing a release. It then pushes the exact candidate to
  `release/<version>` and records the baseline and the destination repository;
  release refs are version-named, never IDE- or
  client-specific, and an existing release ref at another commit needs a new version.
  With `--build-evidence <path>` (the build's `pu-plugin-build-evidence/1` file) it
  requires a clean checkout whose HEAD is the candidate, detached included, in place of
  canonical `main`, and the evidence in place of the receipt: evidence of another kind,
  commit or project is refused; the release record stores the evidence file's SHA-256,
  submission, host contract, the release check's verdict, `approved` (true only for an
  APPROVED verdict with no problem reported) and every problem in place of `receipt`; the
  host binds the submission and host contract to its admitted build when it writes the
  evidence. A REJECTED, missing or malformed check is recorded and reported with the
  release, never presented as an approval, and never stops it: the build reports failed
  checks on the change's feedback items and the repair ships forward.
- `npm run release:publish -- --candidate <sha>` waits, with a deadline, for the
  `publication-safety.yml` push run of that commit on that release branch to
  succeed, read over GitHub's unauthenticated public REST API, then fast-forwards
  main with `--force-with-lease` on the prepared baseline and reads it back. It
  refuses when origin's URL changed since preparation.
- Application repositories own their own reviewers, reviewer instructions,
  architecture and approval services.

## Deployment-host bootstrap — owner direction, 2026-10-27

The owner authorized this host to implement and publish the scoped native acceptance
repair and explicitly instructed creation of missing governance. Canonical private
family and Vault authorities here are newly bootstrapped from existing ownership
and safety requirements, not recovered historical Mac records. Preserve original
failed proposals. Host path alignment supplies no source approval, native acceptance
or additional spending/publication authority. Use Projects architectural review and
this repository's Vitr proposal and source review before publishing the repair.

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
process runs in the cheapest mode named in "Model mode", never a paid fallback.
Authenticated platform JEV may assist prioritization without granting authority.
