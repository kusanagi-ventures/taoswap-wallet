---
title: 'Security Settings'
description: 'Change your wallet password, configure passkey unlock, and control Taoswap Wallet auto-lock behavior.'
---

# Security Settings

## Change the wallet password

1. Enter your current password
2. Enter a new password that meets the [strength requirements](../security-model.md#password-requirements)
3. Confirm the new password
4. Tap "Change Password"

After a successful change, you're optionally prompted to set up or update passkey unlock.

A copy of the wallet made before the change, such as a backup or one left in the browser's own files, still opens with the password of its time. If someone may know that password, move your funds to a new wallet.

## Set up or turn off passkey unlock

Passkey uses your device's biometric sensor (fingerprint, face) or a hardware security key to unlock the wallet without typing a password.

This option appears only when the browser supports WebAuthn with the PRF extension.

**Enabling passkey:**

- Requires the side panel display mode (the wallet will prompt you to switch if you're in popup mode)
- Enter your wallet password to authorize the enrollment
- Complete the biometric/device prompt

**Disabling passkey:**

- Authenticate with password or passkey
- Confirm in the dialog

If the browser supports WebAuthn but not the PRF extension, a sheet explains the limitation.

## Adjust auto-lock and lock now

Set the number of minutes of inactivity before the wallet locks itself. Enter a value and tap "Save."

"Lock Wallet Now" immediately locks the wallet and returns to the lock screen.

Technical details on how auto-lock works internally: [Security Model](../security-model.md#auto-lock).
