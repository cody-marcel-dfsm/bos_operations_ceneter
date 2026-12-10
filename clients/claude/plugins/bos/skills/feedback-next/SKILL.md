---
name: feedback-next
description: Select the next actionable feedback item in a named category or lane through the existing authenticated BOS connection, using deterministic pagination and ordering. Use for next-item requests rather than a complete feedback review.
metadata:
  version: "0.0.2"
  requires: "{\"bos-mcp-client\":\"0.0.16\"}"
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

First apply the versioned identity-context workflow in `bos-mcp-client`.
For live `bos-identity-mcp/v2`, resolve explicit request scope or the saved
customer default against fresh authorized contexts, discover tools for the
selected handle, and execute with that same handle. This branch governs
context selection throughout this skill, including older scoped-grant wording.
A missing operation never permits changing organization or role to find it.
The following single-context rules apply only to legacy scoped-grant discovery.

Before the first private or organization-scoped operation, follow
`bos-mcp-client` and call `bos_get_context` to validate the exact scoped OAuth
connection. The server-owned grant fixes organization, application, installation,
and role authority. Never add `org_id`, `app_code`, `installed_app_id`,
`delegated_role_id`, `context_id`, or another authority selector to a business
operation. Invoke only the operation's live-declared business arguments.
Use the same scoped connection for BOS installed-app discovery. Preserve the
server-advertised MCP contact and deterministic HTTPS API contract without
reconstructing or substituting raw authority identifiers.

An operation that requires a different organization, application, installation,
or role requires the BOS-owned scoped authorization flow. The client never changes
authority by adding request arguments.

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

# Next Feedback Item

Load `bos-mcp-client`, call the actual discovered `bos_get_context`, and select
one fresh authorized context from the requested scope or confirmed default.
Resolve ambiguous scope or lane before reading. Discover the current native
`bos_list_feedback` callable and its argument schema. Use the requested view;
when none is specified, use `team` if its live schema supports it.

Run the packaged [scripts/feedback-next.cjs](scripts/feedback-next.cjs) export
`nextFeedback({category, view, categorySupported, contextHandle, listFeedback, signal?, query?, status?, supportedFilters?})`
in the host's executable JavaScript runtime. Set `categorySupported` from the
current native schema. Preserve every requested query and status refinement,
passing their unchanged values and setting `supportedFilters` to those field
names only when present in the live schema. Resolve an unsupported refinement
before execution; never silently omit it. Supply the selected handle and a callback that invokes
only that actual native callable with the helper's arguments and returns its
unmodified MCP envelope. The helper sends category when supported; otherwise
it reads the same queue and filters locally. Keep authentication in the host.

A host with Node and a callable bridge can load the file with `require`. A host
that exposes native tools only in another JavaScript runtime can read this
installed skill's file through its supported file reader, then evaluate the
unmodified dependency-free CommonJS source with `new Function('module',
'exports', source)(module, module.exports)`, where `module = {exports: {}}`.
Invoke `module.exports.nextFeedback` in that same runtime with the actual native
callback. Resolve the file relative to this installed skill; customer execution
requires no maintainer checkout. If script loading or the native callable bridge
is unavailable, report `host_capability_unavailable` and preserve the request.

The helper reads sequential pages at limit 100 in the same context, view and
category, following every cursor. It returns only `{result:{feedback:summary|null}}`.
It selects open, acknowledged, in_progress or reopened items by blocking, high,
medium, low severity, then oldest UTC creation instant and stable feedback ID.
This client selection policy supplies no server assignment or lifecycle authority.
Null means complete successful enumeration found no matching actionable item.

Propagate a failed, denied, cancelled or malformed page and cursor cycle as a
failure with no partial winner. Follow the connection skill's published recovery
when applicable. Create no feedback cache, credential transport, HTTP fallback,
retry loop or lifecycle mutation. Report only the selected summary or empty lane;
continue an authorized repair by reading that item's complete current discussion.
