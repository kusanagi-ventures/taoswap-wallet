---
title: 'Watch-only Accounts'
description: 'Track an address without storing a signing key.'
---

# Watch-only Accounts

A watch-only account lets you view an SS58 address without importing its seed or connecting its signing device.

## Add a watch-only account

1. Open **Add Account** > **Watch Only**.
2. Enter the SS58 address.
3. Set a label.
4. Select **Add**.

## What you can do

You can receive TAO, view available balances, open existing staked positions, and include the address in Portfolio. **Send** remains visible on Wallet Home but is disabled, and transaction actions cannot be signed.

Watching an address does not give the wallet control of it. To move funds or change stake, use the original software seed, Ledger, Polkadot Vault, proxy controller, or multisig signatories.

## Upgrade a tracked address

When the same address belongs to a supported signing source, add that source through its normal import flow. The wallet supports upgrading a matching watch-only row when you:

- connect the matching [Ledger](./ledger.md) account;
- scan the matching [Polkadot Vault](./polkadot-vault.md) account;
- import the address as a verified [Pure Proxy](./pure-proxy.md).

Check the displayed address before confirming an upgrade.
