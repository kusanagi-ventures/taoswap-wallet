---
title: 'Bittensor Multisig Wallet'
description: 'Create, approve, and manage multisig operations, including proxy and staking flows.'
---

# Multisig Accounts

A multisig account needs approvals from more than one member before an operation can finish.

The threshold tells you how many approvals are required. For example, a 2 of 3 multisig has three members and needs any two of them to approve.

## Create a multisig

Open **Add Account** > **Add Multisig** > **Create**.

1. Add the member addresses.
2. Set the approval threshold.
3. Decide whether to create it with a pure proxy.
4. Review the multisig address.
5. Tap **Create**.

If you choose **With Pure Proxy**, the wallet creates or starts the pure proxy setup after the multisig is ready.

## Open multisig details

The multisig details page shows:

- members and threshold;
- pure proxies controlled by the multisig;
- regular proxy relationships;
- pending operations that need approvals;
- pending proxy announcements;
- menu actions such as rename, proxy setup, share setup, and remove from wallet.

Removing a multisig from the wallet only removes the local record. It does not remove the on-chain account or move funds.

## Start a multisig operation

Open the multisig account and choose **New Operation**.

You can start:

- **Transfer** to send TAO;
- **Stake** to add stake;
- **Unstake** to remove stake;
- **Transfer Stake** to move stake to another coldkey;
- **Swap Stake** to move stake between subnets or validators;
- **Raw** for advanced call data;
- proxy management actions when the wallet opens them from a proxy or pure proxy page.

Then:

1. Fill in the fields for the operation.
2. Choose the member account that will sign first.
3. Review the fee, deposit, and target account.
4. Sign or confirm with the selected member.
5. Wait for the other required members to approve from [Pending Operations](../pending-operations.md).

The operation is not complete until the threshold is reached and the final transaction is submitted.

The selected signatory pays the multisig transaction fee unless the review screen identifies another fee payer for a nested proxy route. Higher-threshold operations can also require a multisig deposit; review both values before approving.

## Stake with multisig

To stake from a multisig:

1. Open the multisig account.
2. Choose **New Operation**.
3. Select **Stake**, **Unstake**, **Transfer Stake**, or **Swap Stake**.
4. Enter the hotkey, subnet, amount, and destination fields shown on the screen.
5. Adjust slippage or partial-fill settings if the wallet shows them.
6. Choose the member who will sign first.
7. Review the operation.
8. Submit the first approval.
9. Ask the other members to approve it from **Pending Operations**.

The stake belongs to the multisig unless you choose a proxy or pure proxy option.

## Use a proxy in a multisig operation

Multisig operations can run through regular proxies and pure proxies when the relationship exists in the wallet.

Use this when the multisig should approve the action, but the action should happen through another account.

1. Start a multisig operation.
2. Turn on **Execute via Proxy**.
3. Choose the proxy or pure proxy shown in the selector.
4. Fill in the operation details.
5. Continue to the review screen.
6. Check **Make transaction as**, **Execute via**, and **Signing as**.
7. Submit the first approval.

For staking, this means the selected proxy or pure proxy is the account whose stake changes. The multisig provides the approval path.

## Pure proxy controlled by multisig

A common setup is:

- pure proxy owns the funds or stake;
- multisig controls the pure proxy;
- members approve each operation.

This lets the pure proxy hold the assets while the multisig controls decisions. In the wallet, you use **Execute via Proxy** in the multisig operation form and select the pure proxy.

## Pending approvals

After the first member signs, the operation appears in [Pending Operations](../pending-operations.md).

Other members open the pending operation, check the details, and approve. The last required approval sends the final transaction.

If the operation uses a delayed proxy, there may be another waiting step before it can be executed.

If none of the multisig's signatories are available as signing accounts in this wallet, you can view the multisig but cannot start or approve an operation. Import or connect a valid signatory first.

## Share or import multisig setup

Multisig setup data is local to each wallet.

To share it:

1. Open the multisig menu.
2. Choose **Share Multisig Setup**.
3. Enter a passphrase.
4. Send the exported setup text and passphrase to the other members through a channel you trust.

To import it:

1. Open **Add Account** > **Add Multisig** > **Import**.
2. Paste the setup text.
3. Enter the passphrase.
4. Choose **Import**.

The import can include linked pure proxies and the calls that wait for approvals, so members see the same operation context.

- A pure proxy is added only when the network says that this multisig controls it. The wallet shows the address of each one it leaves out, with the reason, and names the other accounts that control one it adds.
- A call is shown as the wallet reads it, never in the words of whoever shared the setup.
- The accounts keep the names that this person gave them. Rename them as you like.

## Things to check before approving

- Is the operation type correct?
- Is the account being changed correct?
- If **Execute via Proxy** is on, is the proxy or pure proxy correct?
- Is the signing member correct?
- Are the amount, subnet, hotkey, and destination correct?
- Is the deposit or fee acceptable?
- Is there a delayed proxy step after approval?

If anything looks wrong, do not approve the operation.

## Related pages

- [Staking](../staking.md)
- [Staked Positions](../staked-positions.md)
- [Proxy Accounts](./proxy.md)
- [Pure Proxy Accounts](./pure-proxy.md)
- [Pending Operations](../pending-operations.md)
