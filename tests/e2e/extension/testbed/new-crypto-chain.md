# Pinned-chain crypto acceptance

This opt-in Vitest suite exercises production crypto WASM, authority resolution,
software adapters, PAPI signing/submission, scoped dispatch verification, recipient
builders and transfer quotes against a real owned localnet. It is not installed
extension or browser acceptance. Ordinary `yarn test` does not discover it.

Use the exact source/runtime described in `src/platform/subtensor-crypto/generated/provenance.json`
and the expected runtime-code hash in the test. The suite checks finalized `:code`
and activation before submitting. Missing capabilities fail the suite; none are
silently skipped. Only loopback ports 19944–19946 are accepted to avoid an unrelated
shared development chain on 9944/9945.

```sh
E2E_LOCALNET_WS=ws://127.0.0.1:19944 \
E2E_CRYPTO_RECEIPTS=/tmp/crypto-chain-receipts.json \
yarn vitest run --config vitest.crypto-chain.config.ts \
  tests/e2e/extension/testbed/new-crypto-chain.acceptance.ts --reporter=verbose \
  --reporter=json --outputFile=/tmp/crypto-chain-result.json
```

Public development signers fund randomly generated disposable test accounts.
Recovery is held in the test worker, never written to receipts. Setup serializes
shared dev-signer nonces. The eight direct signer tests may run concurrently
because each owns a different account and a different destination; other route
and lifecycle tests remain serial.

Receipts contain hashes, canonical finalized blocks, extrinsic indices, scoped
events and public balance/nonce/generation effects. A signature or outer success
alone is insufficient. Production verifiers determine nested dispatch outcomes.

Fresh classical registration accepts only a direct call or an exact
`batch_all([register, Balances/Subtensor followup])` in the pinned runtime
(`runtime/src/hashed_auth.rs`, `on_register`). Therefore
classical setup uses separate register+fund pairs. PQ setup can batch its
registrations and funding. A batch of several fresh classical registrations is
not a valid setup optimization.

The normal focused component suites provide the wider data-axis matrix:
`authority.test.ts`, `engine-versioned.test.ts`, `dispatch-outcome.test.ts`,
`prepared-transfer.test.ts`, `recipient-registration.test.ts` and
`message-authority.test.ts`. Their mocked chain fixtures are not live receipts.
Installed MV3/approval/restart/clipboard/QR behavior and package/runtime metrics
require separate related browser tests.

The `new-crypto-*` specs run on the same localnet image as every other E2E,
`ghcr.io/raofoundation/subtensor-localnet:main`. To reproduce them locally:

```sh
yarn playwright test tests/e2e/extension/specs/new-crypto-signing.spec.ts
```

Setup requires finalized HashedAccounts metadata, activates it with local Alice
sudo when needed, and verifies finalized activation before opening the wallet.
An incompatible runtime fails setup; the test is never skipped.

For the existing-localnet Playwright fixture, also set
`E2E_USE_EXISTING_LOCALNET=1`, `E2E_LOCALNET_HTTP`, and
`E2E_LOCALNET_SECONDARY_WS` when a secondary endpoint is needed. The fixture now
refuses to invent a secondary endpoint. A second validator of the same genesis
does not prove a network switch to a different chain.

## Independent race check

Use a separate receipts file for the sponsor/pending race:

```sh
E2E_LOCALNET_WS=ws://127.0.0.1:19944 \
E2E_CRYPTO_RECEIPTS=/tmp/crypto-sponsor-receipts.json \
yarn vitest run --config vitest.crypto-chain.config.ts \
  tests/e2e/extension/testbed/crypto-sponsor-race.acceptance.ts --reporter=verbose
```

Keep generated receipts and results outside the repository. Record the runtime and source
provenance with each run; old receipts do not establish behavior for a different runtime.
Do not run duplicate development-authority localnets on a shared discovery network.
A finalized result under a development node's sealing mode is not a consensus-security test.
