---
title: 'Development and hosting'
description: 'Build the extension, run checks, and configure an independent documentation deployment.'
---

# Development and hosting

## Extension development

Use Node.js 22 from `.node-version` and the Yarn release committed under `.yarn/releases/`.
Enable Corepack, run `yarn install --immutable`, then `yarn build:chromium`. Load
`dist/chromium` as an unpacked extension in a dedicated Chromium profile.

`yarn dev` watches source files. Reload the extension when changing the service worker,
manifest, or injected provider, and reload connected dApp pages when their injected code
needs updating. The [dApp testbed](https://github.com/kusanagi-ventures/taoswap-wallet/blob/HEAD/tests/e2e/extension/testbed/README.md) provides
local provider requests and submission controls.

The manifest, content script, inpage provider, background worker, and UI have distinct
execution contexts. See [architecture](architecture.md), [message protocol](message-protocol.md),
and [signing](signing.md) before changing their boundaries.

No private API credentials are needed to build. Public RPC and data-service endpoints are
configured in the code and manifest; selected RPC endpoints can be changed in wallet Settings.
If you replace a service, check its URL constants, host permissions, CSP, data contract,
and any origin validation together. Browser-visible build values cannot hide secrets.

The ordinary build uses checked-in generated crypto assets. Rebuilding them requires the
Rust/wasm-bindgen toolchain in [crypto/README.md](https://github.com/kusanagi-ventures/taoswap-wallet/blob/HEAD/crypto/README.md), compatible upstream
source, provenance updates, and parity checks. Do not treat a successful JavaScript build
as evidence that regenerated crypto artifacts are compatible.

## Verification

`yarn lint`, `yarn test`, and `yarn build` cover TypeScript, unit/integration tests, and extension
bundling. `yarn format:check` is read-only; `yarn c` runs formatting with writes before the
other checks. Browser and localnet integration require the tools in the
[E2E guide](https://github.com/kusanagi-ventures/taoswap-wallet/blob/HEAD/tests/e2e/extension/STRATEGY.md). Hardware signing requires device checks.

GitHub runs these checks, `yarn lint:e2e`, and the browser specs that need no chain on every pull
request and each push to `dev` and `main`. Chain-dependent specs and documentation checks run
locally.

## Documentation hosting

Run `yarn docs:dev` locally or `yarn docs:build` to generate `docs/.vitepress/dist`.
The build includes an SEO verification step. Deploy that output using hosting you control;
no deployment workflow or credentials are supplied by this source release.

Configure the following build-time environment values in your shell or your own hosting
build settings. They are public configuration, not extension credentials:

| Variable                          | Purpose                                                                                              |
| --------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `DOCS_SITE_ORIGIN`                | Your HTTPS origin for canonical URLs, sitemap, and SEO; defaults to `https://wallet.example.invalid` |
| `VITE_DOCS_GOOGLE_ADS_ID`         | Optional Google Ads measurement ID for your account (`AW-...`)                                       |
| `VITE_DOCS_X_PIXEL_ID`            | Optional X pixel ID for your account                                                                 |
| `VITE_DOCS_X_CONVERSION_EVENT_ID` | Optional X conversion event ID for your account                                                      |
| `VITE_DOCS_EXTENSION_STORE_URL`   | Optional listing URL for your own published extension                                                |

Set the real `DOCS_SITE_ORIGIN` before publishing. Without a store URL, the homepage links to
the onboarding guide instead of a browser-store listing. Analytics are disabled by default. Without
provider IDs, no consent banner or tracker requests are enabled. If you configure measurement,
the website still requires the visitor's consent before loading optional providers. Review
[privacy notes](../privacy.md) and provide a policy matching your deployment.

The example Wrangler configuration uses a placeholder project name. Change it to your own
project before using Cloudflare, and authenticate with your own deployment credentials.
Do not commit account tokens or claim the official domain for a fork.

## Distributing a fork

Taoswap Wallet is itself an independent project based on TAOApp Wallet's open-source release
([latent-to/wallet-tao-app](https://github.com/latent-to/wallet-tao-app), MIT). The MIT license's
copyright and permission notice travels with every copy.

Replace the extension name, icons, publisher links, store links, and documentation origin
as appropriate. Review manifest identity, provider metadata, host permissions, update behavior,
and service URLs together; an MIT source license does not configure a store publisher or
transfer control of the official domains and hosting accounts.

`yarn package:chromium` creates a local ZIP after checks and a build. It does not submit to a
browser store. Configure your own release process and store listing, preserving applicable
third-party licenses and notices.
