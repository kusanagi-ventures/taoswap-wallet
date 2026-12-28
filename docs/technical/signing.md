---
title: 'Signing implementation'
description: 'Understand signer adapters, proxy and multisig wrapping, authority checks, and verified submission outcomes.'
---

# Signing

This document explains how signing works inside the extension: adapters, wrapping rules, and timeouts. The dApp-visible API is summarized in [dApp integration](dapp-integration.md).

## Runtime metadata

A runtime's metadata enters the wallet through `parseMetadataHex` (`src/background/chain/metadata.ts`), from the node or
from the copy on disk. One that contradicts itself about its calls is refused, with no fallback
(`src/background/chain/metadata-check.ts`): the table of pallets is exactly the type of a call, each type stands at its own
number, the variants of a type share no index and no name, an `Option` or a `Result` names the types it holds, and no type
holds itself without end.

Every signer signs the bytes that `bytesToSign` lays out (`src/domain/signed-payload.ts`); a post-quantum key signs those of
its SDK, held to the same rule. When the payload names a metadata by its digest, the bytes end with that digest, computed
from the metadata that laid them out (`src/domain/metadata-hash.ts`).

A call is read whole or not at all, and keeps the meaning it was prepared or shown with
(`src/background/chain/call-meaning.ts`): once another runtime reads something else in the same bytes, the call is refused, to
be prepared and reviewed again.

## Signing adapters

Adapter selection depends on account type.

### Software adapter

For legacy software accounts, `src/background/signing/software.ts` uses
`buildSigningKey` / `signPayloadWithKey` from `src/domain/accounts.ts`. Request-owned
sensitive buffers are cleared after use. When `withSignedTransaction` is requested,
`buildSignedExtrinsic` in `src/background/signing/build-extrinsic.ts` assembles the
legacy extrinsic; versioned SDK results already contain the complete extrinsic.

The software adapter also accepts a prepared `PreparedCryptoContext` for the eight
SDK authorization profiles. The SDK is a bundled, lazy WASM instance;
keys are derived and freed per request. The context supplies finalized authority
and a vault-session validity check. It is not selected from dApp-supplied fields.
Account recovery and chain-state integration must supply that context before a
new profile can be exposed as usable. The key-type selector offers a profile only
when `requireCryptoNetworkProfiles` accepts it at the active network's finalized
block, the same check signing uses; while unknown or unreachable it offers only
sr25519 and ed25519.

Versioned transaction results preserve `id`, require `withSignedTransaction: true`
for the actual signer, and carry `signature`, `signedTransaction` and
`signatureFormat` (`subtensor-authorization-v1` or `subtensor-authorization-v2`).
Versioned raw results carry `id`, `signature`, `genesisHash` and `signatureFormat`
(`subtensor-hashed-message-v1`). PQ profiles reject arbitrary-message requests; all eight
profiles support transaction authorization. Hashed-message
genesis identifies verification state; its envelope does not cryptographically
bind genesis. Legacy responses retain their existing shape.

### Ledger adapter

`LedgerSignerAdapter` is exported from `src/background/ledger/adapter.ts` and wired through `src/background/signing/engine-papi.ts`. Signing opens `src/ui/ledger-auth/`, enriches the payload for the device display, and waits for user confirmation. A complete `signedTransaction` is returned when the request sets `withSignedTransaction`.

### Dev adapter

`src/background/signing/dev.ts` uses `DEV_ACCOUNTS` and related helpers in `src/shared/constants.ts` (well-known Substrate dev keys). No mnemonic is stored for those accounts.

### QR signer adapter (Polkadot Vault)

`QrSignerAdapter` in `src/background/qr-signer/adapter.ts` handles air-gapped signing. Unlike other adapters, it holds no private key. Instead, `signPayload` encodes the extrinsic into a UOS payload (`src/background/qr-signer/uos.ts`) and blocks until the UI scans the signed QR code and calls `submitSignature`. The UI flow is driven by `useQrSigningFlow` (`src/ui/lib/useQrSigningFlow.ts`) and `QrSigningFlow` (`src/ui/components/QrSigningFlow.tsx`).

Vault v7 mode (`src/shared/vault-settings.ts`) controls whether the payload includes a Merkle proof (`CMD_SIGN_TX_WITH_PROOF`). Legacy mode falls back to `CMD_SIGN_TX` or `CMD_SIGN_TX_HASH` when the method exceeds `QR_HASH_THRESHOLD` (5000 bytes).

Camera authorization happens in a standalone tab (`src/ui/vault-scan/`) that grants `getUserMedia` permission to the extension origin.

## Proxy wrapping

Proxy routing is implemented in `src/background/proxy-chain.ts`.

A dApp's top-level `MevShield.submit_encrypted` request must remain top-level.
The approval controller rejects any resolved proxy, announcement, or multisig route
for that request before wrapping or signing: Subtensor's shielded-transaction
decoder does not recognize a carrier nested inside another call. Direct signing
keeps the original carrier unchanged. This check does not recursively classify
calls already wrapped by the dApp, or change wallet-initiated MEV construction.

### Direct proxy (`proxy.proxy`)

When delay is zero, the wallet wraps the inner call with `proxy.proxy(real, forceProxyType, call)` so the delegate signs the outer extrinsic.

### Delayed proxy (`proxy.announce`)

Non-zero delay uses `proxy.announce(real, callHash)` to register intent on-chain. After the delay in blocks, execution continues via `proxy.proxyAnnounced`. The wallet surfaces these operations in the Pending UI; see [Pending operations](../pending-operations.md).

`buildProxyCallDataOrAnnounce` in `src/background/proxy-chain.ts` centralizes the announce versus direct decision. The announced call is told in the words that its bytes decode to, in none while they are unknown, and neither quoted nor executed under others (`assertAnnouncedCallReady`). It waits the delay, and runs under the type, of a grant that its delegate holds: one that the wallet knows, or that the chain gives (`announcedGrant`). A record keeps the grant it was made with when the chain says of none of those that it may run the call. Once it has run, the wallet forgets the pure proxies that it was to destroy and that have no proxy left (`pureProxiesGoneWith`), and no other account.

### Proxy-pallet calls

A call that targets the proxy pallet is wrapped like any other call. Only `proxy.proxy` and
`proxy.proxyAnnounced` carry an inner call of their own; `isProxyWrapperCall`
(`src/background/chain/wrapper-calls.ts`) is the single source of truth for that distinction.

When the request already is one of those two wrappers, the wallet suppresses the **optional** routes —
executing via a delegate, or acting on behalf of another account — because the request can be signed
directly and another wrapper would only be an extra choice. **Mandatory** routes are never suppressed:
a pure proxy or a multisig has no other way to produce a signature at all, so those keep their
controller resolution and signatory selection even for a pre-wrapped call. The result is that a
`proxy.proxy(...)` addressed to a pure proxy gets one more wrapper around it, which the chain verifies
hop by hop.

### When no signer is available

A pure proxy whose controller is not in the wallet, or a multisig none of whose signatories it holds,
produces a blocked plan rather than a signature: `pure_incomplete` and `multisig_incomplete` carry the
addresses that would unblock the request, and the approval window names them instead of offering a
route it cannot take. A controller the wallet cannot act with is not treated as a controller at all —
`findPureProxyController` requires `can_be_pure_controller`, so a watch-only account yields the blocked
plan instead of a plan whose signer has no key.

Blocked is not terminal. The window keeps polling while the request is pending, the backend recomputes
the plan on every pass and refreshes pure proxy delegates from chain — throttled by
`APPROVAL_INCOMPLETE_PLAN_REFRESH_MIN_MS` and scoped to the account the request signs for — so
importing the missing account revives the same window and the dApp never has to resubmit. A locked
vault reads those delegates without writing them, since the encrypted store is only rewritten while
unlocked, and that snapshot keeps serving the plan until a persisting refresh replaces it.

A signer-missing failure at approve time follows the same rule: the request stays `pending` so the
cause can be fixed in place. Raw signing is the exception — its signer is the requested account
itself, so a missing signer resolves the request instead of leaving it open. A versioned
message-authority setup prerequisite is recoverable separately: that live raw request stays
pending while the owner explicitly approves setup.

## Multisig wrapping

Multisig assembly uses `maybeWrapForMultisig` in `src/background/proxy-chain.ts` (also referenced from `src/background/controller/approval.ts`). Flow:

- First approval paths use `asMulti` / `approveAsMulti` depending on whether full call data is required.
- Later approvals reference the same call hash until the threshold is met.
- Final approval dispatches the wrapped call.

## Pure proxy resolution

When a dApp asks to sign as a pure proxy account, the wallet resolves controllers, substitutes the real signer, and wraps with `proxy.proxy` so the chain sees the pure proxy as the dispatch origin. The dApp still passes the pure proxy address in the payload; the wallet rewrites the signing plan internally. The top-level MEV carrier exception above still applies. Calls into the proxy pallet itself can be wrapped: `proxy.addProxy` sent from a pure proxy is signed by the controller and lands on the pure proxy.

Routing resolves the payload address to a vault account by canonical AccountId, not by SS58 text, so a dApp that re-encodes the injected address with its own network prefix still reaches the same plan.

## dApp signing flow

1. dApp calls `signPayload` or `signRaw` through the injected provider.
2. Background checks the requesting origin, and the account it names, against the effective fail-closed permission projection.
3. Background creates an approval request and records the logical AccountId requested by the dApp.
4. User confirms, optionally picking proxy or multisig paths in the wizard.
5. Controller code resolves the actual signer and applies pure-proxy, proxy, or multisig wrapping (`maybeWrapForProxy` / `maybeWrapForMultisig` in `src/background/proxy-chain.ts`, orchestrated from `src/background/controller/approval.ts`).
6. The logical dApp account remains distinct from the software, Ledger, QR, proxy-controller, or multisig signatory that produces the signature.
7. The selected adapter produces `{ signature, signedTransaction? }`.
8. The dApp broadcasts the transaction. The wallet does not submit on behalf of dApps.

The account is checked again when the request is approved, and approving a signature connects no other account to the site. See [Site permissions](./permissions.md#signing-requests).

## Internal signing flow

Wallet-initiated flows (Send TAO, staking, multisig tooling, proxy management) build calls in controller/domain modules, then use the PAPI v2 pipeline in `src/background/signing/engine-papi.ts`. `signAndSendExtrinsic` builds the signing payload, delegates signing to the selected adapter, submits through the PAPI transport, watches status updates, and honors `TX_INCLUSION_TIMEOUT_MS` from `src/shared/constants.ts` (120 seconds).

Final multisig execution obtains `max_weight` for the complete inner call (including proxy/batch wrapping) from `TransactionPaymentCallApi.query_call_info`, using the active Subtensor runtime without headroom or a static fallback. Before signing and again before submission, it verifies runtime compatibility and the required inner weight at a pinned block, then checks the complete extrinsic against `System.BlockWeights` and `System.BlockLength`. The post-signing check uses the actual signed bytes. Unavailable weight data, an incompatible runtime, insufficient `max_weight`, or exceeded limits stop the operation with a localized error; already signed bytes are never modified. These checks do not guarantee future block capacity or successful inner dispatch.

### Nonce of the next order

Every order sent by the wallet is recorded before its bytes leave (`src/background/chain/open-orders.ts`): its hash, its nonce, and until when it may go through, which counts a block for twice its 12 seconds. The record goes once a block tells the outcome. An order that ends without its block, because the node refused it, the line dropped or the wait ran out, keeps its nonce: the next order of that account takes the same one, so one of the two goes through at most (`SignedNonces`, `src/background/chain/signed-nonces.ts`). Once `System.Account` is past that nonce, the next order is stopped once to say that the earlier one may have gone through, and the one after it goes on. The second step of a setup, which the wallet sends by itself, does not take that notice: it stays for the next press (`isNextStep`).

An envelope of MEV Shield keeps two nonces, its own and that of the transaction it opens on. It shares none with a plain order while either may go through, and neither does an order that an earlier one, kept at a later nonce, could follow: the next one is asked to wait. An order that is still followed does not hold the next one, which goes after it, unless it is shielded: the next one would take the nonce of what the envelope opens on, or wait past the life of the shield's key. Once each block of its time is final without that transaction, and the clock leaves it no time either, the next order takes its nonce (`orderAbsent`). Before a call that takes all an account holds (`transfer_all`, a whole position), the wallet also says once that a payment of another of its accounts may still go through.

A refusal told by the node in use, or a success beside another order at the same nonce, frees that nonce once a second node of the chain says the same of that block (`orderRan`). On Finney the second node is the archive node of the Opentensor Foundation, or its entrypoint when the archive is in use; the wallet knows none for another chain. Each node is read by its own metadata (`withPinnedChainHandle`). The next order waits `OTHER_NODE_WAIT_MS` for that answer. When both nodes have the same operator, the second one also ends a wait early: it holds the last block of the earlier order as final, and its nonce unspent. The next order waits as long for that answer, and a late one serves the order after it. No node ends the time of an order sooner than the clock of the wallet, which counts its blocks from when it was written.

Reviews, fee quotes and their checks read the same nonce (`ChainHandle.getNonce`). The cases of `src/background/__fixtures__/pending_guard_vectors.json` hold in every Taoswap product.

## Timeouts

Shared signing and RPC timeouts live in `src/shared/constants.ts`:

- `SOFTWARE_SIGNING_TIMEOUT_MS` - software signing budget (30 seconds)
- `LEDGER_APPROVAL_TIMEOUT_MS` - Ledger user confirmation budget (120 seconds)
- `QR_SIGNING_TIMEOUT_MS` - Vault QR signing budget (5 minutes / 300 seconds)
- `TX_INCLUSION_TIMEOUT_MS` - inclusion wait for wallet-submitted extrinsics (120 seconds)
- `RPC_TIMEOUT_MS` - answer of the network to one request (30 seconds)
- `ORDER_TIME_MS` - what an order asked in the popup has to be signed and sent (60 seconds)
- `POPUP_ANSWER_TIMEOUT_MS` - wait of the popup for the answer to a message (90 seconds)

Neither a signature nor a sending can be taken back, so an order that is no longer awaited is dropped rather than sent behind the one asked again. Its clock (`OrderTime`, `src/background/signing/order-time.ts`) starts on the first line of the function that takes the order and goes with it to the engine, which reads it right before each signature and each sending. The clock starts again when the record of the order opens, after a signature on a device, and once the relay's device is at hand: the time of a person is not the network's.

The clock also holds the order to the wallet of the press, whatever signs it (`holdSession`, `src/background/signing/session.ts`): open ever since (`signingSessionRevision`), on the same network and endpoint. Each signer holds as well to the wallet that made it and to its own account (`SignerAdapter.assertActive`), which the software signers read themselves for a site's request. A lock, by hand or by the auto-lock, a deletion, another password, another network or endpoint, from the first read of the new node on, or the removal of the account that signs therefore drops what is not sent yet. The rest of the wallet may change meanwhile: other accounts, labels, what a background read writes, and the unlock session, which a passkey or a password asked again replaces while the wallet is open.

The record of a dropped order says why it ended, and that nothing was sent when nothing was (`NOTHING_SENT`, `src/shared/tx-messages.ts`). `expectOwnClock` (`src/test-helpers/order-clock.ts`) tests that an order holds its clock and its wallet.

A review gives no way back while its order runs, and its end tells what the order carried, not what the form holds by then. An order goes on without the window it was asked in. The state of the wallet gives each one that no window was told the end of (`unseenOrders`): its id and the time it was asked at, no more, since a locked wallet gives them too. A window opened, unlocked or moved to another screen after that time tells them one after the other (`EarlierOrderSheet`), but for those whose end one of its own screens has read (`toldOrders`), so that nobody asks again for what is on its way. All that it says of an order comes from the record of that order: how it stands, when it was asked, and what its review showed (`OrderSummary`, without which `OrderTime.opened` opens no record). The record is kept until then, while the browser runs. An unknown outcome is told at each opening for `TX_OPERATION_RESOLVED_TTL_MS`, and once after that. One that waits for a phone is left out, since its code went with its window. A worker that starts ends the orders that the last one left open (`endFormerOrders`).

What an order made is written to the vault once its transaction is in a block, a new Pure Proxy on the network that it was created on. When the wallet has locked by then, the announcement or the new Pure Proxy, with the setup that it belongs to, waits in the session storage for the next unlock (`enqueueDeferredAnnouncement`, `enqueueDeferredPureProxy`), which writes it if the wallet still holds the account that signed.

A transaction is handed only to a line that has just answered. If the node then leaves it unanswered, or its socket drops first, it ends with an open outcome and closes the transport, since the socket library sends every unanswered request again once it reconnects.

Ledger signing also applies `RPC_TIMEOUT_MS` to the device-signing operation.

The software timeout remains 30 seconds for every profile. Browser crypto timings
are measurements, not an alternate timeout or a performance acceptance budget.
The fixture in `tests/e2e/extension/specs/crypto-wasm.spec.ts` measures the bundled
SDK in a minimal MV3 worker; it does not by itself prove installed wallet approval,
vault, controller or chain behavior.

## Versioned software authorization

The eight SDK profiles use the existing `SoftwareSignerAdapter` and PAPI engine.
`signing/authority.ts` reads activation, runtime support, the registered descriptor,
generation, commitment and System nonce at one finalized hash. Rotating accounts
also require `system_accountNextIndex` to equal that finalized nonce. Fixed profiles
keep generation zero and use the nonce of any order (`nextNonce`). Recovery comes from the
actual encrypted vault, is checked against the public authority, and is derived only
inside the scoped WASM key lifetime. Public account projections never supply recovery.

A `SerialTaskQueue` keyed by actual signer AccountId and genesis serializes authority
preparation and signing across wallet and page requests. There is no durable generation
reservation: an undelivered signature does not consume chain authority or cancel an
older proof. Session revision, vault replacement, network and finalized authority are
checked again after asynchronous work and before delivery/submission. Approval-store
finalization runs its last recheck inside the existing store queue.

Versioned results carry their full SDK-encoded signed extrinsic; the engine never
parses them as legacy 64/65-byte signatures. Fee/payment-info calls carry the actual
signer's profile and use upstream SCALE-encoded zero proofs from the WASM wrapper,
without deriving a key or producing a real signature. Such a proof carries a mortal era, as
the wallet's own transactions do, since its check weighs in the fee. For a rotating account
it carries generation 0 in the first transaction, to which the runtime adds a registration,
and 1 in all the later ones (`quotedGeneration`). The node prices an order (stake,
swap, short, long, fund share or limit order, alone or carried by a batch, a proxy or a
multisig of one) on its twin (`src/background/chain/fee-twin.ts`): the same calls in as many bytes,
without its accounts, subnets, amounts or limits. A fund's hotkey stays, since its declared
weight reads it, and so does any other call of the batch. An order the runtime adds needs
its entry in `ORDERS`. Same-signer MEV uses outer
nonce/generation `n/g` and inner `n+1/g+1`; fixed profiles retain generation zero.
The pair shares one queue scope. Separate actual signers use independent authority and
acquire their existing queues in canonical AccountId order, including preparation.
Context resolution/rechecks are bounded by the software signing timeout. Ending an
engine scope invalidates late continuations before secret loading/signing; an expired
request cannot keep the queue reserved. A retry can reuse public authority checks,
without retaining a derived key.

MEV fee compensation quotes the canonical dummy inner extrinsic, the ciphertext of as
many zero bytes, and the actual outer signer proof. It converges the compact-encoded compensation amount
before signing; no fixed ciphertext size or real pre-approval signature is used.

Ciphertext retry checks its original genesis/RPC, nonce, live authority, runtime versions,
canonical mortality checkpoint and remaining block/time lifetime.
An unknown submission is verified before any retry. A proven failed wrapper permits
reuse only if the inner proof remains valid: a separate signer can use a fresh wrapper
nonce, whereas a consumed same-signer nonce requires a new inner proof and confirmation.

## Message authority setup

Raw approvals store their creation-time genesis and RPC. Network changes reject pending
raw approvals; final approval checks the same binding, expiry and permission barrier.
Hashed Sr/Ed accounts require finalized registration and generation-zero retirement.
An explicit fee-approved empty `System.remark` retires generation zero. These messages
have no invented expiry or revocation.

PQ arbitrary-message signing and capability management were removed upstream.
The six PQ profiles reject raw requests before approval or recovery loading.
Hashed retirement setup never returns a message proof or resolves the pending raw
request. A still-live request can be explicitly approved after setup finalizes;
an expired request must be replaced by the dApp.

## Verified submission outcomes

`signing/dispatch.ts` requires positive evidence scoped to the submitted extrinsic index.
Outer success is insufficient for proxy, multisig and utility wrappers: their required
inner results must be recognized and successful. Missing/malformed evidence is unknown;
a recognized inner failure wins over `ExtrinsicSuccess`. Multisig approval is distinct
from execution. MEV separately verifies the actual inner extrinsic and its nested calls.

The progress callback is asynchronous. The engine awaits persistence of the tx hash,
`verificationContext`, `submissionWindow` and initial unknown outcome before calling the submission transport.
The window uses the signed preparation checkpoint and that route's mortal lifetime
(standard 64 blocks, MEV wrapper/retry 8, relay inner 16), never a later active-network head.
Explicit verification-only refresh can recover a lost inclusion callback by scanning this
original finite window on the pinned endpoint, limited to canonical finalized blocks.
Once an envelope is in a block, `followTransaction` (`src/background/mev-verify.ts`) reads each block from
that one to the last that can hold its content, as the chain makes them, and tells what the block that holds
it says once that block is final. In none of them once they are final, the content did not go through. One that
could not be read, or a node that takes twice the time of these blocks and more to show them, leaves the
outcome unknown.
A refresh reads the final blocks of the same window.
Malformed stored windows remain unknown; old receipts without bounds retain only the recent
bounded fallback and are not assigned an invented checkpoint. Operation retention is unchanged.
Verified success permits `done` and account cleanup. Failure/unknown preserve the hash,
block and error receipt and become `error`. Announcement reconciliation may remove a
consumed chain announcement without declaring its transfer successful.

## Pure creation and block inspection

Pure creation selects `create_protected_pure` when the finalized dispatch origin
has ML-DSA/Falcon registration or a derived protection record. Classical hashed
and ordinary origins, including unregistered fixed PQ accounts, retain
`create_pure`. Both calls retain the legacy pure address derivation. Confirmation
separates the permanent derived-registration reserve from the refundable proxy
reserve. The exact creation call and costs are rechecked before signing and
submission. Two-step multisig setup rejects an incompatible target before protected
creation; failures after step one retain the existing pending setup recovery.

Block inspection uses the shared canonical SDK authorization decoder for actual
AccountId, profile and exact u64 generation. It shares scoped nested dispatch
verification with signing and distinguishes multisig approval from execution.
A finalized label requires the requested hash to match the canonical block at its
height below the finalized head; height alone is insufficient.
