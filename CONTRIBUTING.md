# Contributing

Contributions are welcome. For substantial changes, open an issue describing the problem
and intended behavior so maintainers can discuss scope. Send sensitive security findings
through the private reporting channel in [SECURITY.md](SECURITY.md).

## Setup

Use Node.js from `.node-version`, enable Corepack, and install the committed dependencies:

```bash
corepack enable
yarn install --immutable
yarn build:chromium
```

Load `dist/chromium` in a dedicated Chromium development profile. Use disposable test accounts;
never use real wallet recovery material in tests, screenshots, logs, or issue reports.
Read [AGENTS.md](AGENTS.md) and the [technical contracts](docs/technical/index.md) before editing.

## Changes and verification

Keep pull requests focused. Explain the problem, resulting behavior, compatibility impact,
and validation. Update tests and public contracts with changes to signing, permissions,
serialization, recovery formats, or storage. Explain new dependencies and their licenses.

Run:

```bash
yarn format:check
yarn lint
yarn test
yarn build
```

`yarn c` runs formatting with writes before lint, tests, and builds. `yarn c+` adds browser
E2E checks, which need Playwright Chromium and Docker. Use the
[E2E guide](tests/e2e/extension/STRATEGY.md) for setup. Documentation changes should also be
checked with `yarn docs:build`; website code has separate `docs:typecheck`, `docs:test`, and
`docs:test:e2e` commands.

Describe any failures or checks you could not run. UI changes should include the affected
window modes and screenshots. Mocked Ledger or QR tests do not establish hardware compatibility;
state when physical-device testing is still needed.

## Licensing

Contributions to the repository's original code are made under the [MIT License](LICENSE).
Keep third-party licenses and notices with imported code or assets, and update
[Third-party notices](THIRD_PARTY_NOTICES.md) when adding or changing them.
