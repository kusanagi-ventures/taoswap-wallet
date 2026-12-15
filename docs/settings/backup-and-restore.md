---
title: 'Backup and Restore'
description: 'Create an encrypted Taoswap Wallet backup, restore a .tawb backup file, or bring your accounts from TAOApp Wallet.'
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
with older wallets is not implied.

New software profiles export complete typed recovery data from Manage accounts >
Export seed: the key type and either a mnemonic with its exact optional recovery
passphrase, or a 32-byte seed. Select that key type when pasting the complete export
into Import Account. The recovery passphrase is distinct from the wallet password;
spaces and Unicode characters are significant. Keep the complete export together.

## Restore from a backup file

The restore flow is part of [Onboarding and Access](../onboarding-and-access.md#restore-from-a-backup). From settings, the "Restore Wallet" option navigates to that same flow.

## Coming from TAOApp Wallet

Taoswap Wallet reads TAOApp Wallet's backup format, so it restores a `.tawb` file that TAOApp
Wallet created. The two extensions have different extension IDs, and the browser keeps their
data apart: nothing moves from one to the other by itself.

1. In TAOApp Wallet, open Settings > Backup & Restore > Backup Wallet and create the `.tawb` file.
2. In Taoswap Wallet, choose **Restore from Backup** on the welcome screen, or "Restore Wallet" in Settings > Backup & Restore.
3. Select the file and enter its backup password.

Restoring replaces any wallet already set up in Taoswap Wallet, including its accounts,
permissions, and settings. To keep that wallet, add each account from its recovery phrase with
**Add Account** > **Import Existing** instead; on a new install, **Import Existing Wallet** on the
welcome screen imports the first one. Ledger and Polkadot Vault accounts are added again from
their device.

Keep TAOApp Wallet and its backup until every account appears in Taoswap Wallet with the
expected balance.
