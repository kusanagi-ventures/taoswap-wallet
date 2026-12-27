---
title: 'Onboarding and Access'
description: 'Create, import, restore, and unlock Taoswap Wallet.'
---

# Onboarding and Access

## Choose a first setup path

When no wallet exists, choose one option on the welcome screen:

- **Create New Wallet**;
- **Import Existing Wallet**;
- **Load from Ledger**;
- **Load from Polkadot Vault**;
- **Restore from Backup**.

The first-launch tour points out these choices and the display controls. Closing it does not select an account or create a wallet.

## Create a new wallet

1. Set a password that meets the [password requirements](./security-model.md#password-requirements).
2. Choose a 12, 15, 18, 21, or 24-word seed phrase.
3. Write the phrase down and store it offline.
4. Name the account.
5. Confirm the phrase word by word.
6. Optionally enroll a passkey.

The wallet is created only after seed phrase verification succeeds.

## Import an existing wallet

Set a wallet password, then enter a BIP-39 seed phrase or hex seed. Check the derived address, name the account, and finish the import. Optional passkey setup follows.

## Set up with Ledger

Set a wallet password, connect the Ledger, allow the browser device prompt, and open the Polkadot app. Select one or more device accounts after checking their indexes, addresses, and balances. See [Ledger Accounts](./accounts/ledger.md).

## Set up with Polkadot Vault

Set a wallet password, scan the address QR from the offline Vault device, check the address, and name the account. The browser may ask for camera permission before the first scan. See [Polkadot Vault Accounts](./accounts/polkadot-vault.md).

## Restore from a backup

1. Select the encrypted `.tawb` backup file.
2. Enter the backup password.
3. Review the creation date, account count, and password hint, if present.
4. Keep the current wallet password, reuse the backup password, or set a new password when the screen offers those choices.
5. Confirm the restore warning if a wallet already exists.

The backup is checked and decrypted locally.

Coming from TAOApp Wallet? See [Coming from TAOApp Wallet](./settings/backup-and-restore.md#coming-from-taoapp-wallet).

## Unlock the wallet

Enter the wallet password, or use Touch ID, Windows Hello or a security key once you have [enabled it](./settings/security.md#unlock-with-touch-id-windows-hello-or-a-security-key). After repeated failed attempts, wait for the lockout timer before trying again.

Pending dApp requests can appear on the lock screen. Unlocking lets you review them; it does not approve them automatically.

## Use popup, side panel or full screen

Popup opens from the browser toolbar and closes when focus moves away. Side panel stays beside the current browser page. Wallet features are available in both modes, except that the popup takes a passkey only on macOS and Windows, from Chrome 132.

Change the mode from the welcome screen, lock screen, or **Settings** > **Appearance**.

From either one, **Open full screen**, beside the menu of the home screen or on the lock screen, opens the wallet in a tab of its own. In a wide window the home stays on the left, and what you open shows on the right. The extension icon still opens the mode you chose.

## Learn the home screen

After the first account is ready, the wallet offers a home tour. It introduces account switching, balances, actions, pending requests, and settings. See [Wallet Home](./wallet-home.md) for the full guide.

## Recover when you forgot the password

There is no server-side password reset. Restore an encrypted backup, re-import accounts from their seed phrases or devices, or use **Delete Wallet and Start Over**. Deletion requires typing `DELETE` and removes the wallet from the extension for good.
