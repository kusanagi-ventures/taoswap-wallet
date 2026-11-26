# Contributor and agent guide

TAOApp Wallet is a Manifest V3 browser extension for Bittensor/Subtensor. This file records
repository conventions for both human contributors and coding assistants.

## Read before changing code

- [Project invariants](docs/technical/project-invariants.md)
- [Architecture](docs/technical/architecture.md)
- [Signing](docs/technical/signing.md)
- For UI work: [Design system](docs/technical/design-system.md)
- Other relevant contracts in the [technical documentation](docs/technical/index.md)

## Working conventions

Use explicit task requirements to define scope. Verify current behavior in the source and
tests; for chain-dependent changes, verify relevant runtime metadata and Subtensor behavior.
Do not treat historical documentation or examples from another project as proof of behavior.

Reuse the existing architecture and shared rules. Keep each change focused, protect unrelated
work, and update public contracts alongside changes to APIs, formats, signing, or storage.
Keep wallet secrets, local credentials, and generated test evidence out of source control.

For UI changes, trace the component, rendered classes, selectors, and tokens before editing.
Check affected themes and window contexts, including popup, side panel, and approval windows.
Follow the shared i18n and error-presentation patterns.

## Checks

Use Node.js from `.node-version` and the committed Yarn version. See
[CONTRIBUTING.md](CONTRIBUTING.md) for setup and checks.

- `yarn format:check`: formatting without modifying files.
- `yarn lint`: TypeScript checks.
- `yarn test`: unit and integration tests.
- `yarn build`: extension build.
- `yarn c`: formats files, then runs lint, tests, and builds.
- `yarn c+`: additionally typechecks and runs browser E2E tests; requires browser and Docker setup.

Run focused checks while working, and the relevant aggregate checks before delivery. State
what was actually tested and any remaining limitations. Documentation builds and browser or
hardware checks are separate from unit-test success.
