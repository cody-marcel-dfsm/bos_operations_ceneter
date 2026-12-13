---
name: bos-cache-maintenance
description: Inspect, refresh, invalidate, and maintain authority-scoped BOS query caches and cached MCP source maps. Use automatically before federated or expensive source reads and when a user asks about cache health, freshness, refresh, or clearing cached data.
metadata:
  version: "0.0.22"
  requires: "{\"bos-mcp-client\":\"0.0.22\"}"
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

# BOS Cache Maintenance

Use the ready shared-cache consumer injected by the installed BOS host after
validating the live opaque BOS context. Read
[references/maintenance-contract.md](references/maintenance-contract.md) before
an explicit cache inspection, invalidation, or stale-refresh operation.

## Invocation preflight

For every domain invocation, inspect only the manifest-derived source map and
datasets selected by that request:

1. Apply the product's client-owned maximum-age policy by source and dataset.
2. Treat live context, authorization, provider-binding, manifest, or source
   revision changes as invalidation evidence.
3. Use `current` cache data within policy. For `refresh_required`, query the
   provider conditionally or incrementally through one fixed upper bound and
   commit only after complete retrieval.
4. Abort a failed or partial refresh. Exclude the stale source under the default
   `allow_stale_on_error: false` policy.
5. Return cache/live origin, ISO update time, local display time, age, maximum
   age, and coverage with every source result.

Use `inspect` for metadata without document bodies. Use `invalidate` for one
exact authority/source/query identity. Authority revocation cleanup may remove
all indexes owned by that revoked authority through the managed host lifecycle.

Cache maintenance changes data reuse only. It grants no server authority and
never supplies data to a context that fails current authorization.

For Agent-Driven Custom Journey authoring contracts, use the host-injected
contract-cache capability. Keep `app.describe` live.
Allow exact linked-resource, selected structured plugin/service, current
application, and complete current-authority invalidation only. A reconnect,
authority-partition change, selected context change, descriptor-token change,
freshness expiry, or explicit maintenance request prevents reuse.
