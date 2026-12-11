---
name: implementation
description: Implement application-neutral Business Operating System platform changes while preserving tenant isolation, explicit app scope, PO/GO data boundaries, server-owned runtime behavior, and fail-closed execution. Use for shared BOS runtime, MCP, plugin, authentication-context, provider, migration, or cross-application infrastructure changes.
metadata:
  version: "0.0.20"
  requires: "{}"
---

# BOS Implementation

## Repository ownership boundary

When this skill runs from BOS Operations Center, implement only package-owned
surfaces: canonical skills and documentation, product and plugin manifests,
client generators and generated packages, release metadata, and package tests.

Never enter or mutate a BOS server repository from an Operations Center task.
Do not create a sibling server worktree, edit backend routes, commit or push a
server branch, open or merge a server pull request, operate Cloud Run or GCP,
change a server database, or deploy server code.

If the requested behavior requires server implementation, preserve the package
finding and return a paste-ready prompt for an agent running in the owning
server repository. Give that agent the sanitized evidence, required invariant,
relevant protocol contract, deployment scope, and observable post-deployment
verification. For changes affecting the BOS MCP authentication or discovery
contract, make the client-owned Operations Center acceptance suite part of
the server change's acceptance criteria: `npm run contract:check`, `npm run
contract:oauth-discovery-live -- --resource-url "$BOS_MCP_RESOURCE_URL"
--format json`, and `npm run contract:oauth-live -- --authorize-url
"$BOS_OAUTH_AUTHORIZE_URL" --format json`. The server-side agent independently
determines the implementation and release path. Return exactly one continuous
Markdown prompt as the entire server handoff response. Keep all protocol
requirements, client-owned commands, and acceptance criteria in that single
copyable prompt.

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

## Workflow

1. Read the controlling architecture and locate the owning platform component.
2. Reproduce the requirement or failure with the narrowest deterministic check.
3. Identify the native BOS primitive and existing implementation pattern.
4. Add or update a focused test that captures the required invariant.
5. Implement the smallest application-neutral change.
   Build each discovered operation first, then the UI on that operation.
6. Keep routers, PO orchestration, GO persistence, providers, and clients within
   their documented responsibilities.
7. Update shared documentation or skill guidance when the change establishes a
   durable platform rule.
8. Run focused tests, boundary contracts, security checks, and packaging checks.
9. Review the actual diff against the architecture before handoff.

## Retell development iterations

Reuse the existing Retell agent for implementation iterations and live tests.
Discover and bind its exact agent ID and associated engine ID in the authorized
account before editing. Preserve those bindings across sessions, retries and
checks; verify that the agent still references the intended engine.

Update the same existing draft with the provider's advertised update/PATCH
contract. Publish a version on that same agent ID only when the reviewed change
requires an authorized deployment. Missing or ambiguous IDs require account-scoped
lookup and resolution before mutation. Create a new agent or engine only when
the user explicitly requests that new resource. Cloned or renamed replacement
agents and replacement engines require the same explicit request; they never
serve as iteration or error-recovery fallbacks.

Inspect implementation helpers for create-on-missing and create-after-error
fallbacks and remove those fallbacks within the authorized implementation scope.
Use synthetic fixtures and mocked provider calls by default. Explicitly authorized
live tests reuse the bound existing test agent and engine; they preserve the
same IDs and the provider's existing account and deployment controls.

## Required boundaries

- Back every required file, marker, manifest field, boundary, and release
  precondition with an automated test that exercises the real repository
  shape. Fixture-only tests may supplement this coverage; they never replace
  verification of required canonical files.
- Implement every current product from its present contract and observable
  user journey. Never defer a required connection, capability, or workflow to
  an assumed future product, future package composition, or anticipated growth.
- BOS owns the platform connection and authentication. Dependent products
  declare BOS as a dependency, retain their domain skills and requirements,
  and contain no second host transport or login. The server evaluates exact
  organization, application, installation, role, capability and provider scope
  for every request. Transport ownership never widens a grant.
- Discover and execute authorized application operations through the BOS
  connection using live server contracts and preserved scope.
- Derive authority from authenticated context and canonical installed-app
  records.
- Treat request identifiers as selectors that require authorization.
- Keep secrets in managed credential storage.
- Keep provider side effects inside explicit tenant and installation scope.
- Preserve idempotency for mutations and migrations.
- Keep application-specific paths, terminology, tests, and release gates in
  application specialization skills.

Treat a passing implementation with an undeclared product dependency or a
missing authorized BOS runtime capability as incomplete. Record the missing current capability
explicitly and block release until its present owner implements it.

Report changed files, validation results, migration effects, and remaining
risks. Require independent architecture review when the owning repository
defines one.

## Vitr design gate

Before finalizing a design, spec, workflow composition, or implementation plan for a
project with a `vitr.toml`, or for BOS design work, run it through Vitr: `propose` for
a proposed change, `review` for a finished change, and the deterministic `verify` /
`test` / `check` gates where they apply. The calling agent is the reviewer/engine:
`ask`/`propose`/`review` are two-call model steps; answer the assembled prompt yourself
in the second call. Never use a claude/codex CLI subprocess as reviewer. Record the
Vitr verdict where the work is tracked. If Vitr errors, exits nonzero, or returns no
verdict or run record, surface that loudly as a defect and do not claim the design was
reviewed; never silently skip the gate or stamp success.
