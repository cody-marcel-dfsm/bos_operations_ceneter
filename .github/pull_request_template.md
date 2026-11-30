## Summary

Describe the workflow, client adapter, or documentation change.

## Security

- [ ] No credentials, customer data, private endpoints, or local user paths.
- [ ] Authentication remains in a secure BOS-hosted flow.
- [ ] Tenant scope is resolved from authenticated BOS context.

## Validation

- [ ] The change carries its sealed Vitr specification under `specs/`, and `tools/vitr test` passes.
- [ ] `tools/vitr review` returned `APPROVED` for the committed change.
- [ ] Credential-free local `npm run release:check`
- [ ] Changed skills pass `quick_validate.py`
- [ ] For a Claude release, the version is declared once in each generated `plugin.json`
- [ ] For an organization-managed Claude release, automatic GitHub sync is enabled
