---
title: 'Staked Positions'
description: "View and manage the selected account's existing subnet positions."
---

# Staked Positions

Staked Positions shows the existing stake for one selected account. It does not combine positions from several accounts into one list.

## Open Staked Positions

Select **Staked positions** on [Wallet Home](./wallet-home.md). The account that was active on Home is selected first.

## Choose an account

Open the account selector to change the account whose positions are displayed.

- Search by account name or address.
- Select **Balance** to show accounts with available TAO.
- Select **Staked** to show accounts with an existing stake balance.
- Use both filters together when you need accounts that match both conditions.

Each account row can show its available balance and staked summary. Selecting an account refreshes the positions for that account only.

## Find a position

Positions are grouped by subnet. A subnet row combines all validator or hotkey entries for the selected account on that subnet.

Search by:

- subnet name;
- netuid;
- token symbol.

The bottom summary shows the total TAO value of the displayed account's positions. When price data is available, the wallet also shows the fiat value in your selected currency.

## Open position details

Select a subnet row to see:

- total subnet token amount;
- TAO value;
- available and locked amounts, when a lock exists;
- each validator or hotkey entry;
- the amount and value held with each validator.

When a subnet has more than one validator entry, review the validator list before choosing Sell or Swap. The next form asks which position to use instead of assuming one validator.

## Manage a position

From the position details sheet, choose:

- **Buy** to add stake on the selected subnet;
- **Sell** to remove stake;
- **Swap** to move stake to another subnet or validator;
- **Lock** to open conviction-based lock controls.

The selected subnet is carried into the next screen. You still review the account, validator, amount, price protection, fee, and signer before confirming. See [Staking](./staking.md) and [Locked Stake](./locked-stake.md).

## Watch-only and routed accounts

A watch-only account can display its positions, but it cannot sign Buy, Sell, Swap, or Lock. Proxy, pure proxy, and multisig accounts can also display positions even when no valid signing route is available.

Buy, Sell, and Swap can use a supported proxy, controller, or multisig route. Locked Stake actions currently require a directly signing account. Check the [account capability matrix](/accounts#account-capabilities) and the signer shown on the review screen.

If an operation needs multisig approvals or a delayed proxy announcement, continue it from [Pending Operations](./pending-operations.md).

## Loading, empty, and error states

- A loading indicator appears while the wallet reads the selected account's positions.
- **No staked positions** means no positions were returned for that account.
- An error message means the position request failed. Check the network connection, switch accounts and back, or reopen the screen to retry.

## Related pages

- [Wallet Home](./wallet-home.md)
- [Staking](./staking.md)
- [Locked Stake](./locked-stake.md)
- [Pending Operations](./pending-operations.md)
- [Account capabilities](/accounts#account-capabilities)
