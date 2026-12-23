---
title: 'Pending Operations'
description: 'Continue multisig approvals and delayed proxy announcements.'
---

# Pending Operations

The Pending tab brings together multisig operations and delayed proxy announcements across the wallet.

## Show the Pending tab

Open **Settings** > **Appearance** to enable the Pending tab. It appears when pending items exist and shows their count. While you are viewing Pending, the tab remains available so you can navigate away normally.

## Recognize an item

- **Multisig operation** needs more approvals or a final execution from a signatory.
- **Proxy announcement** is waiting for a block-based delay before it can be executed.

Items are grouped by the account they affect, including normal accounts, proxies, pure proxies, multisigs, and multisig-controlled pure proxies. Open a group header to go to that account's details.

## Refresh and reconcile

The wallet checks chain state when Pending opens. Use the available refresh action when another signer has approved an operation, a delay has passed, or a transaction was completed from another wallet.

Refresh can change an item's state because the chain is authoritative. An item may disappear after completion or cancellation, become ready, or show that the expected chain entry no longer exists.

## Approve a multisig operation

1. Open the operation.
2. Check the multisig address, call, amount, proxy route, current approvals, threshold, deposit, and fee.
3. Choose a signatory available in this wallet.
4. Approve the operation.
5. Return after other members have signed if the threshold has not been reached.

The final required approval can execute the call. For an operation wrapped through a proxy or pure proxy, verify both the multisig approval account and the account whose funds or stake will change.

## Execute a delayed proxy announcement

1. Open the announced operation.
2. Check the countdown. It is based on blocks, not a guaranteed wall-clock time.
3. Wait until the item shows that it is ready.
4. Reopen it and review the call, real account, delegate or controller, proxy type, and fee payer.
5. Select the execute action and sign.

The initial announcement does not perform the transfer or staking change. Only a successful execution does.

## Cancel when cancellation is available

Cancellation is shown only for operations the wallet can sign with the current account and operation state. The wallet uses the stored announcement roles to offer the available action:

- **Withdraw as delegate** removes the delegate's announcement. The delegate signs and pays the fee. A delegate-multisig withdrawal follows the existing multisig route and can require its own approvals.
- **Reject as account owner** removes the same announcement from the real account side. The real owner signs and pays the fee. The announcement deposit still belongs to the delegate and is returned to that delegate.

Direct Reject is supported only when the stored real account is a direct signable wallet account. It is not offered for watch-only real accounts, real multisigs, or Pure Proxy real accounts. It is not a dApp API, MEV Shield, or general multisig action.

Do not expect every item to have a Cancel button.

## Inspect the result

Use **Inspect on chain** or the transaction hash link when available. A terminal success state means the submitted operation completed. A terminal error state means this execution did not complete; read the error and refresh before deciding whether to retry. An unverified result is neither: the transaction was sent and its end could not be read, so verify it before you send it again.

Nested routes can mention a proxy, pure proxy, and multisig in the same result. Read each role separately: the account being changed, the account approving, the account signing, and the fee payer can be different.

## Empty state

**No pending items** means the latest wallet view contains no multisig approvals or delayed announcements to continue. Use the Home button to return to the wallet.
