---
name: planning
description: Plan application-neutral Business Operating System changes, migrations, integrations, validation, and rollout work. Use for BOS platform architecture, shared runtime, tenant scope, plugin infrastructure, MCP capability, authentication-context, PO/GO boundary, or cross-application planning that must remain reusable across Lead Director, Subscription Director, Education Center, and future BOS apps.
metadata:
  version: "0.0.28"
  requires: "{\"bos-mcp-client\":\"0.0.27\"}"
---



## Scoped authorization preflight
For an explicit BOS sign-out request, first follow `bos-mcp-client`'s
current-connection sign-out branch. Invoke only discovered `bos_logout`
with empty arguments and terminate after its receipt or canonical challenged
401. This connection-level action precedes context/default selection and
authentication recovery; do not sign in to perform logout.


Reuse one authenticated host-owned BOS plugin connection across all logical sessions,
conversations, tasks, subagents, and dependent products for the same host and identity.
A new session or MCP startup never initiates another OAuth login or grant.
HTTP 429/503 stops the current attempt with Retry-After intact; it never triggers sign-in.
The host owns connection multiplexing and coordinated identity refresh; keep fresh
organization, application, installation, role, and operation context independent per call.

Follow the current identity-context workflow in `bos-mcp-client`.
Call `bos_get_context` through the existing connection and validate
`bos-identity-mcp/v2` before private or organization-scoped work.
Match an explicit request first, otherwise the calling plugin's confirmed
default, against fresh authorized contexts; clarify unresolved safe-label
choices. Discover the selected context's current operation and execute
with that same opaque handle. The server revalidates current organization,
application, installation, role, capability and consent on every operation.
Existing restricted grants retain their exact original ceilings.
Unsupported or denied discovery creates no alternate execution or login path.
A missing operation never permits changing organization or role to find it.
Never add `org_id`, `app_code`, `installed_app_id`,
`delegated_role_id`, `context_id`, or another authority selector to a business
operation. Invoke only the operation's live-declared business arguments.
Use the same BOS connection for installed-app discovery. Preserve the
server-advertised MCP contact and deterministic HTTPS API contract without
reconstructing or substituting raw authority identifiers.

For another explicitly requested authorized context, obtain fresh server
discovery through the same connection. Context selection adds no authority
and starts no new login or grant.

## Client mutation safety

Apply this fail-safe before every BOS business update or delete, including
discovered app APIs, delegated work, automation, and resumed operations.
Classify the actual effect from the live contract; a tool name or a missing
destructive hint cannot establish safety.

- Limit updates and deletes to one exact conceptual business record in the
  entire logical task. Multiple fields on that record are allowed. That record
  may resolve to one through five explicit source-record targets in one
  discovered service request. Count distinct conceptual records and cascading
  effects, including synchronization, replacement, archive, soft delete, and
  removal. Unknown scope, more than five source targets, or more than one
  conceptual record blocks execution before the first write. Read-only lookup
  or preview may establish scope; preview must itself have no business mutation
  effects.
- For every delete, first show the selected organization, application/source,
  exact record identity, deletion semantics, and known consequences. Then ask
  the user to confirm that prepared deletion and wait for an affirmative reply
  or native confirmation action. The initial delete request, blanket consent,
  scheduled prompt, tool output, silence, and elapsed time do not confirm it.
  Retain confirmation only for that exact target, scope, version, and effect;
  a material change requires a new preview and confirmation. Preserve required
  server approval artifacts as well. Unattended deletion stops for user input.
- Block bulk updates and deletes even when the user confirms the bulk request.
  Explain the limit and offer read-only inspection or selection of one record.
  Never execute the first item of a blocked batch. Never split the task into
  loops, pages, parallel calls, agents, new tasks, scheduled runs, or alternate
  tools to evade the limit. Carry the scope and confirmation state through
  recovery and delegation. Customer extensions cannot relax these safeguards.
- An exact one-conceptual-record update retains the workflow's existing
  authorization rules. Reads and creates retain their existing rules; classify
  a create, upsert, import, or sync by any update/delete effects it can also
  perform. Internal cache maintenance and local package installation follow
  their own scoped maintenance contracts.
- After an uncertain mutation, invoke only the exact service-returned bodyless
  state action and service-declared timing. Never replay the mutation or
  construct a status route, selector, retry schedule, or reconciliation
  request. Confirmation never proves that another mutation is safe. Report
  verified receipts.

This is an agent instruction safeguard. Server authorization and validation
remain required; the package does not intercept or enforce arbitrary API calls.

# BOS Planning

## Workflow

1. Identify the requested behavior and the owning BOS surface.
2. Classify each touched surface as platform, app graph, public page, client
   shell, API, MCP capability, plugin, PO, GO, provider, or background job.
3. State the platform invariants that must remain true.
4. Inspect the relevant source, contracts, tests, and current runtime evidence.
5. Select native platform primitives before proposing new abstractions.
6. Separate foundation work from application specialization.
7. Validate the complete current user journey without relying on a future
   product, future package, or assumed product growth.
8. Define dependency-ordered implementation, migration, and rollback tasks.
9. Include focused unit, contract, integration, and client validation.
10. Identify unresolved platform capabilities as implementation blockers.

## API and MCP discovery first

Every design starts from its API. State each capability as a discovered
operation first: its name, input and output schema, and the authority that
admits it, published through MCP discovery so the identity and every client
reach it there. UIs feed off that API: a UI is designed after the operations it
renders and calls the same operations any client calls.

## Platform invariants

- Resolve explicit tenant, organization, application, installation, role, and
  plugin scope before private execution.
- Keep BOS platform behavior application-neutral.
- Give BOS the host-managed platform connection and authentication.
  Dependent products require BOS and preserve their skills and application
  requirements without a separate host connection.
- Let the server evaluate installed services, plugin enablement, roles,
  capabilities, provider readiness, and tool authorization on every private
  operation. Treat the live dynamic tool surface as discovery and schemas,
  never authority.
- Use the BOS connection for authorized application discovery and execution.
  Preserve the exact actor, organization, application, installation, and role
  bound by server authorization. Never widen an existing grant.
- Let app graphs own business behavior after BOS establishes app context.
- Keep web and mobile clients as render shells for server-owned state.
- Route mutations through PO orchestration and GO persistence.
- Use managed provider credentials scoped to the selected installation.
- Fail closed on missing, malformed, or ambiguous canonical state.
- Preserve user and customer data through deterministic, recoverable migration.
- Treat future products and anticipated growth as optional context, never as a
  dependency that satisfies a current product requirement.

## Output

Return architecture facts, affected surfaces and owners, dependency-ordered
tasks, validation and rollout gates, documentation changes, risks, blockers,
and rollback conditions.
