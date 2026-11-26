---
title: 'Locked Stake'
description: 'View and manage locked subnet stake.'
---

# Locked Stake

Locked stake is stake that cannot be freely sold or unstaked.

Use locked stake when you need to see which subnet stake is locked, add more stake to a lock, move a lock to another validator, or change a lock between decaying and perpetual.

## Open locked stake

Open **Locked Stake** from the staking area or use **Lock** from the wallet home screen when the selected account supports lock actions.

If **Lock** is disabled, the selected account cannot sign that lock action directly. Switch to a directly signing software, Ledger, Polkadot Vault, or dev account.

## Choose the account

Locked stake belongs to the selected account.

Before you lock more stake or move a lock, check the account selector. Proxy, pure proxy, multisig, and watch-only accounts can be used to view lock information, but the current action flow does not route lock changes through those account types.

Pure proxy accounts do not sign by themselves. The wallet blocks the action instead of asking you to sign an invalid transaction.

## Read a locked position

Each locked position can show:

- subnet name;
- validator or hotkey;
- locked amount;
- whether the lock is decaying or perpetual;
- conviction or decay information, when available.

Tap a locked position to open its details.

## Understand decaying and perpetual locks

A decaying lock becomes less restrictive over time.

A perpetual lock does not decay until you change it back. Treat a perpetual lock carefully because it can keep stake unavailable for selling or unstaking.

## Lock more stake

Use **Lock** or **Lock More** to add more stake to a subnet lock.

1. Choose the account.
2. Choose the subnet.
3. Choose the validator or keep the validator that the wallet filled in.
4. Enter the amount.
5. Choose **Decaying** or **Perpetual**.
6. Review the warning and fee.
7. Sign only if the account, subnet, validator, and amount are correct.

If the selected subnet already has a lock, the wallet can prefill the current validator and mode. You can still adjust them before signing.

## Move a lock

Use **Move Lock** to move locked stake from one validator to another.

Enter or pick the destination validator. The wallet may warn you that conviction can reset when the lock moves to a validator with a different owner. Read that warning before continuing.

## Change perpetual mode

Use the perpetual action to switch a lock between decaying and perpetual.

When you open this from an existing lock, the wallet already knows the subnet and current mode. Review the change before you sign.

## How locked stake affects selling

Locked stake reduces the amount you can sell.

For example, if a subnet has 10 TAO worth of stake and 4 TAO is locked, only the unlocked part can be sold. If a lock is perpetual, the locked part stays unavailable until you change the lock.

## Signing lock actions

Lock actions use the signer shown on the review screen.

Software accounts may ask for a password or passkey. Ledger and Polkadot Vault accounts ask you to confirm on the device. Keep the wallet open until the result screen appears.

For proxy, pure proxy, and multisig staking actions that are not lock actions, use [Staking](./staking.md), [Proxy Accounts](./accounts/proxy.md), [Pure Proxy Accounts](./accounts/pure-proxy.md), and [Multisig Accounts](./accounts/multisig.md).

## Related pages

- [Staking](./staking.md)
- [Staked Positions](./staked-positions.md)
- [Proxy Accounts](./accounts/proxy.md)
- [Pure Proxy Accounts](./accounts/pure-proxy.md)
- [Multisig Accounts](./accounts/multisig.md)
- [Staking Settings](./settings/staking.md)
- [Pending Operations](./pending-operations.md)
