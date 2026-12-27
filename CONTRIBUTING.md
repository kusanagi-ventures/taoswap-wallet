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

## Read before changing code

- [Project invariants](docs/technical/project-invariants.md)
- [Architecture](docs/technical/architecture.md)
- [Signing](docs/technical/signing.md)
- For UI work: [Design system](docs/technical/design-system.md)
- Other relevant contracts in the [technical documentation](docs/technical/index.md)

Verify current behavior in the source and tests; for chain-dependent changes, verify the
relevant runtime metadata and Subtensor behavior. Reuse the existing architecture and shared
rules, and keep wallet secrets, local credentials, and generated test evidence out of source
control. For UI changes, trace the component, rendered classes, selectors, and tokens before
editing, check the affected themes and window contexts (popup, side panel, tab, approval windows),
and follow the shared i18n and error-presentation patterns.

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

The [CI workflow](.github/workflows/ci.yml) runs the four checks above, `yarn lint:e2e`, and the
browser specs that need no chain on every pull request, but neither the chain-dependent specs nor
the documentation checks.

Describe any failures or checks you could not run. UI changes should include the affected
window modes and screenshots. Mocked Ledger or QR tests do not establish hardware compatibility;
state when physical-device testing is still needed.

## Upstream

Taoswap Wallet is a fork of [TAOApp Wallet](https://github.com/latent-to/wallet-tao-app).
Fixes that are not specific to Taoswap are worth proposing there as well, so both wallets
benefit; Taoswap's names, links, services, and design stay in this repository.

## Licensing

Contributions to the repository's original code are made under the [MIT License](LICENSE).
Keep third-party licenses and notices with imported code or assets, and update
[Third-party notices](THIRD_PARTY_NOTICES.md) when adding or changing them.
