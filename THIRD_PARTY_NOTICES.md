# Third-party notices

The root [MIT license](LICENSE) covers TAOApp's original source and documentation,
including the `tao-wallet-crypto` wrapper. It does not relicense third-party
software, fonts, or artwork. Dependencies retain their own licenses. Names,
logos, and store badges identify their respective owners; the MIT license does
not grant trademark rights or imply endorsement.

Keep these notices and the relevant dependency license texts with distributions
that include those components. Installed JavaScript packages and their native
or compiled dependencies also retain their own notices. This document identifies
vendored material and notable dependencies; it is not a claim that every
component is MIT.

## Ecosystem icons

`src/ui/components/ecosystem/contours.ts` and the composed glyphs in that
directory derive from TAOApp Mobile's icon set, identified in the source as
commit `c9ccddcd9ae9a6a90d0839f19ccd6f21e7763505`. They include:

- [Feather 4.29.2](https://github.com/feathericons/feather/tree/v4.29.2), MIT,
  Copyright (c) 2013-2023 Cole Bemis.
- [Tabler Icons 3.24.0](https://github.com/tabler/tabler-icons/tree/v3.24.0), MIT,
  Copyright (c) 2020-2024 Paweł Kuna.

The original copyright and permission notices remain in the source and
[src/public/icons/TAOAPP-ECO-LICENSE.txt](src/public/icons/TAOAPP-ECO-LICENSE.txt).
The latter is included in the extension's public assets.

`src/ui/components/icons.tsx` also identifies its key-round variant as a
[Lucide](https://github.com/lucide-icons/lucide) design. The upstream
[ISC license and inherited Feather notices](LICENSES/Lucide-ISC.txt) are retained
separately. These source adaptations and compositions do not remove the
original notices.

## Fonts

The application installs Onest through `@fontsource-variable/onest` 5.3.0 and
JetBrains Mono through `@fontsource-variable/jetbrains-mono` 5.2.8. Both font
packages use the SIL Open Font License 1.1. Copies from the locked installed
packages are included here:

- [Onest OFL 1.1](LICENSES/Onest-OFL-1.1.txt).
- [JetBrains Mono OFL 1.1](LICENSES/JetBrains-Mono-OFL-1.1.txt).

The documentation bundles `docs/public/fonts/geist/Geist-Variable.woff2`.
Copyright 2024 The Geist Project Authors. Its
[OFL 1.1 notice](docs/public/fonts/geist/OFL.txt) is preserved beside the font.
Keep font notices when distributing these fonts; modifications remain subject
to the OFL rather than the project's MIT license.

## Bundled crypto WASM

`src/platform/subtensor-crypto/generated/wallet_crypto_bg.wasm` and its generated
JavaScript binding are committed build artifacts. Their
[provenance file](src/platform/subtensor-crypto/generated/provenance.json)
records the source revision and SHA-256 hashes. The original source release
includes artifacts built from:

- [Subtensor](https://github.com/RaoFoundation/subtensor/tree/d967d13588834f4f5aaa8ef4c8fc1a865d581462),
  revision `d967d13588834f4f5aaa8ef4c8fc1a865d581462`: the core SDK and hashed
  primitives are covered by the [upstream Apache-2.0 license](LICENSES/Subtensor-Apache-2.0.txt),
  Copyright 2026 Rao Foundation.
- [Polkadot SDK](https://github.com/RaoFoundation/polkadot-sdk/tree/cacb4310f20c7cac83eb3ccd8ed5a5ad4212608a),
  revision `cacb4310f20c7cac83eb3ccd8ed5a5ad4212608a`: all eleven primitive
  crates in this lockfile declare [Apache-2.0](LICENSES/Polkadot-SDK-Apache-2.0.txt).
- [Timelock](https://github.com/ideal-lab5/timelock/tree/5416406cfd32799e31e1795393d4916894de4468),
  revision `5416406cfd32799e31e1795393d4916894de4468`: `tle` declares
  [Apache-2.0](LICENSES/Timelock-Apache-2.0.txt).
- Subtensor's vendored `fips204` 0.4.6 and modified `w3f-bls` 0.1.3 declare
  MIT/Apache-2.0 alternatives; `subtensor-macros` declares MIT.

[LICENSES/Rust-Dependencies.txt](LICENSES/Rust-Dependencies.txt) collects
copyright and license notices for all 228 registry packages in
`crypto/Cargo.lock`, plus the pinned Git and vendored packages above. Registry
archives were checked against their lockfile checksums. Where a crate omitted
its notice, the recorded upstream revision or standard text for its declared
license is identified. This is deliberately a superset: build tools, tests,
and platform-specific dependencies in the lockfile are included even when they
are not linked into the browser WASM. Apache-2.0 may be selected for packages
that offer it as an alternative to GPL or MIT.

Only the first-party wrapper's license metadata is changed to MIT. Upstream
code and artifact bytes are not relicensed by that change. When rebuilding,
update the provenance and dependency notices together. See
[crypto/README.md](crypto/README.md) for the build and parity checks.

## Bundled Yarn tool

`.yarn/releases/yarn-4.17.0.cjs` is Yarn's released CLI, not TAOApp source.
Its [BSD-2-Clause license](LICENSES/Yarn-4.17.0-BSD.txt), Copyright (c)
2016-present Yarn Contributors, is preserved here. The CLI's embedded
third-party copyright and license banners are retained unchanged.

## Runtime and documentation dependencies

JavaScript dependencies are installed from `yarn.lock`.
[LICENSES/JavaScript-Dependencies.txt](LICENSES/JavaScript-Dependencies.txt)
collects the copyright, license, and NOTICE texts for 528 installed package/version
pairs, including runtime, documentation, test, and build dependencies. It is a
conservative superset of the extension's bundled packages. Extension and documentation builds
copy this notice set with the other licenses into their output; preserve it when
distributing compiled extension or documentation bundles.

The notices use installed package files, embedded README license sections, or
linked upstream releases and revisions where a package omits its license text.
The test helper `stackback` declares MIT but supplies no separate MIT copyright
notice; its declared author and embedded V8 BSD notice are retained without
inventing an attribution. Native tool packages installed only on other platforms
are outside this installed inventory and need their notices if redistributed.

These dependencies include Apache-2.0 packages such as the Polkadot utilities and
ZXing, CC-BY-4.0 browser support data in `caniuse-lite`, and CC0 Simple Icons
artwork whose owners retain trademark rights. The checked dependency metadata
contains no mandatory proprietary-only or GPL-only JavaScript package license;
this does not replace a review of a later dependency update.

## Third-party marks

The Google Chrome Web Store badge artwork in
`docs/public/google-web-store*.png` and the YouTube mark in
`docs/public/youtube.svg` are third-party branding, excluded from the TAOApp MIT
grant. Their owners' brand-use terms apply. Forks must use their own store
listing and must not imply endorsement by Google, YouTube, or TAOApp.
