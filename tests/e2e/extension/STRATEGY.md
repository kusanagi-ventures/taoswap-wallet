# Extension E2E guide

The Playwright suite loads the built extension in a fresh Chromium profile. Browser-only
specs exercise real extension contexts; chain-dependent specs additionally start a Docker
Subtensor localnet. Use disposable accounts and local test funds only.

## Requirements and commands

Install repository dependencies, Playwright's Chromium browser, and any required platform
libraries. Start Docker before running chain-dependent specs:

```bash
yarn install --immutable
yarn playwright install chromium
yarn lint:e2e
yarn test:e2e:extension
```

`E2E_SKIP_LOCALNET=1` skips every spec that needs a chain, so the others run without Docker, as
in the [CI workflow](../../../.github/workflows/ci.yml).

Use `yarn test:e2e:extension:show` for a visible browser. For a focused spec, build once and
run Playwright directly:

```bash
yarn build:chromium
yarn playwright test --config playwright.config.ts \
  tests/e2e/extension/specs/dapp-signing.spec.ts --workers=1
```

Fixtures in `fixtures/` own the extension profile and localnet lifecycle. `testbed/` supplies
the [localhost dApp](testbed/README.md), wallet UI helpers, and approval helpers. Do not point
these tests at a production wallet profile or network.

## Configuration

| Variable                               | Purpose                                                                     |
| -------------------------------------- | --------------------------------------------------------------------------- |
| `E2E_SHOW_BROWSER`                     | Show Chromium rather than running headlessly                                |
| `E2E_WORKERS`                          | Parallel worker count; use one when debugging resource contention           |
| `LOCALNET_IMAGE_NAME`                  | Localnet image; defaults to `ghcr.io/raofoundation/subtensor-localnet:main` |
| `E2E_SKIP_LOCALNET`                    | Skip the specs that need a chain                                            |
| `E2E_SKIP_DOCKER_PULL`                 | Reuse an already available image                                            |
| `E2E_LOCALNET_RUN_ARGS`                | Extra localnet startup arguments                                            |
| `E2E_USE_EXISTING_LOCALNET`            | Opt into an existing disposable chain instead of an owned container         |
| `E2E_LOCALNET_WS`, `E2E_LOCALNET_HTTP` | Existing-chain endpoints when using that mode                               |
| `E2E_LOCALNET_SECONDARY_WS`            | Required when an existing-chain test needs a secondary endpoint             |

Inspect `fixtures/config.ts`, `fixtures/localnet.ts`, and `playwright.config.ts` for the exact
current defaults and limits. A mutable localnet image may change runtime capabilities; the
crypto acceptance suite checks its expected runtime explicitly.

## Coverage and limits

Existing specs cover onboarding, account lifecycle, encrypted backups and QR transfer,
network selection, permissions, dApp signing, direct transfers, proxies, multisigs, pending
operations, staking, view modes, and guided tours. The spec files are the coverage inventory;
a listed scenario is not a claim that it passed in your environment.

[Crypto-chain acceptance](testbed/new-crypto-chain.md) is a separate opt-in Vitest suite.
Mocked hardware paths do not establish physical Ledger or Polkadot Vault compatibility.
Browser tests and unit tests provide different evidence; report which ones actually ran.

## Adding or changing a test

- Reuse the `extension`, `localnet`, `chain`, `wallet`, `dapp`, and `approval` fixtures.
- Drive wallet decisions through the UI and inspect finalized chain state independently.
- For transactions, check the scoped dispatch result, relevant balance or stake changes,
  actual signer, nonce, fee payer, and final UI state. Outer success alone is insufficient.
- Wait for explicit UI state or block progress; do not use arbitrary sleeps as proof.
- Use a fresh profile and request chain fixtures only when the scenario requires them.
- Keep traces, screenshots, receipts, and browser profiles out of version control.
- Run changed specs in isolation, then the relevant suite. Record failures and environmental
  limitations without counting skipped or filtered cases as passes.
