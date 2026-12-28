---
title: 'Bittensor Staking Wallet Guide'
description: 'Stake, unstake, swap, and manage subnet positions from the wallet.'
---

# Staking

Use staking when you want to buy stake, sell stake, or move stake between Bittensor subnets and validators.

The wallet supports normal, proxy, pure proxy, and multisig accounts. Before you confirm, check who owns the stake and who signs the transaction.

Locked stake has its own rules. See [Locked Stake](./locked-stake.md).

To review stake you already own before starting an action, open [Staked Positions](./staked-positions.md).

## Open staking

You can open staking from:

- the wallet home screen with **Buy**, **Sell**, or **Swap**;
- a subnet or validator in [Staked Positions](./staked-positions.md);
- a subnet page in [Discover](./discover.md).

If you open staking from a subnet or position, the wallet fills in part of the form for you. You can still change the account, subnet, validator, or amount before you continue. An amount you type stays as typed until you pick another subnet or account.

## Choose the account first

Use the account selector at the top of the staking screen.

The selected account controls what the staking action means:

| Account you select | What happens                                                                                 |
| ------------------ | -------------------------------------------------------------------------------------------- |
| Normal account     | The account stakes directly and signs the transaction itself.                                |
| Proxy account      | The wallet can stake for the real account through the selected proxy relationship.           |
| Delegate account   | If this account is a delegate for another account, the wallet can show **Act on behalf of**. |
| Pure proxy         | The pure proxy owns the stake, but a controller account signs for it.                        |
| Multisig           | The wallet sends you to a multisig operation instead of signing immediately.                 |

If an account cannot be used for staking, the wallet marks it as unavailable and explains why. A pure proxy without an imported controller, for example, cannot sign anything by itself.

## Stake with a proxy account

Use a proxy when you want the stake to belong to one account, but another account signs the transaction.

1. Open **Buy**, **Sell**, or **Swap**.
2. Open the account selector.
3. Pick the account that has the proxy relationship.
4. If the wallet shows **Execute as proxy**, turn it on.
5. Tap the delegate row in **Select delegate** if there is more than one option.
6. Fill in the subnet, validator, and amount.
7. Tap **Continue**.
8. On the review screen, check both labels.
9. Sign only if those two accounts are correct.

**On behalf of** is the account whose stake will change. **Signing as** is the account that will sign.

If the proxy has a delay, the first transaction may only announce the action. The review lists the deposit that this announcement reserves on the proxy, given back once the action is executed or cancelled, and refuses to sign when the proxy cannot pay it. The wallet then shows the operation in [Pending Operations](./pending-operations.md) until it can be executed.

## Act on behalf of another account

Sometimes the account you selected is a delegate for someone else's real account. In that case the wallet can show **Act on behalf of**.

Turn it on when you want the selected account to sign, but the staking change should apply to the real account.

Before signing, check the review screen carefully. The wallet shows the real account separately from the signer so you do not accidentally stake for the wrong account.

## Stake with a pure proxy

A pure proxy has no seed phrase and cannot sign by itself. It can still own stake.

To stake with a pure proxy:

1. Make sure the pure proxy is imported in the wallet.
2. Make sure at least one controller account for that pure proxy is also in the wallet.
3. Open **Buy**, **Sell**, or **Swap**.
4. Pick the pure proxy from the account selector.
5. If there is more than one controller, choose the one you want to sign with.
6. Fill in the staking form and continue.
7. On the review screen, check that the pure proxy is the account being changed and the controller is the signer.

The stake belongs to the pure proxy, not to the controller. The controller only submits the transaction.

## Stake with multisig

Multisig staking is not a one-click signature. It creates a multisig operation that must be approved by enough members.

When you choose a multisig account in staking, the wallet can open the multisig flow for the same action. The operation type is prefilled as **Stake**, **Unstake**, or **Swap Stake**.

In the multisig form:

1. Pick the signing member from the accounts available in this wallet.
2. Fill in the hotkey, subnet, amount, and any protection settings shown.
3. If the multisig should act through a proxy or pure proxy, turn on **Execute via Proxy** and choose the proxy account.
4. Review the fee and deposit information.
5. Submit the first approval.
6. Ask the other members to approve it from [Pending Operations](./pending-operations.md).

If the multisig controls a pure proxy, the stake belongs to the pure proxy. The multisig only approves the action.

## Buy stake

Use **Buy** when you want to add stake.

You choose:

- account;
- subnet;
- validator;
- amount;
- slippage or limit settings when the wallet shows them;
- proxy execution, if available for the selected account.

For non-root subnets, the wallet may require price protection before you continue. This helps avoid sending a transaction with a stale or unsafe price.

When the validator picker offers **Recommended Validator**, selecting it lets the wallet use its recommended eligible validator. On Finney, that is Kusanagi's validator (hotkey `5CszMVts9ueMUSKdAwLFSLT7u4oyxN7fUBpo8Z3ETw1ggMUV`); Kusanagi publishes Taoswap Wallet. Open the validator details if you want to choose a specific hotkey instead.

The names of the validators that Taoswap recommends, and Taoswap's own, print on their own keys alone. Another validator whose name reads the same shows its address instead.

## Sell or unstake

Use **Sell** when you want to remove stake.

You can sell from a single validator position or, when the screen offers it, from all available positions on a subnet.

**Use all positions** includes eligible validator entries for the selected source. Dust positions are excluded: sell each one alone. For a same-subnet swap, a position already using the destination validator is also excluded. Through a proxy with a delay, a sale or a swap to another subnet takes one position at a time. A sale from Root can still take them all.

If part of the position is locked, the wallet only lets you sell what is available. If the locked amount blocks the action, the screen explains the limit.

When a partial sale leaves less than the network's minimum with a validator you do not own, the network sells the rest too, without a price limit. The review screen then shows how much goes with your sale.

## Swap stake

Use **Swap** when you want to move stake from one subnet or validator to another.

Choose the source position, destination subnet or validator, and amount. Between two subnets, the price protection below applies whether or not the validator changes. Within one subnet, the stake changes validator without a trade, so it has no price to protect.

## Claim root dividends

TAO staked on root earns a share of the basket of subnet tokens that its validator holds. **Root dividends** on [Wallet Home](./wallet-home.md) is what those shares are worth, and opens the list of your validators with what a claim would pay now for each.

A claim uses up all the shares that the account holds in that validator's basket and stakes the TAO on root with the same validator. It pays nothing to your available balance. Shares that you bought in the basket go with the others: the network keeps them and your dividends as one balance.

- **Too little to claim yet**: the network takes nothing under its minimum, so the wallet offers no claim there. The amount beside it is what the shares are worth, and it keeps adding up.
- **Costs more than it pays for now**: the network fee is higher than what you would receive. You can still claim, and the review says it again.

The network does not sell the positions of a basket that are too small: your part of them stays with its other holders, and the review says about how much that is. It can be a third of a small claim and next to nothing of a large one.

The fee is paid from available TAO, never from what is claimed. Just before signing, the wallet asks the network again what the claim would pay. It does not sign one that would take nothing, nor one that pays over 1% less than you reviewed.

A watch-only account signs its claims through a proxy whose type allows them, when this wallet holds the delegate. With a proxy that has a delay, the review also shows the fee to execute the claim later. A multisig, or a Pure Proxy that one controls, creates an operation with the claim already filled in. What such a claim pays is not checked again when it is executed.

## Set price protection

For market-sensitive actions, open the advanced price control and choose either a slippage tolerance or a custom limit price.

- **Slippage tolerance** sets the maximum price movement accepted by the transaction, from 0.1 to 10%.
- **Limit Price** sets the worst rate you are willing to accept: 0.1 to 10% above the market price for a purchase, below it for a sale. The wallet signs the price you type, to its ninth decimal.
- **Allow Partial** permits the chain to complete the acceptable part when the full amount cannot execute within the limit.

An order goes to the network at once and does not wait for a price. With a limit under the market for a purchase, or over it for a sale, the network would refuse it, so the form says why and holds the order back. A tolerance or a price outside its range holds it back too. When a large order moves the price past the limit you typed by itself, the review says whether the network will refuse it or make only part of it.

Allowing partial execution can leave some stake in the source position. Leaving it off can cause the whole action to fail if the complete amount no longer satisfies the limit.

A dust position, worth less than the chain's minimum stake, cannot be swapped. It can be sold, whole only: the chain asks no minimum of a sale that empties its position. Under about 0.000002 TAO the chain refuses that sale too, since the pool cannot buy its fee.

## Check the estimate

Before confirmation, review the estimated amount you will receive, price impact, slippage or limit price, and whether partial execution is allowed. Estimates can change before the transaction reaches the network.

## Review before signing

The review screen is the last place to catch mistakes.

Check:

- account whose stake will change;
- account that signs;
- proxy or pure proxy option, if used;
- subnet;
- validator or hotkey;
- amount;
- estimated fee;
- fee payer and fee payer balance;
- fee breakdown;
- estimated result and price impact;
- slippage or custom limit price;
- whether partial execution or use-all-positions is enabled;
- delayed proxy warning, if shown;
- multisig approval details, if shown.

If something looks wrong, go back and edit the form. Do not sign until the review screen matches what you intended to do.

## Sign the transaction

Signing depends on the account type.

Software accounts may ask for a password or passkey. Ledger and Polkadot Vault accounts ask you to confirm on the device. Proxy and pure proxy staking still needs a real signer. Multisig staking needs enough member approvals before it is complete.

Keep the wallet open until the result screen appears. If you close it before, open it again: it tells you of each transaction that you have not seen the end of, with its amount, its subnet and its time.

For Polkadot Vault, scan the transaction QR on the offline device, approve it there, then select **Scan signed QR** in the wallet. For Ledger, keep the Polkadot app open and verify the request on the hardware screen.

## Complete a delayed proxy action

A delayed proxy action has two chain stages:

1. Review the staking action, signer, real account, proxy type, delay, and fee payer.
2. Sign the announcement transaction.
3. Open [Pending Operations](./pending-operations.md) and find the announced action.
4. Wait for the block-based countdown to reach the ready state.
5. Reopen the operation and review it again.
6. Select the available execute action.
7. Sign the execution transaction.
8. Check the success or error result.

The announcement does not change stake. The staking change happens only when the ready announcement is executed successfully.

## MEV Shield and relay settings

Staking can use settings from [Staking Settings](./settings/staking.md).

By default, the account that signs the staking transaction also signs its MEV Shield wrapper. Taoswap Wallet ships without an external relay service, so that option stays unavailable; a personal relay account still works.

Some relay options are not available when the staking action is wrapped in a proxy transaction. If the wallet disables a relay option, use the option that remains available on the screen.

The confirmation screen shows whether MEV Shield and a relay are active. A personal relay has its own signer and fee requirements. Never assume the account whose stake changes is also the relay or fee payer.

A shielded transaction is sent sealed, and the network opens it one block later. The wallet follows it until a block takes it, which can last up to four minutes, also when your computer slept or your node stalled meanwhile. It says that the transaction did not go through only when no block took it in its time: you then paid the MEV Shield fee alone. When it could not read one of those blocks, it says that the outcome is unknown. Your next transaction from the same account waits until this one has ended.

## Common warnings

You may see warnings for:

- locked stake that cannot be sold;
- a partial sale whose rest the network sells too;
- a proxy type that cannot perform this staking action;
- a delayed proxy that must wait before execution;
- a pure proxy with no controller in this wallet;
- a multisig operation waiting for more approvals;
- a Ledger or Polkadot Vault step that needs device confirmation;
- a relay account that needs more balance;
- an invalid validator, hotkey, or address.

Read warnings before signing. They explain who can sign, who owns the stake, and when the action will actually run.

## Related pages

- [Discover](./discover.md)
- [Staked Positions](./staked-positions.md)
- [Locked Stake](./locked-stake.md)
- [Proxy Accounts](./accounts/proxy.md)
- [Pure Proxy Accounts](./accounts/pure-proxy.md)
- [Multisig Accounts](./accounts/multisig.md)
- [Staking Settings](./settings/staking.md)
- [Pending Operations](./pending-operations.md)
