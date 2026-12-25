---
title: 'Portfolio'
description: 'Review balances across the accounts included in your portfolio.'
---

# Portfolio

Portfolio combines the available and staked balances of accounts that are currently included in the portfolio, their reserved deposits and root dividends, and what closing their open shorts and longs would return.

## Open Portfolio

Open the account selector on Wallet Home, then select **Portfolio**. Each row shows an account label, available TAO and staked TAO, then its reserved deposits, root dividends and [lending positions](./wallet-home.md#read-the-account-summary) when it has any. Select a row to make that account active and return to Wallet Home.

## Read the total

The summary total is calculated from the accounts currently shown in Portfolio. Account filters and **Show in Portfolio** settings therefore change both the list and its total.

Balances can be masked with the wallet-wide balance visibility control. This changes what is displayed, not the underlying values.

## Change which accounts are included

Open an account's three-dot menu from the Accounts screen. Choose:

- **Hide from Portfolio** to remove it from the portfolio list and total;
- **Show in Portfolio** to include it again.

These are two states of the same setting. They do not remove the account from the wallet and do not change anything on-chain.

Use the available account filters in Portfolio to narrow the displayed set. A filtered-out account is excluded from the total while that filter is active.

## Understand account limits

Portfolio can display balances for accounts that cannot sign, including watch-only, proxy, pure proxy, and multisig accounts. A displayed balance does not mean the selected account can send or stake directly. Check the [account capability matrix](/accounts#account-capabilities) before starting an action.
