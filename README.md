# Taoswap Wallet

The [Taoswap](https://taoswap.org) browser extension for Bittensor: a non-custodial Manifest V3
wallet for Chromium browsers, built with TypeScript and Preact and maintained by Kusanagi.

Install it from the [Chrome Web Store](https://chromewebstore.google.com/detail/taoswap-bittensor-wallet/ckhkfgfdoeancbmnnjicdcjjeoclamdc).

Taoswap Wallet carries on the open-source release of
[TAOApp Wallet](https://github.com/latent-to/wallet-tao-app) with Taoswap's design and services.
It is an independent fork; TAOApp does not endorse it.

The repository's original code is licensed under the [MIT License](LICENSE). Bundled code
and other third-party materials retain their own licenses; see
[Third-party notices](THIRD_PARTY_NOTICES.md). The MIT license grants no right to the Taoswap
or TAOApp names and logos.

## Features

- Software wallets, encrypted backups, passkey unlock, and account management.
- Ledger and Polkadot Vault signing, watch-only accounts, proxies, pure proxies, and multisigs.
- TAO transfers, staking, portfolio views, and pending operations.
- Per-origin dApp permissions and explicit signing approvals.
- Popup, side panel and full screen interfaces, custom RPC endpoints, and developer tools.

## Coming from TAOApp Wallet

In TAOApp Wallet, open **Settings → Backup & Restore → Backup Wallet** and save the encrypted
backup file (`.tawb`). In Taoswap Wallet, choose **Restore from Backup** and open that file with
its password: every account it holds comes back. A recovery phrase, a Ledger or a Polkadot Vault
account can also be added directly. Sites reach the wallet as `Taoswap` in `injectedWeb3`.

## Build and load locally

Use Node.js 22 from [`.node-version`](.node-version) and the committed Yarn 4.17.0 release.
A compatible Chromium browser is required; the manifest specifies Chrome 127 or newer.

```bash
git clone https://github.com/kusanagi-ventures/taoswap-wallet.git
cd taoswap-wallet
corepack enable
yarn install --immutable
yarn build:chromium
```

Open your browser's extensions page, enable Developer Mode, choose **Load unpacked**, and
select `dist/chromium`. Use a dedicated development profile and disposable accounts.
`yarn dev` rebuilds on changes; reload the extension after rebuilding background or manifest code.

The normal extension build uses the committed crypto WASM and glue. Rust is required only
when rebuilding those artifacts; see [crypto/README.md](crypto/README.md).

## Configuration and external services

No account credentials are required to compile the extension. It contacts the selected
Bittensor RPC node (the Opentensor Foundation's public node by default) and CoinGecko for
prices; links to accounts, extrinsics and blocks open on taoswap.org. MEV Shield transactions
are signed by the account itself or by a personal relay account: this build ships no external
relay service.

Change RPC endpoints through Settings → Network. Service URLs, permissions, and browser CSP
are defined in the source and manifest; changing a service may require coordinated edits.
See [development and hosting](docs/technical/development.md) before distributing a fork.
The [privacy policy](PRIVACY.md) and the [privacy notes](docs/privacy.md) describe local data and
external requests.

## Checks

```bash
yarn format:check
yarn lint
yarn test
yarn build
```

`yarn c` formats files and then runs lint, tests, and builds. `yarn c+` also runs E2E checks
that require Playwright Chromium and Docker. See the [E2E guide](tests/e2e/extension/STRATEGY.md)
and [dApp testbed](tests/e2e/extension/testbed/README.md).

To create a local extension archive, use `yarn package:chromium`. Packaging does not upload
or publish it to a browser store.

## Check the published extension

Anyone can check that the Chrome Web Store serves what this repository builds. In a checkout of the
version that your browser's extensions page shows:

```bash
yarn install --immutable
yarn store:verify
```

The command downloads the store's package, builds the checkout and names every file that differs. The
store adds its update server to the manifest and its signatures under `_metadata/`, nothing else.
`yarn store:verify <file>` checks a `.crx` or a `.zip` instead.

## Documentation

The `docs/` directory contains user guides and contributor documentation, built with VitePress:

```bash
yarn docs:dev
yarn docs:build
yarn docs:preview
```

The source documentation site has analytics disabled by default and no deployment account
configured. See [documentation hosting](docs/technical/development.md#documentation-hosting)
for your own domain and optional consent-based measurement.

## Project layout

| Path                                 | Purpose                                                     |
| ------------------------------------ | ----------------------------------------------------------- |
| `manifest/`                          | Browser extension manifest                                  |
| `src/background/`                    | MV3 service worker, wallet state, approvals, and signing    |
| `src/content-script/`, `src/inpage/` | Page bridge and injected provider                           |
| `src/domain/`                        | Account, vault, crypto, and signing logic                   |
| `src/platform/`, `src/shared/`       | Browser wrappers, shared types, messages, and constants     |
| `src/ui/`                            | Popup, side panel, tab, approval window, components, styles |
| `crypto/`                            | Rust wrapper and crypto artifact build sources              |
| `tests/e2e/`                         | Extension and chain integration test harnesses              |
| `docs/`                              | User guides and technical documentation                     |

## Contributing and security

Read [CONTRIBUTING.md](CONTRIBUTING.md) and the [technical documentation](docs/technical/index.md).
Report vulnerabilities privately as explained in [SECURITY.md](SECURITY.md). Never include
wallet secrets in issues or reports. Questions and feedback are welcome on
[Discord](https://discord.gg/kusanagi-ventures) or at contact@kusanagi.ventures.
