---
title: 'Background services'
description: 'Read how the service worker coordinates vault state, permissions, RPC connections, and operation verification.'
---

# Background services

The background service worker (`src/background/index.ts`) is the central coordinator for state, signing, and cross-context communication. High-level architecture is summarized in [Architecture](architecture.md).

## WalletController

The main orchestrator lives under `src/background/controller/` (`index.ts` plus feature-specific modules). It covers:

- Vault lifecycle (create, unlock, lock, delete, backup, restore)
- Accounts (add, remove, rename, generate, import)
- Approvals (create, resolve, reject, poll)
- Transaction signing (software, Ledger, Vault QR, dev adapters - see [Signing](signing.md))
- Multisig flows (initiate, approve, pending operations)
- Proxy flows (create, revoke, verify, batch work)
- Settings (network, developer mode, auto-lock, passkey)
- Announcement tracking and execution

## VaultManager

`src/background/vault-manager.ts` handles:

- Encrypted vault persistence in `chrome.storage.local`
- Unlock sessions (key derivation, `chrome.storage.session`, zeroing buffers on lock)
- Legacy-only signing key cache (`Map<string, AccountSigningKey>`), which a signer copies for the time of one signature; SDK profile keys are derived and disposed per request
- Ledger metadata cache, QR signer metadata cache, accounts public cache, proxy relationship cache, network config cache
- Passkey material (credential ID, wrapped session, PRF salt, authenticator type)
- Unlock attempt lockout state

## Vault and recovery formats

Active encrypted vault plaintext is version 2; the AES-GCM/PBKDF2 cipher envelope
remains version 1. Successful password/passkey activation and restored-session
reconciliation migrate plaintext v1 through the existing PermissionCoordinator
commit barrier. No migration occurs before successful decryption.

The eight SDK profiles remain `kind: 'software'` accounts. Their `cryptoType`
selects the profile, and their signer stores exactly one `recovery` object:
`{ kind: 'mnemonic', phrase, passphrase? }` or `{ kind: 'seed', seedHex }`.
Seed32 is `0x` plus 64 lowercase hexadecimal digits. PQ mnemonics are 24 English
BIP39 words; hashed classical profiles use SDK Substrate derivation. Passphrases
are preserved exactly. SURI, mixed legacy/recovery fields, derived keys, duplicate
seeds, descriptors, commitments and generation state are rejected. Legacy rows
retain the existing `mnemonic` field and supported seed/expanded-secret forms.

Vault candidate validation re-derives each new profile's canonical AccountId
before persistence or activation. Public account/permission caches contain no
recovery material. New profiles never enter the legacy signing-key cache.

Backup and account-transfer envelopes use version 1 only for legacy-only contents,
and serialize actual plaintext version 1. Mixed/new contents use envelope and
plaintext version 2. Cipher version stays 1 in both cases. The current reader
accepts both plaintext versions; the old reader cannot open version 2.
`export_mnemonic` retains `{ mnemonic }` for legacy accounts and returns
`{ cryptoType, recovery }` for new profiles. Existing import forms accept this
complete typed recovery, including its exact passphrase. Legacy key JSON import
and hardware profile restrictions remain unchanged.

## Permission state

Site permissions are persisted in the encrypted vault. `PermissionStateStore` owns the versioned public projection used while the vault is locked, and `PermissionCoordinator` is the only path allowed to change effective permissions.

Permission mutations use a restrictive pending state before the encrypted-vault commit point. If finalization is interrupted after commit, locked-mode access remains restricted until reconciliation completes. See [Permissions](permissions.md).

## RPC connection management

`src/background/rpc.ts` is a compatibility facade. The active connection policy lives in `src/background/chain/transport.ts` and uses the PAPI v2 substrate client.

- **Single active transport:** one substrate client is retained for the active endpoint; switching endpoints destroys the previous client.
- **Client caching:** the active client is reused for 5 minutes, or while tracked calls are still running.
- **Connection validation:** a new client must complete a `system_chain` handshake within `WS_CONNECT_TIMEOUT_MS`. The genesis hash and the runtime version of a chain handle are asked with it (`openClient`) and count once it succeeds; the metadata kept on disk is parsed meanwhile, and serves only for that genesis and version.
- **Idle disconnect:** after the last tracked call completes, the idle timer disconnects the transport when no new work arrives.
- **Timeouts:** every JSON-RPC request ends after `RPC_TIMEOUT_MS`, those of a chain handle included (`getAnsweringClient`). The wait for the handle itself ends too, while its metadata goes on coming down for the next caller. WebSocket connection uses `WS_CONNECT_TIMEOUT_MS`. The error carries a sentence in the wallet's language (`answered`).

## Balance fetching

`src/background/balance.ts` implements:

- `fetchBalances` - free, reserved, and staked balances per account via Substrate RPC
- `fetchStakedTaoBatch` - staked TAO across subnets
- `fetchTaoPrice` - spot TAO price via the CoinGecko HTTP API allowed in the manifest CSP. Nothing waits for it: the popup and the balances open without it, and `refreshTaoPrice` sends the state again once it comes

## Open shorts and longs

`src/background/lending.ts` counts each at what closing it would return at that block, by the pallet's own `quote_close_short` and `quote_close_buy_long`. A short on root stake adds its gain or its loss alone, since the staked balance holds that stake whole. The alpha of a long goes through `stakeValueRao`, like staked alpha. An account without a position costs the one storage read of `HolderPositions`; one position that cannot be read leaves them all, and the total, unknown.

`src/background/__fixtures__/lending_total_vectors.json` holds the cases every Taoswap client is tested on, byte for byte the same file in each.

## Swap quotes

`src/background/swap-pools.ts` computes what a stake, a sale or a swap returns, with the maths of the runtime's `sim_swap`. The node that would simulate it is the one MEV Shield hides an order from, so it is only asked for the pool of every subnet, at the head block and once per block. Whether trading is open on a subnet comes from the same read.

`src/background/__fixtures__/runtime-swaps.json` records what the runtime itself answered, on Finney and on the testnet; the tests hold the wallet to it, within one rao.

`src/background/__fixtures__/swap_logic_vectors.json` is the same file in every Taoswap client. Its `chain` part holds what the staking pallet answered to 124 trades, their output and the tightest price limit it fills them at, on eight Finney pools and two of unequal weights.

## Stake that may leave

A sale, a swap and a transfer to another subnet are held to the `available` of `get_stake_availability_for_coldkeys`, the figure the runtime itself enforces: the stake less its lock, the miner collateral and what backs a short. The lock of `get_coldkey_lock` cannot replace it, since it counts the alpha a long has already taken off the stake. Every subnet of the account is read at once, so the node does not learn which one is about to be sold.

## Names of validators

A validator goes by the name its owner wrote on chain, `Owner` then `IdentitiesV2` (`src/background/validator-data.ts`), kept in memory by network for a day. The card of an order that a site asks for never asks for the name of its validator alone, which would tell the node which one it is before the user signs. `getOrderValidatorName` reads the names of the whole root network and of every validator that the account stakes with, whichever validator the order names, those that the wallet names itself included. A validator beyond them is shown by its address alone.

## Alarms

The service worker handles these current `chrome.alarms`:

- **`AUTO_LOCK_ALARM_NAME`** - locks the vault after the configured inactivity period.
- **`DEV_MODE_ALARM_NAME`** - disables Developer Mode after its configured lifetime.
- **`DEV_MODE_NETWORK_SWITCH_ALARM_NAME`** - moves the wallet away from a Developer Mode-only endpoint after the grace period.
- **`PENDING_RECONCILE_ALARM_NAME`** - refreshes chain-verified pending announcements and multisig operations.
- **`PERMISSION_RECONCILE_ALARM_NAME`** - retries post-commit permission finalization.

`LEGACY_ANNOUNCEMENT_CHECK_ALARM_NAME` is retained only so startup/install cleanup can remove the pre-rename alarm.

## Message routing

### POPUP_ROUTES

`POPUP_ROUTES` in `src/background/index.ts` maps each `PopupAction` string (`src/shared/messages.ts`) to an async handler on the controller. The `unlock` action is handled before that map so lockout timing can return `lockedUntil` in the error payload.

Handlers return the standard `{ ok, data }` / `{ ok: false, error, ... }` envelope described in [Message protocol](message-protocol.md).

### PASSIVE_ACTIONS

`PASSIVE_ACTIONS` in `src/background/index.ts` lists read-heavy popup actions that must not call `vault.touchActivity()`, so they do not reset the auto-lock timer. The set includes balance and portfolio reads, fee estimates, ledger discovery helpers, and similar calls. Inspect that file for the authoritative list.

### Page RPC bridge

Content scripts send `page_rpc` messages; `handleContentMessage` in `src/background/index.ts` wraps the controller result as `{ result: ... }` for the inpage layer. Allowed methods are exactly `PAGE_RPC_METHODS` in `src/shared/constants.ts`. Details: [Message protocol](message-protocol.md) and [dApp integration](dapp-integration.md).

## Explicit transaction verification

`get_tx_operation_status` normally reads the existing session-backed operation store.
Only `refresh: true` performs bounded verification. It uses the receipt's original RPC
and genesis, reuses the disposable PAPI transport, checks genesis, and verifies canonical
finalized block membership before accepting dispatch evidence. Concurrent refreshes of
the same operation are coalesced. The active network transport is not switched.

For MEV receipts, both outer and inner outcomes are required. The saved outer block bounds
the decryption search window even after a delayed MV3 restart. Old rows without a saved
verification context remain readable and do not acquire an invented network. Refresh
never constructs, signs or submits an extrinsic, and adds no alarm or history store.
Existing retention rules still apply. Error/result surfaces retain an unknown receipt
when ordinary polling stops and expose this verification-only action.
