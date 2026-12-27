---
title: 'Wallet Home'
description: 'Use the wallet home screen, switch accounts, and open common actions.'
---

# Wallet Home

The home screen is the first screen you see after unlocking the wallet. It shows one selected account at a time.

## Choose an account

The account selector at the top shows the active account, its status, and any type badges. Open it to switch accounts, open the full [Portfolio](./portfolio.md), add an account, or manage existing accounts.

Badges identify special account types such as Ledger, Polkadot Vault, Watch-only, Proxy, Pure Proxy, Multisig, or Dev. A proxy badge can also show the proxy type and delay.

## Read the account summary

The large amount is the combined value shown for the selected account. The rows below it separate that value into:

- **Available TAO**: TAO that is not currently staked;
- **Reserved deposits**: TAO the network holds as deposits, for example for a proxy or a multisig operation, and gives back once they end, when there is any;
- **Staked positions**: existing subnet positions for this account;
- **Root dividends**: what the account's root stake has earned and can still claim, when there is any;
- **Lending positions**: what closing this account's open shorts and longs now would return, when it has any;
- **Account details**: type-specific information and controls, when available.

A row shows a dash when its amount could not be read. The large amount shows one too when the available TAO, the stake or the lending positions could not be read, rather than a total that leaves them out.

Select **Staked positions** to open [Staked Positions](./staked-positions.md). This only opens a view; it does not submit a transaction.

Select **Root dividends** to claim them, one validator at a time. See [Claim root dividends](./staking.md#claim-root-dividends).

Select **Lending positions** to list them by subnet. Opening a position moves its collateral out of **Available TAO** or **Staked positions**, so the wallet counts here what closing it now would return, as the network itself quotes it, interest and trade against the pool included: TAO for a short, alpha for a long, priced like the alpha you stake. A position that no longer pays for its own closing counts for nothing. A lock on the alpha of a long can keep you from closing it yourself: it then counts for what the network would leave of it at its end. The root stake behind a short stays in **Staked positions**, and only the short's gain or loss appears here. The row shows a dash when the positions could not be read.

## Start an action

- **Buy** adds stake to a subnet.
- **Sell** removes stake from a position.
- **Swap** moves stake between subnets or validators.
- **Send** starts a TAO transfer.
- **Receive** shows the selected account's address and QR code.
- **Lock** opens [Locked Stake](./locked-stake.md).

These actions are separate. In particular, **Lock** changes conviction-based locked stake; it is not another name for Buy.

An action can be disabled when the selected account cannot sign it. For example, a watch-only account can receive and display positions, but it cannot sign a Send or staking transaction. See the [account capability matrix](/accounts#account-capabilities) for the supported account types.

## Open full screen

Select the button beside the menu to open the wallet in a tab of its own. In a wide window the home stays on the left with the account's staked positions on the right, and what you select on the left opens on the right. Choosing another account there leaves the screen that was open for the former one.

## Check the connection

The status dot beside the account area shows whether the wallet can reach the selected network. Select it to open [Network Settings](./settings/network.md). Balance and staking data may be unavailable or stale while the endpoint is not responding.

## Use the home tour

The wallet offers a short tour after the first account is added. Follow the highlighted controls to learn where account switching, balances, actions, pending requests, and settings are located. You can close the tour without changing wallet data.

## Open pending requests

When a dApp request is waiting, Home can show a warning row and a badge on the Home tab. Open the row to review the request under [Sites and Permissions](./sites-and-permissions.md).
