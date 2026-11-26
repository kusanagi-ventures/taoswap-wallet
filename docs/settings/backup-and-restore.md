---
title: 'Backup and Restore'
description: 'Create an encrypted TAOApp Wallet backup or restore the wallet from a .tawb backup file.'
---

# Backup and Restore

## Export an encrypted backup

From Settings > Backup & Restore > Backup Wallet:

1. Choose password mode: use the wallet password or set a custom backup password
2. If custom: enter and confirm the backup password (with strength indicator)
3. Optionally add a password hint (stored in the backup file, visible on restore)
4. Optionally change the filename (defaults to a timestamped name with .tawb extension)
5. Tap "Create & Download Backup"

The .tawb file contains the encrypted vault. The receiving wallet must support its
format version and every included account type. Legacy-only exports retain format
v1. A backup containing a new SDK software profile uses format v2; compatibility
with older wallets or TAOApp Mobile is not implied.

New software profiles export complete typed recovery data from Manage accounts >
Export seed: the key type and either a mnemonic with its exact optional recovery
passphrase, or a 32-byte seed. Select that key type when pasting the complete export
into Import Account. The recovery passphrase is distinct from the wallet password;
spaces and Unicode characters are significant. Keep the complete export together.

## Transfer to TAOApp Mobile

From Settings > Backup & Restore > Transfer to TAOApp Mobile:

1. Choose password mode: use the wallet password or set a custom backup password
2. Tap "Show QR Codes"
3. On the phone, open TAOApp and tap "Transfer from extension" (when adding an account, or in More > Backup & Restore), then point the camera at the codes
4. When the phone asks for the "Extension password", enter the password you chose in step 1

For a single account, use "Only one account?" at the top of this page: it opens Manage accounts, where the account's menu has Transfer to TAOApp Mobile.

New-profile account transfers also require a recipient that supports format v2 and
the selected crypto profile. The QR frame transport is unchanged; it does not make
an older recipient compatible with the encrypted contents.

The codes carry the same encrypted backup as a .tawb file and change many times a second (under three times a second when the system asks for reduced motion); the phone takes them in any order. Anyone who sees or records them gets that encrypted backup, so do not show them in a screen share. Tap "Done" to close them.

On the phone, accounts with keys bring their keys, watch-only accounts follow their address, and Ledger accounts are added for a Bluetooth Ledger (Nano X, Stax, Flex) to connect later. Ledger Nano S and Nano S Plus have no Bluetooth and are not offered; multisig and proxy accounts are not supported on the phone yet.

## Restore from a backup file

The restore flow is part of [Onboarding and Access](../onboarding-and-access.md#restore-from-a-backup-file). From settings, the "Restore Wallet" option navigates to that same flow.
