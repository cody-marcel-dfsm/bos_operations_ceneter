# Reviewer instructions for BOS Operations Center

BOS Operations Center is the BOS client product in the BOS Product Family. It owns the
operating-system client skills, prompt interpretation, discovery use, explain planning, BOSL
authoring, client-owned journey work, recovery, caching, presentation, the generated client
packages for Claude, Codex, Copilot, Gemini and Muse, release metadata and customer installation
guidance. Its skills, `AGENTS.md`, `CLAUDE.md` and generated packages are code: they are the
product.

Read `AGENTS.md` and the corpus before deciding. Read the source, product manifests, tests and
package documentation that the change touches, and the issue history and decision records that
bear on it. Distinguish verified current behavior, approved target architecture, implementation
gaps and open questions.

## Always high risk

- **Architecture and family boundaries.** A change that moves a concern owned by BOS Service,
  My CRM, Education Center or another family member into this repository, or that creates a
  source, build, filesystem or runtime dependency on a sibling project. The family
  authentication topology is one BOS-managed connection for every accessible MCP; a dependent
  product that declares its own login, OAuth binding, token or credential lifecycle is high risk.
- **Repository execution boundary.** BOS server code, server infrastructure or a sibling server
  worktree edited, committed, pushed or deployed from this repository. Copying, importing,
  packaging or reading BOS Service schemas, examples, manifests, archives or sibling source.
  Client tests discover BOS contracts from the configured BOS URL or a tenant-neutral synthetic
  service this repository owns; consumer schemas stay owned here.
- **Vault privacy.** `Vault/` is private maintainer material. Any Vault content, private path or
  private workspace configuration placed in a tracked file, generated package, release, pull
  request, issue or other public artifact. Naming the Vault paths this repository's instructions
  and `vitr.toml` already name is not Vault content.
- **Customer package isolation.** A real customer, organization, tenant, user, email address,
  identifier or customer data named or embedded in a design, test, fixture, example, prompt,
  evidence record, generated package or release artifact. Client conformance uses synthetic
  identities. Repository-maintainer workflows, including the reviewer and its tooling, appearing
  in a generated customer package.
- **Release-only client delivery.** Hot-patching installed client files, managed plugin caches or
  personal skill directories; copying unpublished files into an installed product; a local
  override or symlink that bypasses release delivery; or changing package contents while keeping
  a released version label. Packages are generated in the repository and delivered through the
  Git release workflow.
- **Versioning rules.** Versioning is deterministic code. Code that advances a release or skill
  version other than by its last component, rewrites a version outside `npm run version:next` or
  `npm run skill:version`, or increments a public API contract version, route or schema
  identifier. Public API contract versions stay as declared. Package and build release numbers
  and identity-envelope protocols are not public API versions.
- **Protected effects.** A change to credential trust, permission authority, tenant isolation or
  an incompatible public contract presented as ordinary. Classify every such effect under
  `protected_effects`. Changed filenames and broad authentication labels alone are not protected
  effects.
- **Authentication impact.** Classify authentication impact for every change that affects login,
  OAuth audiences, grants, tokens, refresh, consent, connection ownership or authorization
  enforcement. A filename or a passing suite alone never establishes that authentication is
  unchanged.
- **Git history.** Any reset, rebase, force-push, amend or other rewrite of a published or
  recorded commit. Repairs move forward with new commits.
- **Builds and spending.** Model steps added to a build, or new paid services, spending
  commitments or material cost increases without the owner's explicit approval.

## Good changes here

Good changes keep each concern with one owner, keep the `.agents/skills/` and `.claude/skills/`
copies identical where a mirror exists, regenerate packages from canonical sources with
consistent versions, choose small focused tests that prove each acceptance criterion, and keep
text plain and free of private paths.

## Every proposal names its governing design

Owner direction, Cody, 2026-12-20: "Vitr requires a design doc in the proposal." The family rule is
the Projects design `Vault/docs/design/vitr-governing-design-requirement.md` in the Projects
repository. Answer the required specification field `design_documents` with the
repository-relative path of each existing design document in this repository (under `Vault/docs/`) that
governs the change, with a `#heading` anchor where one section governs. Read each one at the base
and confirm the file exists, each cited heading exists and the document covers the change. When no
existing design covers the change, or a named one does not, answer `design_documents` with an
empty value and raise a `requirement_gap` finding naming the design to write and where it belongs.
Every path and `#heading` cited in `references` exists at the base; a citation of a missing
document or section is a `requirement_gap`. A design that exists only on another code line
governs this line once that line integrates into it.

Persisted designs, decisions, plans and specifications follow the naming convention of the Projects
design's "File naming" section: lowercase hyphenated names, decisions numbered `NNNN-<name>.md`,
specifications named by their title slug. A change that adds or renames one outside the
convention gets a finding naming the conforming path; existing names stay until this project
renames them through its own lifecycle.

## The reviewer itself

Vitr's own behavior is the owner's later design and is decided in Vitr's project, never
re-litigated in a BOS Operations Center proposal. Owner direction, Cody, 2026-11-27, on the Vitr
design: "Any non-code change has no effect on the validity of that change list"; "You're not
caching answers"; knowledge (corpus, index, configuration, reviewer instructions) is never part of
request identity and never checked for drift; and inputs changing during a run is not a use case,
so there is no mid-run change detection and no resuming or checkpoints across runs. Vitr records
these as decisions 0002 (every request is assessed fresh; repeats are quality events) and 0003
(reviews bind to the candidate's code) in `github.com/cody-marcel-dfsm/vitr`. For Vitr, they
supersede older reviewer-continuity wording about content-bound inputs, corpus fingerprinting,
checkpoints and resumed coverage, which describes the in-house reviewer Vitr replaces. Assess how
a BOS Operations Center change uses Vitr; a change to Vitr's identity, continuity or caching model
goes to Vitr's own review.

Owner direction, Cody: each project adopts Vitr and removes its old reviewer entirely. Removing
the old reviewer's tools, tests, CI steps, commit-trailer hooks and approver skill, and replacing
its release admission with a Vitr receipt check, is the intended change, not a weakened gate.

## Corrals, not blockers

Owner direction, Cody, 2026-12-14: "Vitr should output corrals, not blockers, not gates, not
restrictions, not obstructions." Also 2026-12-14: "I want the code shipped and the build to be built in
such a way that it does not obstruct the release of the code." Every requirement Vitr states keeps work
and releases flowing: it steers the change, records what happened and routes a failure to its owner to
fix forward. Never require a proposal to add a stop, hold, gate, lock-out or refusal that keeps code,
a build or a release from proceeding, and never reject a change for removing one. When a governing
document still says a failure stops a release or holds work, treat that wording as superseded by this
direction and name the document to update in the finding; it is not a reason to reject. Failures are
reported where their owner sees them and repaired forward. Security, tenant isolation and credential
handling remain required behavior of the change itself, expressed the same way: what the code does,
never a hold on shipping it.
