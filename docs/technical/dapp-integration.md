---
title: 'Bittensor dApp Wallet Integration'
description: 'Integrate a dApp with the Taoswap Wallet injected provider.'
---

# dApp integration

This document is the reference for engineers building dApps that talk to Taoswap Wallet.

The wallet injects a provider that follows the Polkadot.js extension `injectedWeb3` convention, with a few wallet-specific additions.

## Detection

The wallet registers `window.injectedWeb3.Taoswap` and dispatches `wallet#initialized` on `window` when installation completes (`src/inpage/index.ts`). A site that lists `injectedWeb3` prints that key as the wallet's name. The wallet also answers to `taoswap-wallet`, its former key, which no list shows.

```javascript
window.addEventListener('wallet#initialized', () => {
    const wallet = window.injectedWeb3.Taoswap;
    console.log('Taoswap Wallet version:', wallet.version);
});

if (window.injectedWeb3?.Taoswap) {
    // already initialized if your script loads late
}
```

`version` comes from `__APP_VERSION__` at build time, with a `'dev_version'` fallback in `src/inpage/index.ts`. `name` is always `'Taoswap'`.

## Connecting

Call `enable()` or `connect()` (they share the same implementation) to request access. That opens the approval window so the user can choose accounts.

```javascript
const wallet = window.injectedWeb3.Taoswap;
const extension = await wallet.enable('My dApp Name');
```

The parameter is an optional display string shown in the approval UI.

The background `wallet_enable` handler also understands `forceReauth` on the payload (`src/background/controller/approval.ts`). The public `enable()` / `connect()` wrappers currently forward only `{ appName }` (`src/inpage/index.ts`). To force a fresh approval from JavaScript today, call `disconnect()` (or have the user revoke the site) and then `enable()` again.

The returned `extension` exposes `accounts` and `signer`.

## Accounts

### accounts.get()

Returns the accounts the user authorized for your origin.

```javascript
const accounts = await extension.accounts.get();
// WalletAccountPublic[] - fields in `src/shared/types.ts`
```

- `address` - SS58 with prefix `BITTENSOR_SS58_PREFIX` (42) from `src/shared/constants.ts`
- `name` - user label (mapped from the vault label in `toPublicAccounts`, `src/domain/accounts.ts`)
- `type` - `sr25519` or `ed25519` for legacy software, the exact SDK profile identifier for new software accounts, `ed25519` for Ledger, `sr25519` or `ed25519` for Vault depending on the key imported from the device (`getCryptoType` in `src/shared/types.ts`, called from `src/domain/accounts.ts`)
- `genesisHash` - currently always `null` for dApp exports (`toPublicAccounts`)

### accounts.subscribe(callback)

Re-fetches accounts on an interval. The first callback runs immediately; later updates use a 10 second timer (`src/inpage/index.ts`).

```javascript
const unsubscribe = extension.accounts.subscribe((accounts) => {
    console.log('Updated accounts:', accounts);
});

unsubscribe();
```

On failure, subscribers receive an empty array. Implementation detail: each tick calls `wallet_getAccounts`, so the same origin authorization rules apply as for `get()`.

## Signing

### signer.signRaw(request)

Signs arbitrary bytes. Opens the approval window.

```javascript
const result = await extension.signer.signRaw({
    address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
    data: '0x68656c6c6f',
    type: 'bytes',
});
// { id?, signature }
```

Limits such as `MAX_SIGN_RAW_BYTES` are enforced in `src/shared/constants.ts`.

A message of exactly 32 bytes has the form of a signed limit order: the approval says so, and the user ticks a box before **Approve** (`canPlaceLimitOrder` in `src/shared/codec.ts`). Give any other message, such as a login, another length. A transaction that carries `limitOrders.authorizeOrder` asks for the same tick, and prints the terms of the order (`src/background/limit-orders.ts`): sign an order that way to have its owner read them. An order of a version or with a field that the wallet does not know prints as the parts of its argument (`src/background/call-args.ts`).

### signer.signPayload(request)

Standard Polkadot extrinsic signing. Opens the approval window.

```javascript
const result = await extension.signer.signPayload({
  address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
  blockHash: '0x...',
  blockNumber: '0x...',
  era: '0x...',
  genesisHash: '0x...',
  method: '0x...',
  nonce: '0x...',
  specVersion: '0x...',
  tip: '0x...',
  transactionVersion: '0x...',
  signedExtensions: [...],
  version: 4,
  withSignedTransaction: true,
});
// { id?, signature, signedTransaction? }
```

A request opens the approval, says what is wrong and cannot be approved unless:

- `genesisHash` is the genesis of the network the wallet is on;
- `method` holds one call and nothing after it;
- with `mode: 1`, `metadataHash` is the digest of the metadata of the runtime that `specVersion` names.

One written otherwise is rejected before the approval opens (`parseSignPayloadRequest` in `src/shared/guards.ts`):

- `nonce`, `tip`, `specVersion` and `transactionVersion` are whole numbers, as a number, its digits or its hex;
- `era` is `0x00`, or 2 bytes that start with another;
- `mode` is 0, the default, or 1;
- `assetId` is empty, since fees are paid in TAO.

If the signing account has proxy or multisig configuration inside the wallet, the approval UI walks through the right wrapping path. The wallet may embed the call in `proxy.proxy` or multisig pallets before signing.

When `withSignedTransaction` is true and the adapter can produce it (Ledger always can; software and Vault use `buildSignedExtrinsic` in `src/background/signing/build-extrinsic.ts`), `signedTransaction` contains the hex-encoded extrinsic ready for submission.

For a versioned SDK-profile signer, `withSignedTransaction: true` is mandatory,
including when that account is the resolved proxy controller or multisig
signatory. The result includes `signatureFormat` (`subtensor-authorization-v1`
or `subtensor-authorization-v2`), the canonical authorization proof in
`signature`, and the complete `signedTransaction`. Broadcast that transaction
rather than wrapping the proof as a legacy `MultiSignature`. The wallet does
not broadcast dApp transactions.

Versioned `signRaw` results include `genesisHash` and `signatureFormat`
(`subtensor-hashed-message-v1`). PQ profiles reject arbitrary-message requests; all eight
profiles support transaction authorization. Hashed
message proofs do not cryptographically bind genesis; the returned genesis
identifies the chain state required for verification. Both methods preserve
the caller's `id`. Legacy response shapes remain unchanged.

### signer.notifyTxSubmitted(params)

Tells the wallet about broadcast progress so the UI can track operations. Payload shape matches `WalletNotifyTxSubmittedParams` in `src/shared/types.ts` (also mirrored in `src/inpage/index.ts`).

```javascript
await extension.signer.notifyTxSubmitted({
    txHash: '0x...',
    phase: 'submitted', // 'submitted' | 'in_block' | 'finalized'
    address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
    kind: 'transfer', // optional: 'transfer' | 'staking' | 'other'
});
```

Rate limiting is per dApp origin: `consumeNotifyRateLimit` in `src/background/controller/tx-ops.ts` enforces `TX_NOTIFY_RATE_LIMIT_MAX_EVENTS` events inside each rolling `TX_NOTIFY_RATE_LIMIT_WINDOW_MS` window (`src/shared/constants.ts`).

## Disconnecting

### disconnect()

Revokes the origin entirely and notifies subscribers with an empty list.

```javascript
await extension.disconnect();
```

### disconnectAccounts(addresses)

Drops specific addresses. If none remain, the origin is fully revoked.

```javascript
await extension.disconnectAccounts(['5GrwvaEF...', '5HGjWAeF...']);
```

## Metadata compatibility

The injected provider includes the standard metadata methods for compatibility:

```javascript
const definitions = await extension.metadata.get(); // currently []
const accepted = await extension.metadata.provide(definition); // currently false
```

These methods are compatibility stubs. Taoswap Wallet does not currently accept runtime metadata through this interface.

## Approval lifecycle

1. The wallet answers with `{ status: 'pending', requestId }` for interactive calls.
2. The inpage helper polls `wallet_pollRequest` every 900 ms (`src/inpage/index.ts`).
3. Approval or rejection ends the loop and resolves the Promise.
4. User-facing timeout: 10 minutes, matching `PENDING_REQUEST_TTL_MS` in `src/shared/constants.ts` (the inpage waiter uses the same duration literally).
5. Transport timeout for a single `postMessage` hop: 30 seconds (`src/inpage/index.ts`).

## Error handling

The public provider rejects its Promise with a JavaScript `Error`. Read the message string from `error.message`; no separate public `errorCode` is guaranteed.

Typical failure modes:

- **Wallet locked** - the Promise rejects with the message returned through the bridge.
- **User rejection** - approval returns `status: 'rejected'`.
- **Approval timeout** - `"Approval request timeout."` after the window above.
- **Missing authorization** - calling `accounts.get()` or signing without a successful `enable()`.

The internal bridge envelope is not part of the public dApp contract.

## Compatibility with @polkadot/extension-dapp

Standard methods (`enable`, `accounts.get`, `signPayload`, `signRaw`) behave like other `injectedWeb3` providers. Wallet-specific additions:

- `connect()` alias for `enable()`
- `accounts.subscribe()` polling helper
- `signer.notifyTxSubmitted()` lifecycle hook
- `disconnect()` / `disconnectAccounts()` permission helpers
- `metadata.get()` / `metadata.provide()` compatibility stubs
- Background-only `forceReauth` flag until the inpage wrapper exposes it

Legacy-account dApps that only rely on the common subset retain their existing
contract. Supporting the new software profiles requires accepting the versioned
result formats and broadcasting the returned complete transaction.

New-profile message signing may require a separate owner-approved on-chain setup.
That setup does not resolve the pending message request: the owner must approve
the message separately after setup finalizes. A network change rejects a pending
raw request. The dApp must request a new approval after expiry or rejection.

## Address format

All addresses use SS58 prefix 42 (Bittensor). The wallet does not expose other prefixes for dApp accounts.

The injected account address remains SS58 for every profile. For payments to a
rotating account, the wallet's Receive screen supplies its descriptor-bearing
`tao_` receiving address. An unknown SS58 address alone does not identify a profile
or provide the descriptor required for registration.
