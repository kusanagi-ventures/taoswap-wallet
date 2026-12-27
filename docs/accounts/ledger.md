---
title: 'Ledger Wallet for Bittensor'
description: 'Connect Ledger accounts and confirm wallet or dApp signatures on the device.'
---

# Ledger Accounts

Ledger keeps the private key on the hardware device. Taoswap Wallet prepares the request, and Ledger confirms and signs it.

## Connect Ledger

1. Open **Add Account** > **Connect Ledger**, or choose **Load from Ledger** during first setup.
2. Connect the device and allow the browser USB/HID prompt.
3. Open the Polkadot app on Ledger.
4. Wait until the wallet reports that the device is ready.
5. Select one or more account rows after checking the index, address, balance, and stake summary.
6. Use **Load More** or load a specific index when the account is not in the first group.

## Confirm wallet actions

For Send, staking, proxy, multisig, or other wallet actions, continue through the wallet's normal review screen. Keep the Polkadot app open and confirm the request on Ledger when prompted.

## Confirm a dApp request

A dApp signature opens a separate approval window. Review the requesting site, account, transaction, execution method, and fee there. When you approve, confirm the signature on Ledger.

The separate window belongs to the dApp approval flow. Normal wallet actions remain in the popup, the side panel or the full screen.

## Troubleshoot the connection

- Reconnect the cable and unlock the device.
- Open the Polkadot app before retrying.
- Close another wallet or tab that may be using the device.
- Approve a new browser device prompt if the previous permission was removed.

Ledger accounts use ed25519 in Taoswap Wallet. Their seed cannot be exported from the wallet.

## Related pages

- [Onboarding and Access](../onboarding-and-access.md)
- [Approval Flow](../approval-flow.md)
- [Account capabilities](/accounts#account-capabilities)
