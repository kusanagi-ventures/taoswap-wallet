---
title: 'Self-Custody Security Model'
description: 'How Taoswap Wallet protects secrets, sessions, and locally cached data.'
---

# Security Model

This document covers how the wallet protects private material, manages sessions, and what trade-offs have been accepted.

## Vault encryption

All private data is stored in an encrypted vault. The wallet uses:

- **Key derivation** - PBKDF2 with 600,000 iterations, SHA-256 hash, 16-byte random salt
- **Cipher** - AES-GCM with a 256-bit derived key and 12-byte random IV
- **Plaintext** - JSON-serialized `VaultPlaintext` containing accounts, settings, permissions, and network-scoped data

The iteration count has a validated range of 10,000 to 1,000,000. Vaults created with older iteration counts are transparently migrated to 600,000 on unlock.

## Storage at rest

The encrypted vault is stored in `chrome.storage.local` under the key `tao_wallet_encrypted_v1`.
Software recovery material persists there only in encrypted form. New SDK profiles
store exactly one typed recovery representation, not derived keys, commitments or
generation state. Their AccountId is re-derived and checked before activation or
persistence; public caches contain no recovery data.

The cipher envelope remains v1. Active plaintext is v2; legacy plaintext migrates
only after successful decryption through the vault and permission commit protocol.
Legacy-only backups and account transfers serialize plaintext v1 inside outer
format v1. Mixed/new-profile exports use plaintext v2 inside outer format v2.

The `EncryptedVault` structure contains the KDF parameters (salt, iterations), cipher parameters (IV), and ciphertext. Plaintext account secrets are not written to persistent storage.

The browser writes this storage as a log in its profile, so a value that the wallet replaces or deletes can stay in those files for a while. A password change and Delete Wallet leave earlier encrypted vaults there, each of which opens with the password of its time. The wallet cannot erase them: they go when the browser rewrites those files in its own time, clears its data, deletes the profile or uninstalls the extension.

Persistent local storage also contains data that serves a different purpose:

- **Public account cache** - addresses, the names you give your accounts, and account types used while the vault is locked;
- **Proxy relationship cache** - public on-chain proxy topology;
- **Network cache** - the selected endpoint and network identifiers;
- **Passkey metadata** - credential identifiers, authenticator information, salt, IV, and an encrypted wrapped session;
- **Call-data shadow** - an encrypted crash-recovery copy of pending multisig call data;
- **Open transactions** - the account, hash and nonce of each transaction sent until a block shows how it ended;
- **Public chain and display caches** - runtime metadata, prices, subnet data, currency, and interface preferences.

These records are not interchangeable with the encrypted vault. The encrypted vault remains the source of truth for private accounts, permissions, and wallet-managed relationships.

## Session management

When the user unlocks the vault, a session is created containing the derived `CryptoKey`, the salt, and the iteration count. This session is stored in `chrome.storage.session` under the key `tao_wallet_unlock_session_v1`.

`chrome.storage.session` is memory-backed - it survives MV3 service worker hibernation but is cleared when the browser closes. This is a deliberate choice: MV3 service workers can be suspended at any time, and the session must survive those suspensions without writing decrypted material to disk.

Temporary session storage also holds pending approval requests, transaction-operation state, price data, lockout state, and network or Developer Mode notices. This data is cleared with the browser session and is not a second persistent vault.

Ledger and QR signer accounts are an exception: transaction signing can proceed while the vault is locked because their private keys never leave the external device. The wallet uses cached public metadata (derivation path, public key) to construct the signing payload and delegates actual signing to the hardware wallet or air-gapped device.

## Password requirements

Wallet passwords must be at least 8 characters. New passwords (on creation or change) must also meet strength requirements: at least one uppercase letter, one digit, and one special character.

These requirements are checked when you create a wallet, change the password, or restore a backup with a new password.

## Unlock lockout

Failed password attempts trigger progressive lockout periods to slow brute-force attacks:

- 5 failed attempts - locked for 30 seconds
- 10 failed attempts - locked for 5 minutes
- 20 failed attempts - locked for 30 minutes

Lockout state is persisted in `chrome.storage.local`, so it survives browser restarts.

## Auto-lock

The wallet locks itself after a configurable period of inactivity. When the timer fires, the in-memory session is cleared, signing keys are zeroed, and the vault returns to a locked state. An order that is not sent yet is dropped, whichever account signs it.

Activity is tracked on non-passive background operations. Read-only actions (balance checks, state queries) do not extend the session.

To configure auto-lock, see [Security settings](./settings/security.md#adjust-auto-lock-and-lock-now).

## Passkey unlock

The wallet supports passkey (WebAuthn) as an alternative unlock method. The implementation uses the PRF (pseudo-random function) extension to derive a wrapping key from the authenticator. This wrapping key encrypts the vault session material, which is then stored alongside passkey metadata in `chrome.storage.local`.

On unlock, the PRF output is used to decrypt the stored session, bypassing password entry. The device verifies its owner each time. The popup, the side panel and the wallet's own tab ask for the passkey by themselves when you open them locked; a window that a site opens waits for your press.

## Data categories

The wallet separates local data into four practical categories:

- **Secret material** - recovery phrases, optional recovery passphrases, and imported seeds or legacy secrets persist only inside the encrypted vault. New SDK derived keys are scoped to one request and freed afterward.
- **Encrypted private data** - the vault, wrapped passkey session, and encrypted call-data shadow.
- **Public blockchain and configuration data** - addresses, the names you give your accounts, proxy relationships, network information, runtime metadata, prices, and subnet caches. These may be stored unencrypted.
- **Temporary session data** - unlock state, pending requests, and in-progress operation metadata held in memory-backed session storage.

Public caches do not contain seed phrases or private keys. These caches are separate from encrypted recovery material.

## Accepted trade-offs

These are accepted trade-offs with full rationale:

- **AES key in session storage** - the derived AES-GCM key is exported as raw bytes (base64) into `chrome.storage.session` while unlocked, because MV3 service workers cannot hold a `CryptoKey` handle across suspensions. Memory-backed and cleared on browser close. A compromised browser or extension runtime can expose an unlocked session.
- **Metadata on disk without encryption** - public addresses, the names you give your accounts and network topology are cached unencrypted for performance. No key or recovery phrase is among them, but anyone who reads the browser's files reads those names.
- **Secret clipboard contents** - the wallet writes a recovery phrase or hex seed to the clipboard only after an explicit Copy action. It does not automatically clear or overwrite the clipboard. After a successful copy, the wallet warns the user to clear the clipboard after storing the secret safely; clearing it remains the user's responsibility.

## Threat model

- **Phishing dApps** - mitigated by explicit per-request approval with the requesting origin displayed prominently in the approval window
- **Sign-request flooding** - each origin is limited to 10 signing requests per 60 seconds. The rate limiter is in-memory and resets on service worker restart, but every request still requires explicit user approval
- **Contradictory nodes** - a node whose description of its runtime contradicts itself is refused. The wallet's own transactions name the description they were built with by its digest, which the network checks against its own, except one that Polkadot Vault signs with the v7 toggle off
- **Origin spoofing** - the origin is taken from the content script's `window.location.origin`, not from the dApp's self-reported data
- **Transaction front-running (MEV)** - optional MEV Shield encrypts transaction payloads using ML-KEM-768 key exchange and XChaCha20-Poly1305 before submission. This reduces plaintext exposure before decryption; it does not guarantee execution, ordering, or protection from every validator behavior
- **Storage exfiltration** - persistent recovery material is protected by PBKDF2 + AES-GCM. Extracting `chrome.storage.local` also exposes public caches and configuration, and encryption does not protect an already compromised unlocked session
- **MV3 worker restarts** - the unlocked session is memory-only (via `chrome.storage.session`) and intentionally lost when the browser closes

## Related pages

- [Security Settings](./settings/security.md)
- [Approval Flow](./approval-flow.md)
- [Privacy notes](./privacy.md)
- [Security Policy](./security.md)
