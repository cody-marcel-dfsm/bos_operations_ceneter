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
- **Public API version request gate.** A public API version created, bumped, replaced or split
  without the human user's explicit request for that exact version change. Package and build
  release numbers and identity-envelope protocols are not public API versions.
- **Protected effects.** A change to credential trust, permission authority, tenant isolation or
  an incompatible public contract presented as ordinary. Classify every such effect under
  `protected_effects` at proposal time, where it is settled, and review it as "Protected effects
  receive heightened scrutiny" below describes. Changed filenames and broad authentication labels
  alone are not protected effects.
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

## Protected effects receive heightened scrutiny

Credential trust and lifecycle, permission authority, tenant isolation and incompatible public
contracts are the areas with the most regressions. Owner direction, Cody, 2026-12-05: the review
"should have special tests and give it scrutiny when reviewing it ... This is not a gate. This is
not an approval request. This is behavior." For every change that reaches a protected effect, in
the proposal and in the completed review:

- Trace every enforcement path the change reaches: each entry point, the check that grants or
  denies, the identity and tenant it binds, and each consumer that relies on the result.
- Require tests aimed at the risk: denied and negative cases, cross-tenant access attempts,
  permission boundaries, credential lifecycle (issue, rotation, expiry and revocation) and
  compatibility for existing callers of a changed public contract.
- Name each missing test as a finding, with the path it leaves uncovered and the case that proves
  it, and name broken enforcement as a finding with its reproduction.
- Approve once that coverage passes and enforcement holds. The scrutiny is part of your own
  review; it settles the change in this review and asks the owner for nothing.

## Protected effects at release

Owner direction, Cody, 2026-12-05: "I should not be required to participate in specs. That's
incorrect. And you should not be blocking on such a thing." And: "Specs should not stop the release
specs are given at proposal time", with the reviewer giving a specification it will approve, since
an unapproved specification is a defect. Classification and heightened scrutiny are settled here,
at proposal time and in the completed review: give a specification you approve, with each
protected effect classified accurately and its risk-aimed tests selected. `tools/release.py` reads no
specification, collects no protected effects and takes no owner record; it releases on its
deterministic gates, including the newest approved receipt for the candidate's code and its
matching approving review record. Cody supplies no per-release record and takes no part in
specifications; the public API-version request gate is yours to enforce in review.

Owner direction, Cody: each project adopts Vitr and removes its old reviewer entirely. Removing
the old reviewer's tools, tests, CI steps, commit-trailer hooks and approver skill, and replacing
its release admission with a Vitr receipt check, is the intended change, not a weakened gate.
