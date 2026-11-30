# Contributing

Contributions are welcome through issues and pull requests.

1. Keep canonical skills in `source/skills`.
2. Keep client-specific metadata in `clients`.
3. Never add credentials, customer data, private endpoints, or tenant-specific
   authorization material.
4. Propose the change with `tools/vitr propose <proposal>`; an approved proposal
   writes the sealed specification to `specs/`. Commit it with the change.
5. Run `tools/vitr test <spec>` and the credential-free local `npm run release:check`.
6. Run `tools/vitr review <spec>`. Repair every finding and review again until the
   verdict is `APPROVED`.
7. Describe behavioral and security effects in the pull request.

By contributing, you agree that your contribution is licensed under
Apache License 2.0.
