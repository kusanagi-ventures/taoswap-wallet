---
title: 'Security Settings'
description: 'Change your wallet password, unlock with Touch ID, Windows Hello or a security key, and control Taoswap Wallet auto-lock behavior.'
---

# Security Settings

## Change the wallet password

1. Enter your current password
2. Enter a new password that meets the [strength requirements](../security-model.md#password-requirements)
3. Confirm the new password
4. Tap "Change Password"

The change turns your passkey off, and the wallet offers to set up a new one.

A copy of the wallet made before the change, such as a backup or one left in the browser's own files, still opens with the password of its time. If someone may know that password, move your funds to a new wallet.

## Unlock with Touch ID, Windows Hello or a security key

A passkey does the work of your password: your fingerprint, your face, or a hardware security key opens the wallet and confirms your transactions. Your password keeps working.

This option appears only when the browser supports WebAuthn with the PRF extension.

**Enabling it:**

- The wallet offers it once, for a new wallet or after you unlock with your password, with this device's Touch ID or Windows Hello. You can also enable it here at any time, with your wallet password.
- Security keys are enabled here only.
- Give your fingerprint once. A security key may ask for a second touch.
- On a Mac, keep the passkey in iCloud Keychain. From Chrome 153, you can also keep it in Google Password Manager. A sheet tells you when the wallet cannot use the place you chose.

**Using it:**

- Open the locked wallet: Touch ID or Windows Hello asks by itself. Dismiss it to type your password instead.
- When the wallet locks in a window that stays open, press the button. A security key always waits for the button.

**Disabling it:**

- Authenticate with your password or your passkey
- Confirm in the dialog

In the popup, this needs macOS or Windows, and Chrome 132 or a later browser built on it. Elsewhere, use the side panel or the full screen.

## Adjust auto-lock and lock now

Set the number of minutes of inactivity before the wallet locks itself. Enter a value and tap "Save."

"Lock Wallet Now" immediately locks the wallet and returns to the lock screen.

Technical details on how auto-lock works internally: [Security Model](../security-model.md#auto-lock).
