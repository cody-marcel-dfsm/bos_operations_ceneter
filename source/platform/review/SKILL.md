---
name: review
description: Review Business Operating System platform changes for architecture, tenant isolation, application neutrality, authentication context, PO/GO boundaries, provider scope, tests, migrations, and release readiness. Use for BOS code, package, MCP, plugin, runtime, or cross-application change review.
metadata:
  version: "0.0.18"
  requires: "{}"
---

# BOS Review

## Review order

1. Read the controlling architecture and change objective.
2. Inspect the actual diff and validation evidence.
3. Verify ownership across platform, app, client, router, PO, GO, provider, and
   package boundaries.
4. Trace authentication and tenant scope from entry through every side effect.
5. Verify canonical failure behavior for missing or ambiguous state.
6. Check application neutrality and specialization boundaries.
7. Review migration safety, idempotency, rollback, and user-data preservation.
8. Confirm tests cover positive, negative, and repeated-operation behavior.
9. Trace the complete current user journey and reject any dependency on a
   future product, future package composition, or anticipated growth.
10. Report actionable findings with exact file and line evidence.

## API and MCP discovery first

Confirm that a design states its discovered operations first: each operation's
name, input and output schema and admitting authority, published through MCP
discovery, before any UI the change adds or changes. Confirm that each UI
renders and calls those same operations that any client calls.

## Hard gates

- Private operations prove tenant, app, installation, role, and plugin scope.
- Mutations pass through PO orchestration.
- Persistence stays behind GO repositories.
- Clients render server-owned state without inventing app scope.
- Provider credentials and resources belong to the resolved tenant.
- BOS foundations contain no application-only repository assumptions.
- BOS owns the platform OAuth connection. Every dependent product declares BOS
  as a requirement and uses that connection without another login.
- The server evaluates subservice, installation, plugin, role, capability,
  provider, and tool scope for every private operation over the BOS-owned connection;
  the live dynamic tool surface itself grants no authority.
- Platform BOS operations use the BOS product connection; application
  operations use that connection with exact server-enforced application scope.
- Current-product completeness is proven from current components. Future
  products and anticipated growth do not satisfy a present requirement.
- Package builds and installs are deterministic and credential-free.

Return an approval only after all material findings are resolved.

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
