# Organization configuration through the existing BOS connection

Use this contract for an authorized organization setup or repair, including
provider connections and API keys held by BOS on the organization's behalf.
BOS owns configuration requirements, credential custody and lifecycle,
validation, receipts and authoritative recovery. The client discovers and
executes the exact supported contracts through its existing BOS MCP connection
and discovered APIs. Connected setup has one canonical path and no fallback.

## Discover the current contract

1. Preserve the pending request and its existing authorization. Refresh
   `bos_get_context` and match the requested or confirmed context. Reuse the
   same identity connection; every operation retains current organization,
   application, installation, role, capability, consent and provider checks.
   Restricted grants keep their existing ceilings. A status-only request reads
   state and authorizes no setup, enablement, issuance or rotation.
2. Read `bos_list_context_tools` for that exact context. Use suitable freshly
   advertised native configuration/control operations with their actual input
   schema and existing callable envelope. When discovery describes a
   deterministic HTTPS operation, use its exact method, URI, context binding
   and the actual existing authenticated BOS adapter. Description metadata
   alone establishes no native callable or host-authenticated transport.
3. Follow the current plugin inventory and complete server-returned service
   references through `plugins.list`, `service.describe` and
   `api.contract.get` when advertised. These are parts of the same discovery
   path. Inspect supported settings, connection, managed-source, provisioning,
   verification and state/continuation contracts even when a provider is
   unconfigured. A missing top-level tool is no reason to ask for another
   login, a package update, or manual setup. Never convert an unadvertised
   semantic name into `tool_name`, construct an endpoint, or select another
   organization or role to bypass a denial.
4. Separate actual operation availability, current authority, provider
   readiness and host execution capability. If discovery exposes no supported
   configuration action, retain that exact missing capability and the pending
   request. An implementation agent repairs the owning service/client seam;
   customer runtime skills describe the factual incomplete state. Continue
   independently authorized ready work whose contract has no such dependency.

## One complete connection contract

Every setup entry and caller uses the same current discovered connection
method. When advertised as `bos_begin_plugin_service_connection`, its native
name, semantic identity and deterministic HTTPS contact describe that one
method. Its body contains only the exact returned `plugin_ref` and
`service_ref`; the selected-context transport supplies authority. Consume the
one current closed `{result: ...}` response and its declared status,
requirements and actions. Do not accept a superseded output variant or route a
missing field through another connection implementation.

Managed credential dependencies and genuine OAuth dependencies continue
through their exact current returned actions and the same original recovery
reference. OAuth's actual issuer consent and declared status/resume actions
retain real grant authority; the client never parses a URL to recover a token
or creates a separate browser authorization/completion lifecycle. API-key
values use reference-only completion and actual private submission. The
superseded raw-field credential setter supplies no callable or required tool.

A replacement is complete after every instruction entry, executable caller,
result consumer, runtime manifest and acceptance fixture uses the canonical
method and the superseded implementation/shape is removed. Merely labeling an
old path as legacy or compatibility does not complete that migration. Keep
negative-refusal fixtures and historical audit evidence as evidence, rather
than executable alternate setup paths.

## Configure managed credentials without exposing values

Use the current returned actions and their declared effects. Within the user's
existing setup authorization, use an eligible server-owned managed source or
real supported issuer/provisioning action before requiring a new credential.
BOS must establish the source's current organization, installation, plugin,
purpose and provenance; the client never invents these from a name, another
organization, an environment variable, or an old example. Preserve healthy
bindings. Existing authority never implies permission to rotate a credential.

Keep model-facing requests and results reference-only. A server-returned
source, dependency, credential-input or operation reference is opaque custody,
not a credential value or authority. Values stay in the authorized issuer,
BOS-managed storage or the actual declared private submission transport.
Never request, extract, paste, upload, log or place a key in model arguments,
results, chat/transcripts, client files, local settings, caches or packages.

### Verified private desktop input

Use this procedure only for explicitly authorized setup. A read-only request
ends with status. Revalidate the selected context, service, role, installation,
consent and connection action. Keep the original dependency from that action.
Prefer an eligible managed source or supported issuer. Preserve real OAuth
consent. When private input is required, apply all of the following checks.

**Host support today.** This package has no verified pre-creation host
interface for ChatGPT/Codex Desktop, Claude Desktop, Copilot, Gemini or Muse.
For each of these hosts, first-time private input is unsupported unless its
active native integration actually supplies both authoritative signals below.
Without them stop before creating an input. This applies even to custom
marketplace installs. A signed-in account, package manifest, marketplace
label or user-provided assertion grants no capability.

- The host's trusted installation registry must identify this installed
  product as private, bound to the active deployment and same BOS connector.
- The host's authenticated connection manager must attest protected MCP App
  rendering and private tool dispatch for that installation on the current
  connection, client, grant and selected context. Any unobservable binding
  makes the host unsupported. These are evidence requirements for future
  integrations. No callable host interface is assumed or invented here.

Use the current authenticated MCP `initialize` request for the same
connection, as exposed by its trusted host connection manager. Require
`params.capabilities.extensions["io.modelcontextprotocol/ui"].mimeTypes`
to include `text/html;profile=mcp-app`. This negotiated declaration proves
only rendering support. Require independent host privacy assurance and
authenticated app-only dispatch, plus BOS enrollment and grant checks.
If the live negotiation is hidden, absent, stale or from another connection,
stop before creation. Never initiate a second handshake to obtain it.

1. Require current BOS confirmation of an enrolled private deployment and
   grant for this connection. Both direct MCP `tools/list` and the same
   context's `bos_list_context_tools` must advertise
   `bos_create_provider_credential_input` with `_meta.ui.resourceUri` exactly
   `ui://bos/provider-credential-input.html`. Require independent evidence from
   the active host that it can mount this protected MCP App and authenticate
   app-only submission on this connection. Metadata alone cannot prove that.
   A public directory, ordinary OAuth alone, a generic tool card, an absent
   host capability or stale or mismatched evidence leaves setup incomplete.
   Stop before creation and identify the missing capability.
2. Invoke the direct creation tool once with the selected `context_handle`
   and original `dependency_token`. Validate the closed `awaiting_input`
   receipt including `operation_ref`, `submission_ref`, unexpired `expires_at`,
   matching write-only `secure_input` descriptor and read-only `state_action`
   for that operation. Keep these references private to this request.
   Never recreate input after an uncertain result.
3. Only the mounted BOS view consumes `_meta["bos/privateInput"]`. The host
   and view must bind the original trusted interaction, context, operation,
   submission, provider, scope, profile and expiry. Only a deliberate user
   action there invokes app-only `bos_submit_provider_credential_input`
   through the authenticated host outside model traffic. Never call it from
   the model or `bos_execute`. A printed label, resource listing or another
   session cannot stand in for the view. If it fails to mount, report
   incomplete setup and retain the original status action. Never ask for a
   key or create an input transaction to direct someone to fetch a key.
4. Use the original declared `bos_get_provider_configuration_status` with
   its exact `operation_ref` at the indicated time. For `awaiting_input`
   keep the same private interaction. For `pending`, `uncertain` or lost
   results, observe only the original declared read-only status. Without
   that action report the missing recovery capability. Never replay a
   mutation. Follow a safe `bos_resume_provider_configuration` only when
   fresh authoritative status explicitly offers that exact original resume.
   Stop on failed, expired, denied, foreign or malformed results. Preserve
   independent work and report the unmet requirement without private data.
5. For matching `input_ready` only, require a fresh, authorized closed
   reference-only `bos_set_provider_credential` schema. Its business inputs
   must be exactly the original `dependency_token`, the same operation's
   `credential_input_ref` and `configuration_authority_confirmed: true`
   backed by actual configuration authority. The host binds the same
   selected context. Raw-field, extra-field or mismatched setters receive
   no references or values. This conditional tool is never a universal
   runtime prerequisite. For `committed`, validate the terminal receipt,
   refresh context and service inventory, and report configuration,
   provider read verification and business write evidence separately.

#### Admission and result checks for this interaction

- **Enrollment evidence.** Use only fresh authenticated catalogs received
  directly from BOS on the existing private installation. BOS conditionally
  advertises the exact URI above after validating the enrolled deployment,
  OAuth client and active grant. BOS alone checks enrollment and the authenticated deployment channel.
  Use the actual host installation source and active connection details to
  exclude public distribution. There is no separate enrollment lookup for
  the model. Bind discovery to the newly selected organization, application,
  installation, role and context. An unknown installation source, conflicting
  distribution, contradictory discovery, new grant,
  reconnect, context change, changed capability or expiry invalidates admission.
  Discard stale evidence and rediscover before any further authorized action.
  Never substitute a cached descriptor, user assertion or tool result text.
- **Host evidence.** Require the host's live, trusted MCP Apps capability
  negotiation for the same server connection, including protected resource
  rendering and authenticated app-only tool calls. Use the existing host's
  trusted connection capability report, never a server-authored assertion of
  host capability. There is no universal model-visible host attestation API.
  If the host cannot attest to these capabilities, stop. After creation require actual host confirmation
  of that resource's isolated mount for this invocation and its authenticated
  tool bridge. Only the view checks the private envelope against the original
  interaction, including the BOS dependency digest, scope, operation,
  submission, provider, input profile and expiry. Never ask the model to
  inspect UI-only metadata. Reject substituted frames or stale interactions.
  In the mounted app, BOS checks the actual `ui/initialize` reply against the
  original request ID and version `2026-01-26`, `hostCapabilities.serverTools`,
  populated `hostInfo.name` and `hostInfo.version`, and
  `hostContext.toolInfo.tool.name` equal to the original creation tool.
  Require the complete host tool input to match the context and SHA-256
  dependency binding in BOS private metadata before a trusted gesture.
  This post-mount check cannot establish pre-creation eligibility.
- **Closed results.** Validate the full successful native structured result
  against the current closed output schema for the precise operation and
  selected context. Reject errors, unexpected properties, missing required
  fields, ambiguous variants, invalid reference formats or conflicting values.
  The fresh creation variant contains exactly status, operation_ref,
  submission_ref, expires_at, state_action and secure_input. Its descriptor
  must resolve under declared defaults to POST
  `/api/v1/plugin-configuration/provider/input/submit`,
  `X-BOS-Context-Handle`, app-only visibility, the private tool above,
  secret_field `secret_value`, fields `submission_ref` and `secret_value`
  only, and the admitted profile with encoding and value_schema. These are
  view constraints, never a model submission recipe. A returned status
  variant follows the same original status validation below.
- **Provenance.** Validate status, operation_ref, phase, expires_at,
  credential_input_ref, state_action, resume_action, requirements and
  connection, permitting only declared optional submission_ref and
  secure_input. Every action must name its exact declared tool and carry
  only the original operation_ref in its arguments. Require the same
  authenticated operation and unchanged future expiry before continuing.
  An awaiting input must retain the original submission and descriptor.
  Accept input_ready only from BOS status for the same creation linked to
  the original dependency, with null submission_ref and secure_input,
  a valid credential_input_ref and no contradictory requirement. Never
  combine references from separate operations. In request-local memory bind
  the exact context and dependency arguments to their authenticated creation
  response by host request ID. Associate its operation and submission only
  with that request. Require the response to the corresponding state action
  via the same authenticated connection and host request correlation. The
  returned operation links back to the original dependency through this
  record. If that record is unavailable, leave setup incomplete. The model
  never reconstructs provenance from opaque strings. Require both fresh setter
  schemas to be closed with every business field required, string references
  matching the advertised patterns and literal true for confirmation.
  Only the direct wrapper adds the required context_handle. Never infer
  authority from an input receipt or switch references following a mismatch.

[Reference consistency checks](../scripts/private-input-checks.mjs) specify
the comparisons for the private path after closed schema validation and
resolution of declared defaults. They check matching advertisements, creation
and descriptor shape, original ready-state provenance and both setter schemas.
A failed check stops completion. These comparisons cannot prove host support,
authenticate a response or grant permission. Keep live values inside the
original authenticated client. Never move them to a file, shell or chat.

Use only a real issuer action supported by the returned contract and actual
grants. No eligible source, no issuer authority, or an unavailable private
transport remains a precise incomplete setup result. It creates no browser,
provider-dashboard, cloud-console, file-dialog, plaintext conversational-secret
or manual-entry handoff. Do not offer a second configuration path or claim that
a missing third-party issuance capability can mint a key. Configuration owns
no generic provider proxy, privilege elevation, foreign credential reuse,
automatic rotation or hidden business-write probe.

## Business-read prerequisites remain read-only errors

Use only the actual advertised closed error/requirement contract with current
source, context and action provenance. A generic success/object schema, an
error bit or a URL is no configuration-error declaration. Keep the business
error or partial-result fact intact; schema validity never proves that an
unavailable provider completed business work. A read prerequisite creates no
connection, issuer, input, binding or configuration session. Any offered
inventory action must be the actual same-context advertised read with its
exact closed arguments; it grants no setup write authority.

Expose only the schema-admitted public requirement and permitted action after
checking the whole native/HTTP envelope and its scope. Unknown fields,
identity extras, supplier text and business records stay out of replies,
observations, documents and downstream reasoning. An absent error/action
contract remains unverified or unsupported, with no alternate parser or
credential-collector interpretation. Authorized setup follows the canonical
connection contract separately when its current authority is established.

## Preserve custody through uncertain results

Retain the original dependency, input, source and operation references across
transport loss or uncertain issuance, staging and configuration. Invoke only
the exact returned read-only status action at its declared time. Observing
state has no mutation effect. Continue only through an explicitly supported
safe action for that same original operation after current authority checks;
never replay an uncertain effect, create a fresh attempt, replace the original
input, or construct a retry/reconciliation action. Explicit revoked or foreign
source authority remains denied.

Validate actual sanitized terminal receipts and refresh current configuration
and readiness. A discovered operation is not configured state, stored
credentials are not a successful provider verification, and read verification
is not proof of write capability. Any separately requested business write
uses its own declared authority and receipt. A settings/credential receipt
never claims contact capture, account creation or other business effects.

## Identity and genuine provider consent

Initial BOS identity sign-in and a provider's actual required consent retain
their supported host-owned authority flows. Invoke the exact server-returned
consent action only when its current contract requires that interaction.
Provider OAuth consent is distinct from connected API-key configuration.
Existing setup authorization covers routine supported configuration actions;
keep any explicit consent or confirmation required by their actual contracts.

A successful `bos_get_context` or authenticated provider call proves that the
BOS grant is already valid for that request. Provider recovery never requires
a second product MCP browser session. If a provider action instead offers
product MCP sign-in, never click, follow, launch or restart product
authentication. Preserve the original transaction, observe its exact status
action once when supplied, and report `provider_recovery_identity_boundary`
if that boundary remains broken. Resume the original request after verified
recovery without asking the user to resubmit it.
