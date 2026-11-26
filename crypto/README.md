# Browser crypto seam

`src/lib.rs` forwards to Subtensor's portable `bittensor-core`; it owns no
key derivation, authorization/message transcript, descriptor or extrinsic codec.
The eight SDK profile codes are separate from the authorization wire values.

Source: `RaoFoundation/subtensor`. By default, rebuilds use the exact source revision
recorded in `src/platform/subtensor-crypto/generated/provenance.json`, rather than
a moving branch head. The generated provenance records the resolved commit and artifact hashes.
Rust: `1.89.0` (the `1.89` rustup channel). wasm-bindgen CLI: `0.2.104`.
All transitive versions/revisions are recorded in `Cargo.lock`.

Install the toolchain/target declared in `rust-toolchain.toml` and
`cargo install wasm-bindgen-cli --version 0.2.104 --locked`, then run from the
repository root:

```sh
node scripts/build-crypto.mjs
node scripts/check-crypto-parity.mjs
```

`SUBTENSOR_SOURCE` can identify an existing local Git source cache. It is
cloned into ignored `crypto/upstream`; builds check out the pinned revision and reject
tracked or untracked modifications. Set `SUBTENSOR_REVISION` only for a deliberate SDK
upgrade. Review its dependency, runtime, authorization, and wire-format changes; refresh
`Cargo.lock` if necessary and rerun parity and relevant chain tests before accepting new artifacts.
`WASM_BINDGEN` can identify the pinned CLI binary. Rebuild flags remap local checkout and
Cargo cache paths in generated diagnostics; do not commit local source paths or build caches.

The normal extension build uses the committed generated glue/WASM and does
not need Rust or network access. `src/platform/subtensor-crypto/generated/provenance.json` records artifact hashes. Glue and WASM are static local extension assets loaded lazily through
the existing MV3 CSP (`wasm-unsafe-eval`); no remote executable code is used.
The loader shares initialization but never caches a derived key. SDK objects
are freed per request and owned recovery buffers are cleared on all paths.

`PreparedCryptoContext` is the handoff to `SoftwareSignerAdapter`. Its caller
must resolve finalized account/message authority and bind `assertActive` to
the vault session, network and account snapshot. This checkpoint does not
expose account creation, registration, message setup or UI actions.

The parity tool verifies native proofs in WASM and fresh WASM proofs natively
for all eight profiles, with generations above JS's safe-number range,
24-word mnemonic recovery and payload sizes 255/256/257. Its inputs are public
fixtures. `--update-fixtures` refreshes the committed native proof corpus.
The metadata fixture is intentionally synthetic; it is not live-chain proof.

`node scripts/check-crypto-parity.mjs --update-transactions` regenerates the
synthetic mortality-aware metadata and complete native transaction oracle
fixtures. The native SDK encodes and strictly decodes all eight profiles with
immortal/mortal eras, exact u64 nonce, call and proof. Vitest compares actual
adapter-returned bytes to those fixtures, fixing only signature randomness;
it does not require Rust in the normal extension test run.

The current SDK rejects arbitrary-message signing for all six PQ profiles. Only
hashed Sr25519/Ed25519 expose message proofs; transaction authorization and recovery
remain available for all eight profiles.
