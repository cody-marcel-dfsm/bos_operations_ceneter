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

A first-time private-input contract may be used only with actual authorized
credential custody and a verified app-only or host-private authenticated
submission capability. Its value goes directly to the declared write-only
submission operation outside model traffic; only its returned sanitized input
reference enters ordinary configuration calls. Preserve the original input
session and its exact reference. A status table, schema, printed button,
packaged helper or advertised MCP App resource proves neither a mounted
private-input control nor that transport. Never invent a native secret-entry
tool or create an input transaction to ask the user to fetch or enter a key.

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
