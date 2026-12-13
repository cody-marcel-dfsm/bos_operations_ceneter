---
name: bos-workflow-orchestrator
description: Explain, compose, or operate governed deterministic workflows across the user's installed BOS service mesh, including ad hoc dynamic workflows created for the current objective. Use for multi-step or cross-service outcomes, custom journeys, requests to explain an organization's automation plugin, dependency resolution, approvals, recovery, and completion verification.
metadata:
  version: "0.0.30"
  requires: "{\"bos-app-discovery\":\"0.0.24\",\"bos-mcp-client\":\"0.0.21\",\"bos-visual-output\":\"0.0.22\"}"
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

# BOS Workflow Orchestrator

## Current-v1 registration for a discovered app

Use independently observed app contact and scoped description evidence from
`bos-app-discovery` for a new app with its own MCP. Pass their validated
`application` tuple to `buildJourneyRegistrationRequest` through the BOS-owned
adapter. Its public operation/version and complete v1 input/output contract remain
exactly those advertised; the request copies the discovered URI. Caller document
fields never choose authority, and the existing native BOSL app allowlist stays
unchanged. Use the actual host-authenticated HTTPS capability when required.

Preserve the returned request object for
`interpretJourneyResponse(response, {registrationRequest: request})` and carry it
into `runJourneyRecovery` when that helper is used. Supply the existing BOS
adapter as `adapter` and the service-timed wait as `wait`. Recovery invokes
`adapter.invokeStateAction` for each returned state action, fetching current
context inside that same adapter on every observation. It converts the actual
adapter `{status, body, headers}` response to the journey interpreter's
`{http_status, body, headers}` envelope and preserves the registration request
object. A descriptor-advertised
commercial admission error is handled before lifecycle state parsing. An actual
service-declared HTTP 403 access denial requests no login or automatic payment; an unavailable
entitlement HTTP 503 supplies only declared retryability and actual returned
Retry-After timing. Neither permits uncertain registration replay or fabricated
billing actions. BOS organization paid, qualifying-trial and prepared/lifecycle admission remain service-owned.
The client reports the returned denial and infers no eligibility or acquisition action.
Read [journey lifecycle](references/journey-lifecycle.md) for the
exact helper and recovery behavior.

Turn the user's authorized operational objective into a deterministic workflow
across the installed federated agentic service mesh. Resolve platform
dependencies, preserve required approvals, and return evidence for the work
that actually completed.

## Product boundary

BOS owns platform authentication and the shared host-managed connection.
Dependent products own their domain skills and requirements. Use the BOS
connection to discover and execute server-authorized operations with their
exact schemas and advertised API contracts. Preserve each operation's selected,
server-authorized application, organization, installation and role for every step.

Keep all routing application-neutral. Select applications, plugins, services,
and operations only from the current authenticated context and live discovery.
Pass only live-declared business arguments. Every call remains subject to
request-time server authorization of the identity and selected operation context.

## Described plugin journey explanations

When the user asks to explain an organization's automation plugin, explain the
workflow advertised by that installed plugin. Start with fresh `app.describe`,
then call `plugins.list` and copy the selected plugin's exact
`service.describe` input. Select the plugin from its current name, purpose, and
compact journey. For an automation-plugin explanation, select the top-level
plugin whose descriptor identifies the requested automation behavior. A
provider dependency, campaign operation, record-lifecycle graph, or similarly
named nested capability is never a substitute. If the requested plugin is
absent, report that exact discovery defect and stop the explanation path.
Treat provider readiness as separate from the workflow's described behavior.
For a validated `catalog_only` plugin, present its returned purpose, enablement,
configuration and readiness, and state that discovery publishes no workflow
graph for it. Keep the plugin visible. A separately discovered operation retains
its own execution contract and authority checks; catalog visibility supplies no
executable workflow.

Build the explain plan from the detailed Describe response. When Describe
returns `behavior`, treat its `entry`, ordered states, branch successors,
interfaces, and terminal outcomes as the primary automation workflow. This is
the authoritative explanation graph for event-driven plugins. A returned
`journey` is the composable executable plan for callable operations. Cover the
plugin's purpose and entry trigger, the customer's progression through the
automation, human touchpoints, automated steps, connected services, typed
inputs and outputs when present, node ownership, effects, approvals, success
outcomes, final failure outcomes, and bounded recovery. Domain skills may
contribute terminology, goals, constraints, and presentation; BOS Operations
Center owns the complete plan and composition.

Lead with an actual flowchart of the automation workflow from the plugin's
perspective, rendered through the installed `bos-visual-output` native renderer
selection: an advertised native inline visualization tool takes priority, and
Mermaid is allowed only with established host rendering support. Group
technical steps into the meaningful interfaces a customer or staff member
experiences, such as inbound lead capture, email or phone contact, calendar
scheduling, approval, and outcomes, only when current Describe evidence names
those interfaces or services. Preserve exact described
steps and ownership in concise labels or supporting detail. Follow the visual
with the explain plan in plain language.

For an event-driven automation behavior, begin the diagram at the described
trigger and end each branch at its described customer-facing outreach or
outcome. Render parallel automated call, text, and email branches when those
branches appear in `behavior`; do not replace them with the implementation
details of one delivery provider. Use current configuration or status only to
annotate a branch as enabled, disabled, or needing setup. Configuration never
changes the described topology.

An application record lifecycle graph is separate evidence. Do not substitute
the Lead Director state graph, shortest path, current record position, plugin
health summary, or campaign-status report for the described automation
workflow. Include record-state effects only as supporting steps when the
selected plugin's Describe contract declares them.

An explanation is read-only. Do not author, register, start, or advance BOSL
when the user only asks to explain the installed workflow. If the selected
plugin lacks both a behavior graph and a journey outside the declared
`catalog_only` presentation, identify that exact missing
Describe dependency. Do not select a different plugin to produce a plausible
graph and do not invent a workflow from generic CRM behavior.

## Agent-Driven Custom Journeys

First select a complete applicable focused workflow when one covers the
objective. Select ad hoc composition only when no complete fixed workflow
covers the objective or the user explicitly requests custom composition. In
that branch, treat an objective as an ad hoc dynamic workflow candidate when
it requires multiple dependent steps, spans skills or services, or needs
durable handoffs or recovery. The user does not need to say "BOSL", "custom
journey", or "workflow". Domain skills contribute goals,
constraints, evidence requirements, presentation, and client-owned work. Live
`service.describe.journey` and `api.contract.get` results contribute eligible
server-executable nodes. BOS Operations Center owns composition; BOS Service
owns the finite-state machine after registration.

When the user asks to create, run, resume, stop, explain, or inspect such a
multi-step journey, use the dedicated Agent-Driven Custom Journey branch. Read:

- [BOSL authoring](references/bosl-authoring.md) before planning or registering;
- [journey lifecycle](references/journey-lifecycle.md) before invoking any
  returned journey action;
- [structured client instructions](references/client-instructions.md) when BOS
  returns `awaiting_client` or `client_action_required`; and
- [the canonical walkthrough](references/canonical-walkthrough.md) only when
  the recent-meeting campaign sequence or its acceptance fixture is relevant.

Start with fresh `bos_get_context` and `bos_list_context_tools` for the selected
context, then resolve `app.describe` from that catalog. Read its exact BOSL
schema, language reference, and examples through the host resource reader when
available. For a host without resource reads, follow the existing registration
contract link and the [inline authoring path](references/bosl-authoring.md);
consume complete schemas and examples only where freshly advertised. Use
`plugins.list` and copy each required `service.describe` input exactly. Keep
accessibility and readiness separate.
Build a concise explain plan from the discovered contracts, author raw BOSL,
run the packaged local structural checks, and submit that same JSON document to
the discovered registration operation. For identity-v2 deterministic HTTP,
the BOS adapter attaches the current fresh opaque handle under the discovered
`X-BOS-Context-Handle` header without changing the raw document. When the
host supplies no authenticated HTTPS, use the freshly advertised native BOSL
execution tools defined in `bos-mcp-client`'s identity-context reference
(`lead-director.journeys.register` with `{document}`). The explain plan
remains client-side.

For the advertised `lead-director-journey-registration/v1`, validate registration
as `compiled: true`, `identity`, and `actions.start`; callback submissions also
return their discovered `callback_report`. Show its usage, limits and material
adjustments before invoking the explicit start. Invoke the returned signed POST `actions.start` with no caller
payload; the BOS transport frames it as exactly `{}` with JSON content type to begin
execution; registration itself runs no journey work. For compile failure, correct
the public findings before resubmitting. After start, follow only complete actions
returned by BOS. API v1 contains the complete compile, explicit start, and
lifecycle behavior; registration performs no implicit start. Consume its exact
freshly discovered `/api/v1/` route and full response schema. Capability
availability is independent of API version; the declared API version stays as
advertised and no client code increments it. The
customer-defined text `identity` is the sole public locator. The service owns
graph state, transition choice, server nodes, retries, receipts, reconciliation,
expiry, and idempotency. This branch never uses `bos_resume_operation`, creates
an idempotency or retry key, carries business data through `complete`, executes
an underlying server operation while `in_progress`, or constructs a lifecycle
route. Invoke every identity-v2 `start`, `complete`, `step`, `failed`, and
`state` action through the packaged context-binding adapter with the current
fresh opaque handle; keep the handle out of action payloads and dependent
products. Without host HTTPS, invoke each returned action by its exact href
through freshly advertised `lead-director.journeys.action` as
[journey lifecycle](references/journey-lifecycle.md) describes. Every HTTP
invocation requires the current context binding. For reconnection
recovery, invoke the sole exact returned `state` action and resume from its
authoritative response.

For callback bootstrap, standing workflows, organization-visible definitions,
role-specific controls or callback waits, read
[callback journeys](references/callback-journeys.md). Use the freshly discovered
v1 callback source and wait contracts. The existing journey runtime owns all
server progress, event capture and originating-author authority.

When planning failure handling, retries, parked waits or irreversible steps,
read [the journey failure model](references/journey-failure-model.md). Use the
discovered lifecycle and preserve receipt-based recovery and effect approvals.

## Workflow

1. Preserve the user's objective and requested outcome. Use `bos-mcp-client` to
   resolve and call `bos_get_context`, then match and validate the requested/default context.
2. Use current live tool and resource discovery on the BOS
   connection to identify the minimum services needed for the objective. Classify
   each dependency as ready, disabled, disconnected, awaiting authorization,
   unavailable, or outside the selected scope.
3. For an ordinary non-journey workflow, build a deterministic execution map containing the owning product, semantic
   operation, prerequisites, approval point, expected evidence, and recovery
   identity for every step. Preserve the Router-to-PO-to-GO boundary for every
   mutation.
4. Resolve platform prerequisites through current live-declared BOS operations.
   Apply `bos-mcp-client`'s recovery ownership guidance using the same host BOS
   binding and fresh scoped discovery. Keep authorized configuration repair
   with its implementing owner and continue independent actionable steps.
5. Obtain explicit user approval immediately before any setting, enablement, or
   connection mutation that was inferred or proposed. An unambiguous user
   instruction naming the exact target and value supplies approval for that
   bounded action. Preserve that authorization through recovery for the same
   target, value, and effects. Apply the mutation-safety contract from `bos-mcp-client`.
6. Refresh context and live discovery after a platform state change. Resolve
   each domain step through live BOS discovery, then invoke the exact advertised
   deterministic HTTPS method and path using the current schema and the
   connection's host-managed authorization. For identity-v2 HTTP execution,
   copy the advertised `X-BOS-Context-Handle` header name and attach the current
   opaque selected handle; add no client execution state. Without host HTTPS,
   use only the freshly advertised native BOSL execution tools for
   registration, returned journey actions and the graph export
   (`bos.graph_export.read` with `{}`). Treat MCP discovery as capability evidence and the API result as
   execution evidence.
7. For an ordinary non-journey operation, when authorization or configuration interrupts execution, preserve the
   server-issued continuation action. After the dependency becomes ready,
   refresh discovery and follow the exact returned action for the original
   semantic request. Supply no client operation identity, idempotency key,
   retry counter, or reconciliation decision.
8. Return an evidence-backed result that separates completed steps, pending
   steps, approvals, source observations, failures, and next actions. Claim
   completion only from structured operation success.

## Failure behavior

Stop the affected path when organization context, ownership, scope, current
schema, or authorization is missing or ambiguous. Preserve independently
completed work and the pending objective. A domain request whose owning product
is unavailable returns the exact readiness state and required product action.
An authorization denial remains terminal for that authority and never permits
route switching.

Keep credentials, tokens, raw authority identifiers, provider payloads, and
customer records out of plans, continuation envelopes, logs, and summaries.

For requested callback monitoring, follow-up or continuation in Codex or Claude,
read [native callback continuation](references/native-callback-continuation.md).
Use the actual current BOS native tools with the packaged protected queue helper
and finite current-conversation scheduling or active held reads. Begin with an
authenticated scoped cursor before arming a successor. Preserve pending work and
report exact unavailable host capabilities. For an existing incremental SSE host
adapter, read [journey notifications](references/journey-notifications.md).
Refetch authoritative state before delivering hints; signed lifecycle actions
retain their existing transport and authority.
