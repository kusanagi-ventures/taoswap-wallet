---
title: 'QR transfer protocol'
description: 'Implement interoperable backup, account, and multisig transfers using framed QR messages and pinned fixtures.'
---

# QR transfer frames

A wallet backup (`.tawb`, the envelope `export_backup` produces), or a single account, can travel
from the browser extension to a mobile app as a looping series of QR codes. This document is the
framing contract between the two: the extension writes frames, the receiving app collects them.
Taoswap Wallet hides the transfer entry points and the multisig setup's QR codes while no Taoswap
mobile app reads these formats (`MOBILE_TRANSFER_ENABLED`); the encoder, its screens, and the
fixtures stay so the contract is ready for one. Extension envelope-v2 support described below does not imply that a receiver supports that
envelope or its account profiles. Where this document and the code disagree, the code wins.

## What is carried

The message is an envelope serialised as compact JSON, UTF-8. The frames only move bytes and prove
they arrived whole; the envelope's `format` says what they carry. The format identifiers keep their
upstream names, so existing backups and receivers stay compatible.

- **`taoapp-wallet-backup`**: the whole wallet, as a `.tawb` file carries it. The transfer does not
  change the backup: the same KDF, cipher and ciphertext, and the receiver opens it with the backup
  password exactly as it opens a file.
- **`taoapp-account-transfer`**: one account. The same envelope and vault encryption
  (PBKDF2-SHA256, 600 000 iterations, AES-GCM), with `accountCount: 1`, no hint, and a plaintext of
  `{ "version": 1, "accounts": [<one legacy vault account>] }` for legacy accounts.
  A Pure Proxy also carries
  `"networkData": { <genesis>: { "pureProxyMetas": [<its own entries>] } }` for every network the
  vault keeps its creation metadata on (the receiver proves the account by it and needs it to
  destroy the account), and only its own entries.
  New SDK-profile accounts use envelope and plaintext version 2 with the complete
  typed recovery; cipher version remains 1. Existing receivers are not assumed
  to support envelope v2. It is sealed with a one-time confirmation
  code of 16 random digits (`TRANSFER_CODE_DIGITS`), not a password: the extension shows it only in
  place of the QR codes, and the receiver takes it on a number pad. The receiver opens this format
  only from the camera, accepts exactly one account, and checks the address against the key exactly
  as for a backup. Any account goes, exactly as the vault stores it; the receiver adds what it
  supports and shows why it cannot take the rest, with the same reasons as in a backup.
- **`taoapp-multisig-setup`**: a multisig's shared setup. Compact JSON
  `{ "format": "taoapp-multisig-setup", "version": 1, "setup": "taomsig:v1:…" }`, where `setup` is
  the encrypted string exactly as the extension's Copy gives it, still sealed with its own
  passphrase, which travels apart and is typed on the receiver. The extension shows it from Export
  Multisig Setup ("Share via QR code", hidden with the transfers), at the single account's frame size; a receiver reads it from
  its multisig import and puts the string in the setup field, exactly as Paste would. A receiver
  takes this format only there, and refuses a series of another format there. What a setup says is
  its sender's word: a pure proxy enters the vault once the chain names the multisig among its
  proxies, a call once its bytes make its hash, and an announcement gives its call alone, the rest
  being read on chain (`src/background/shared-setup.ts`).

## Frame

```text
tawbqr:1:<sha256>:<index>/<total>:<byteLength>:<chunk>
```

| Field        | Meaning                                                                                    |
| ------------ | ------------------------------------------------------------------------------------------ |
| `tawbqr:1`   | Format and version.                                                                        |
| `sha256`     | SHA-256 of the whole message, 64 lowercase hex characters. Also names the transfer.        |
| `index`      | Which part this is, from 1.                                                                |
| `total`      | How many parts the message has.                                                            |
| `byteLength` | Length of the whole message in bytes.                                                      |
| `chunk`      | This part's bytes, standard base64 with padding, canonical (one spelling per byte string). |

Numbers are positive decimal integers without leading zeros. Every part but the last carries the
same number of bytes; the last carries the remainder.

## Sender (extension)

- Splits the message by bytes, not characters: a multibyte character may straddle two frames.
- Shows the frames in a loop; the receiver has no way to answer, so nothing is ever acknowledged.
- Refuses a message past the receiver's sanity ceilings rather than show a series the receiver drops.

## Receiver

- Rejects a frame that does not match the grammar, has `index > total`, `total > byteLength`, or
  passes a sanity ceiling.
- The first valid frame fixes the transfer (`sha256`, `total`, `byteLength`). Frames of another
  transfer are reported and ignored, never mixed in.
- Frames arrive in any order and any number of times; a repeat with the same bytes changes nothing.
- A part that arrives again with different bytes, totals that disagree, or parts that add up to
  more than `byteLength` end the collection as a conflict.
- With every part in, the bytes must have exactly `byteLength` bytes and hash to `sha256`; anything
  else ends it as corrupt. Only then is the message handed to the backup restore.

## Sanity ceilings

These are not a budget (a larger backup is simply more frames) but limits that stop a garbage frame
from making the receiver hold memory or loop over parts on its word:

| Constant                        | Value             |
| ------------------------------- | ----------------- |
| `QR_TRANSFER_MAX_MESSAGE_BYTES` | 4 MiB (4 194 304) |
| `QR_TRANSFER_MAX_FRAMES`        | 16 384            |

## Shared fixture

`scripts/qr-transfer-fixture.mjs` prints the fixture with Node's own `crypto` and `Buffer`,
independently of any app's code. The extension and every receiver keep a byte-identical copy of its
output and pin the file's SHA-256 in their tests, next to the encoder or the collector. The
extension's copy sits in `src/domain/__tests__/fixtures/qr-transfer-frames.json`, beside
`src/domain/qr-transfer.ts`.

Changing the format means a new version in the header, a regenerated fixture and a new pinned hash
in the extension and every receiver together.

`scripts/account-transfer-vector.mjs` does the same for the single-account envelope: one account
sealed with a known code, fixed salt and IV. The extension seals the same account with that salt
and IV and must produce the vector byte for byte; a receiver must open it with the code. Every copy
is pinned by SHA-256; the extension's is `src/domain/__tests__/fixtures/account-transfer-vector.json`.

## Where it lives

Both extension entry points stay hidden while `MOBILE_TRANSFER_ENABLED` is false:

- **One account:** an item in the account's menu under Manage accounts opens a sheet like Export
  seed (`AccountTransferSheet`): password or passkey, then the codes and the confirmation code.
- **The whole wallet:** a row in Settings > Backup & Restore opens its own screen beside the backup
  file (`SettingsAccountTransfer`). The same `export_backup` runs (wallet or custom password; no
  hint, as the receiver asks right away); the envelope is shown instead of downloaded and is held
  only by that screen. The screen says which password the receiver will ask for. `BackupQrDisplay`
  draws the codes.

A receiver hands the verified text to its restore flow, which decides what each account brings:
software accounts bring their keys, watch-only accounts follow their address, and Ledger accounts
travel as their public descriptor (the Polkadot app, ed25519 and `m/44'/354'/account'/0'/offset'`),
whose key the receiver checks against the device before it signs.

## Display

How the series is shown is the sender's setting; the receiver accepts any chunk size. Current values
(`src/shared/constants.ts` in the extension) keep each code sparser than the animated signing QR the
extension already shows to Polkadot Vault (1024-byte frames, level L), and change as fast as the
metadata QR Vault reads (67 ms). A missed frame only costs another short loop, since parts arrive in
any order:

| Constant                                 | Value | Result                                                                |
| ---------------------------------------- | ----- | --------------------------------------------------------------------- |
| `QR_TRANSFER_CHUNK_BYTES`                | 512   | about 770 characters per frame                                        |
| `ACCOUNT_TRANSFER_CHUNK_BYTES`           | 256   | one account: QR version 14, 243 × 243 px, fits the popup sheet        |
| `QR_TRANSFER_ERROR_CORRECTION`           | L     | QR version 19 (93 modules)                                            |
| `QR_TRANSFER_MODULE_PX`                  | 3     | 303 × 303 px with the quiet zone                                      |
| `QR_TRANSFER_QUIET_ZONE_MODULES`         | 4     |                                                                       |
| `QR_TRANSFER_FRAME_INTERVAL_MS`          | 67    | a 20-account backup loops in about 1.2 s                              |
| `QR_TRANSFER_REDUCED_MOTION_INTERVAL_MS` | 400   | with reduced motion: under three changes a second, about 7 s per loop |

One QR version is used for the whole series, so the code never changes size between frames.
