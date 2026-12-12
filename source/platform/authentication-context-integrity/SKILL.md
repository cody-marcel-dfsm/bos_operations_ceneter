---
name: authentication-context-integrity
description: Preserve BOS authentication and execution context across login, app selection, organization selection, role selection, installed-app resolution, MCP calls, plugin configuration, provider authorization, sessions, and background work. Use for application-neutral auth, selector, OAuth, credential, tenant-scope design and review, and automatic authentication handoffs from dependent plugins.
metadata:
  version: "0.0.22"
  requires: "{}"
---


Apply the current [identity-context contract](../bos-mcp-client/references/identity-context.md)
for fresh authorized-context selection and confirmed defaults through the same
BOS connection. This setup uses the canonical current method; existing grants
retain their exact ceilings within that enforcement.
# BOS Authentication Context Integrity

## Canonical context

Treat authenticated actor, tenant, organization, application, installation,
actor role, plugin, plugin execution role, provider credential, and customer
configuration as distinct validated dimensions.

## Workflow

1. Inspect the current entry, session, selector, and credential path.
2. Separate observed behavior from the intended platform contract.
3. Trace every context field from authenticated input to side effect.
4. Resolve installed-app and plugin scope from canonical records.
5. Derive plugin execution role from installed-app plugin metadata.
6. Resolve credentials by organization, installation, plugin, and credential
   name.
7. Fail closed when canonical scope or grant provenance is incomplete.
8. Add negative tests for actor-supplied authority, cross-tenant access,
   fallback credentials, and ambiguous context.

## Invariants

- User role authorizes the actor; plugin `run_as_role` governs execution.
- One OAuth identity login or identity API key authenticates the BOS user.
  Reuse one host-owned BOS plugin connection across all logical sessions,
  conversations, tasks, subagents, and dependent products for that identity.
  A new session or MCP initialization never requires another grant by itself.
  The host owns physical transport multiplexing and coordinated identity refresh;
  separate hosts and identities retain independent credential custody.
  Current server-authorized contexts expose that identity's eligible organizations,
  applications, installations and assigned roles. Explicit requests or confirmed
  plugin defaults select one fresh context per operation; business request values
  never create authority. Existing restricted grants retain their original limits.
- Customer configuration supplies context and never supplies authority.
- Provider credentials remain scoped to their installed app and plugin.
- Selecting another authorized context reuses the same identity connection.
  Genuine OAuth reauthorization or identity-key recovery preserves application
  configuration and follows the existing credential-specific lifecycle.
- BOS owns the host-managed platform connection and native authentication.
  Dependent products declare BOS as a dependency and supply application skills.
  Every discovery and execution request revalidates the selected operation
  organization, application, installation, role, capability and provider scope.
  Platform transport ownership grants no cross-application authority.
- Use live-discovered operations and exact schemas on the BOS connection.
  The BOS client matches safe requested/default labels to fresh returned contexts
  and uses the returned opaque handle at the advertised context boundary. Business
  arguments carry no raw authority selector. Each context requires current server
  authorization through the same identity connection; restricted grants keep their limits.
- Background jobs carry the same validated scope as interactive operations.
- The agent delegates MCP transport and session recovery to the existing host
  connection. On a closed stream or session, the host reuses its current
  credential at the configured endpoint; the agent refreshes an invalidated catalog
  and revalidates context. It then follows only an exact host- or
  service-returned continuation action and its declared timing. When none is
  available, it preserves the interrupted request and reports the exact failed
  operation without resubmitting it. It never delegates reconnection to the
  user.
- HTTP 429/503 stops the current attempt with its `Retry-After` gate intact.
  Session startup, transport closure, and rate limits never initiate OAuth login,
  client registration, a replacement grant, or a connection reload on their own.
- Expose BOS as a remote HTTPS Streamable HTTP MCP server. Claude and
  ChatGPT/Codex marketplace plugins both declare `mcpServers: "./.mcp.json"`
  and ship the immutable resource URL in their own package-owned `.mcp.json`,
  preserving a persistent native **Authenticate**/**Connect** control on the
  plugin itself and containing no `.app.json`. OAuth-capable GitHub Copilot
  and Gemini declare the same immutable resource URL through their own
  generated adapters. Every runtime host
  uses its supported BOS identity proof. OAuth-capable hosts use OAuth 2.1
  with discovery, consent, secure token storage and refresh. Muse currently uses
  its user-issued identity API key in private host credential configuration,
  with the same authorized app/org/role discovery. Package files and skill
  conversations never collect, store or expose a BOS key. Dependent product packages declare their
  BOS requirement without another MCP authentication binding. Every
  secured call fails closed when authorization is
  absent, invalid, expired, revoked, or scoped to another resource.
- Register the BOS package's immutable platform MCP endpoint and verify the
  server-returned context. Never discover, prompt for, repair, or materialize
  the route from an `installed_app_id`, customer setting, or subservice
  package. For Claude and ChatGPT/Codex alike, package exactly one `.mcp.json`
  declaration for the product resource and no `.app.json`, and complete
  authorization through the plugin's own native action.
  In generated plugin packages, never add `bearer_token_env_var`, literal
  authorization headers, a key value or a plugin key field. Muse's user-owned
  private credential configuration remains outside generated package contents. The server derives actor, tenant, organization, installation,
  role, plugin, and capability scope from validated identity proof and current
  selected-context authorization; client
  prompts and tool arguments never supply those authority dimensions.
- Before consent, the protected MCP resource returns only its HTTP 401
  `WWW-Authenticate` resource-metadata challenge. After a valid BOS token proves
  access, dynamically resolve the authenticated scope's domain-specific MCP
  services and current tooling. Re-evaluate tenant, role, plugin, capability,
  tool, and provider authority when the selected `tools/call` executes,
  including for administrative operations.
- Keep provider authorization scoped to its organization, installation, and
  plugin. Missing provider readiness affects only server-evaluated operations
  that require that provider; it never creates another BOS authentication
  boundary or removes unrelated subservice capabilities.
- When a domain call returns `provider_authorization_required`, automatically complete
  the provider-specific recovery flow in the active request, verify it, and
  resume the original operation at most once. Never send the user to settings
  to discover or manually register a provider connection.
- For OAuth providers, open the server-returned authorization URL, let the
  customer sign in directly with the provider, and poll the BOS transaction.
- For API-key providers, apply
  [organization configuration](../bos-mcp-client/references/organization-configuration.md)
  through the same authenticated BOS MCP/API connection. Discover eligible
  managed sources, real supported issuer actions, reference-only private input
  and exact status/continuation actions. BOS owns validation and encrypted
  credential persistence. Values never enter model traffic or client files;
  private submission requires actual protected host capability.
- A successful authenticated BOS context or provider-connection call proves the
  BOS grant is valid for its recovery transaction. If provider recovery instead
  offers product MCP sign-in, never click, follow, launch or restart product
  authentication. Preserve the original transaction, observe its exact status
  action once when supplied, and classify the result as
  `provider_recovery_identity_boundary` if that boundary remains broken.
- Calimatic and every other API-key provider use this same discovered
  configuration contract. Missing source, issuer authority or private transport
  remains a precise incomplete capability, with no browser collector, Settings,
  file or manual-secret fallback. Preserve original custody through uncertain
  effects and resume the pending operation only after verified recovery.

## External dependent-product authentication handoff

Use the stable `bos.authentication-handoff/v1` contract in
[external dependent-product authentication handoff](../bos-mcp-client/references/external-product-authentication-handoff.md)
when a separately installed product that requires BOS encounters an
authentication or MCP-session condition.

The dependent product recognizes the condition and delegates automatically to
the installed BOS plugin. BOS owns the shared host-managed connection.
BOS receives only the exact protected resource, a structured authentication or
MCP-session condition, and optional host-native correlation. It
  coordinates authentication bootstrap or recovery for the dependent
  BOS connection, then returns a typed readiness result. It never receives the
caller's product identity, domain operation, continuation, retry, reconciliation,
cache, or presentation state, and it never receives or transfers a token.

After the readiness result, the caller owns connection and discovery refresh,
approval, cache, semantic continuation, and presentation. BOS Service owns API
idempotency, bounded execution retry, and uncertain-outcome reconciliation; the
caller follows only exact service-returned actions and supplies no execution
state. A native consent surface may still require the user's direct interaction;
BOS coordinates that host surface and reports its readiness state without
accepting the caller's pending operation.
