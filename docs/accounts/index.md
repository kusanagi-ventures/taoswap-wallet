---
title: 'Accounts'
description: 'Understand account types, capabilities, and account management.'
---

# Accounts

Open **Accounts** to see every account stored in the wallet. Search by label or address, use the type filters, and open the three-dot menu for account actions.

## Account types

| Type           | What it means                                                          |
| -------------- | ---------------------------------------------------------------------- |
| Software       | The wallet stores an encrypted seed and can sign after authentication. |
| Ledger         | A Ledger device stores the key and confirms each signature.            |
| Polkadot Vault | An offline Vault device signs through a QR exchange.                   |
| Watch-only     | The wallet tracks a public address but has no signing path.            |
| Multisig       | An operation needs the configured threshold of signatory approvals.    |
| Proxy          | A delegate can perform permitted actions for a real account.           |
| Pure Proxy     | A seedless on-chain account controlled through proxy relationships.    |
| Dev            | A public development key available only in Developer Mode.             |

An account can have more than one role. For example, a software account can be a proxy delegate or a multisig signatory.

## Account capabilities

This is the canonical capability summary for the wallet. **Via route** means the account cannot sign directly; a configured controller, delegate, or multisig approval path is required.

| Account type   | Receive | Send          | dApp signing  | Stake         | Locked Stake | Export Seed | Proxy controller | Multisig signatory |
| -------------- | ------- | ------------- | ------------- | ------------- | ------------ | ----------- | ---------------- | ------------------ |
| Software       | Yes     | Yes           | Yes           | Yes           | Yes          | Yes         | Yes              | Yes                |
| Ledger         | Yes     | Yes           | Yes           | Yes           | Yes          | No          | Yes              | Yes                |
| Polkadot Vault | Yes     | Yes           | Yes           | Yes           | Yes          | No          | Yes              | Yes                |
| Watch-only     | Yes     | No            | No            | View only     | View only    | No          | No               | No                 |
| Pure Proxy     | Yes     | Via route     | Via route     | Via route     | View only    | No          | No               | No                 |
| Multisig       | Yes     | Via approvals | Via approvals | Via approvals | View only    | No          | Yes              | No                 |
| Dev            | Yes     | Yes           | No            | Yes           | Yes          | No          | Yes              | Yes                |

A proxy relationship does not replace the underlying account type. Its available actions depend on the proxy type, delay, imported relationship, and whether the wallet has a valid signer or multisig route.

## Search and filter

Search by account name or SS58 address. Type filters appear only when the wallet contains at least one matching account. Select **All** to clear the filters.

## Use the three-dot menu

Open the menu on an account row to see the actions available for that account. Common actions include:

- **Rename**;
- **Copy Address**;
- **View on Explorer** on supported networks;
- **Transfer to TAOApp Mobile**, on every account (the phone adds what it supports);
- **Show in Portfolio** or **Hide from Portfolio**;
- **Remove from Wallet**.

Showing an account in Portfolio also makes it available in the Wallet Home account selector. Removing an account changes only this wallet's local data; it does not delete the on-chain address or move its funds.

Type-specific menus can also include seed export, proxy setup, multisig operations, funding, withdrawal, or destruction controls. Review the type-specific page before using an irreversible action.

## Add an account

Select **Add Account**, then choose:

1. **Generate New** for a new [Software Account](/accounts/software).
2. **Import Existing** for a seed phrase or hex seed.
3. **Watch Only** for a public address without a key.
4. **Add Proxy** for proxy discovery, import, or creation.
5. **Add Multisig** for a new or imported multisig setup.
6. **Connect Ledger** for hardware-backed accounts.
7. **Polkadot Vault** for an offline QR signer.
