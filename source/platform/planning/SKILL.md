---
name: planning
description: Plan application-neutral Business Operating System changes, migrations, integrations, validation, and rollout work. Use for BOS platform architecture, shared runtime, tenant scope, plugin infrastructure, MCP capability, authentication-context, PO/GO boundary, or cross-application planning that must remain reusable across Lead Director, Subscription Director, Education Center, and future BOS apps.
metadata:
  version: "0.0.18"
  requires: "{}"
---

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
