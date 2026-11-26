---
title: 'Software Accounts'
description: 'Create, import, export, and remove an encrypted software account.'
---

# Software Accounts

A software account stores its seed inside the wallet's encrypted vault. It can sign after you authenticate with the wallet password or passkey.

## Create an account

1. Open **Add Account** > **Generate New**.
2. Choose the seed phrase length.
3. Write the words down in order and store them offline.
4. Check the displayed address and enter a label.
5. Confirm the seed phrase when asked, or select **Skip Verification** and confirm **Skip & Add Account**. Skipping is available only when adding an account to an existing unlocked wallet; initial wallet creation still requires verification.
6. Add the account.

After a successful Copy action, the wallet asks you to acknowledge a warning to clear the clipboard after storing the recovery phrase safely. The wallet does not clear the clipboard automatically. Do not use the clipboard as long-term storage.

## Import an account

1. Open **Add Account** > **Import Existing**.
2. Enter a BIP-39 seed phrase or hex seed.
3. Check the derived address.
4. Enter a label and select **Import**.

Validation errors appear before import when the seed format is not accepted.

## Export the seed

1. Open the software account's three-dot menu.
2. Select **Export Seed**.
3. Authenticate with the wallet password.
4. Record the phrase or hex seed offline.
5. If you use Copy, acknowledge the clipboard warning and clear the clipboard after storing the secret safely.
6. Close the screen.

Anyone with this phrase can control the account. TAOApp Wallet cannot recover it for you.

## Transfer to TAOApp Mobile

1. Open the account's three-dot menu and select **Transfer to TAOApp Mobile**. Every account has it; the phone adds what it supports and says why when it cannot.
2. Authenticate with the wallet password or passkey.
3. On the phone, tap **Transfer from extension** when adding an account, and scan the QR codes.
4. Select **Show confirmation code** and enter the 16 digits on the phone. The account is added.

The code replaces the QR codes on screen. Anyone who sees both can take the account, so do not show them in a screen share.

## Remove the account

Open the account menu and select **Remove from Wallet**. This removes the local encrypted copy but does not change the address or funds on-chain. Confirm that you have a working seed backup before removal.
