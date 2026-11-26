---
title: 'Bittensor Pure Proxy Accounts'
description: 'Use a seedless account controlled by one or more delegate accounts.'
---

# Pure Proxy Accounts

A pure proxy is an account with no seed phrase in the wallet.

It can hold funds and stake, but it cannot sign by itself. A controller account signs for it through a proxy relationship. A multisig can also control a pure proxy.

## What a pure proxy is for

Use a pure proxy when you want an account that can be controlled without exposing a normal seed phrase.

Common uses:

- keep stake under a pure proxy while a controller signs day-to-day actions;
- let a multisig control an account that owns funds or stake;
- separate the account that owns assets from the account that signs.

Do not remove every controller unless you have a recovery plan. If no controller can act for the pure proxy, funds and stake can become difficult or impossible to move.

## Create a pure proxy

Open **Add Account** > **Add Proxy** > **Create Pure Proxy**.

1. Pick the controller account.
2. Choose the proxy type.
3. Choose the delay.
4. Decide who pays fees if the screen offers that setting.
5. Review the fee.
6. Sign.

After confirmation, the pure proxy appears in the account list. It may look like a normal account, but it still cannot sign by itself.

## Use a pure proxy with multisig

You can create or attach a pure proxy from a multisig.

Open the multisig account, use its menu, and open proxy setup.

You can:

- create a new pure proxy controlled by the multisig;
- attach an existing pure proxy to the multisig.

After setup, the multisig can approve operations for the pure proxy. The pure proxy owns the funds or stake. The multisig members approve what happens to them.

## Stake with a pure proxy

To stake through a pure proxy:

1. Make sure the pure proxy is imported.
2. Make sure the controller account or controlling multisig is also in the wallet.
3. Open **Buy**, **Sell**, or **Swap**.
4. Select the pure proxy in the account picker.
5. If the wallet asks you to choose a controller or signing option, select the one you want to use.
6. Fill in the subnet, validator, and amount.
7. Continue to review.
8. Check that the pure proxy is the account whose stake changes.
9. Check that the signer is the controller or multisig member you expect.
10. Sign or start the multisig approval.

The resulting stake belongs to the pure proxy. The controller does not receive the stake.

The review screen shows the fee payer. Depending on how the proxy was created, the pure proxy or its controller can pay the network fee.

## Multisig staking with a pure proxy

If a multisig controls the pure proxy, staking uses the multisig operation flow.

1. Open the multisig account.
2. Start a new operation.
3. Choose **Stake**, **Unstake**, or **Swap Stake**.
4. Turn on **Execute via Proxy**.
5. Choose the pure proxy.
6. Fill in the staking details.
7. Submit the first approval.
8. Let the other members approve it from [Pending Operations](../pending-operations.md).

The multisig approval controls the action, but the pure proxy is still the account whose stake changes.

## Read pure proxy details

The pure proxy details page shows:

- controller accounts;
- proxy type;
- delay;
- owner or multisig relationship, when available;
- verification status;
- actions the wallet can perform for that pure proxy.

If verification says the pure proxy is not owned by the expected controller, stop and check the relationship before sending funds or staking.

If no controller or controlling multisig is available in the wallet, you can still view the pure proxy, but transaction actions remain unavailable.

## Actions you can take

Depending on the relationship, the wallet may let you:

- send funds from the pure proxy;
- stake, sell, or swap through a controller;
- add another proxy type;
- revoke proxy types;
- transfer ownership;
- destroy the pure proxy.

Destroying a pure proxy is permanent after it is finalized on-chain. Do not use it unless you are sure the pure proxy no longer needs to exist.

## Things to check before signing

- Which account owns the funds or stake?
- Which controller signs?
- Is the proxy type allowed to perform this action?
- Is there a delay?
- If a multisig is involved, has the operation been approved by enough members?

## Related pages

- [Staking](../staking.md)
- [Staked Positions](../staked-positions.md)
- [Proxy Accounts](./proxy.md)
- [Multisig Accounts](./multisig.md)
- [Pending Operations](../pending-operations.md)
