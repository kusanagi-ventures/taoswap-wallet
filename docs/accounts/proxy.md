---
title: 'Bittensor Proxy Accounts'
description: 'Use a proxy account to sign selected actions for another account.'
---

# Proxy Accounts

A proxy lets one account sign selected actions for another account.

The account that owns the funds or stake is the real account. The account that signs is the delegate. This is useful when you do not want to use the real account every time, or when the real account is controlled by a multisig.

## When to use a proxy

Use a proxy when you want to:

- stake, sell, or swap without signing from the real account;
- let a safer day-to-day account handle limited actions;
- keep a real account colder while a delegate signs allowed transactions;
- connect a multisig or pure proxy setup to normal wallet actions.

Proxy permissions matter. A **Staking** proxy can be used for staking actions. An **Any** proxy is broader. If the proxy type cannot perform the action, the wallet blocks it or shows a warning before you sign.

## Add a proxy

Open **Add Account** > **Add Proxy**.

You can choose:

- **Create Proxy** to create a new proxy relationship on-chain;
- **Import Proxy** to add an existing relationship to this wallet;
- **Discover Proxy Links** to scan your wallet accounts for relationships already on-chain;
- **Create Pure Proxy** if you want a seedless account controlled through proxy relationships.

## Create a proxy on-chain

1. Choose the real account.
2. Enter the delegate address.
3. Choose the proxy type.
4. Choose the delay.
5. Decide who pays the network fee if the screen offers that setting.
6. Review the fee.
7. Sign with the account that is allowed to create the proxy.

If the real account is a multisig, the wallet creates a multisig operation instead of asking one person to sign as the multisig.

## Import an existing proxy

Use import when the proxy already exists on-chain.

1. Open **Add Account** > **Add Proxy** > **Import Proxy**.
2. Enter the real account address.
3. Let the wallet load the current proxy relationships.
4. Select the relationship you want to add.
5. Save it after verification succeeds.

After import, the proxy appears in your account list and can be used where the wallet supports that proxy type.

## Discover proxy links

Use **Discover Proxy Links** when you are not sure which wallet accounts already have proxy relationships.

The wallet checks your accounts against the chain and shows links it can import. Review each result before adding it. Discovery does not create new on-chain permissions. It only adds known relationships to this wallet.

## Stake through a proxy

Proxy staking is the most common place where account ownership can be confusing. Check both accounts before signing.

To stake through a proxy:

1. Open **Buy**, **Sell**, or **Swap** from the wallet or staking screen.
2. Pick the account involved in the proxy relationship.
3. Turn on **Execute as proxy** if the wallet shows it.
4. Choose the delegate in **Select delegate** if there is more than one.
5. Fill in the staking form.
6. Tap **Continue**.
7. On the review screen, check **On behalf of**, **Signing as**, proxy type, and delay if a delay is shown.
8. Sign only if those details are correct.

**On behalf of** is the real account whose stake will change. **Signing as** is the delegate account that will sign.

If the selected account is a delegate for another real account, the wallet may show **Act on behalf of** instead. Turn it on when you want your selected account to sign for that real account.

The review also identifies the fee payer. It can be the signer or the real account, depending on the imported relationship and chain configuration.

## Delayed proxies

Some proxies have a delay.

With a delayed proxy, the action is usually announced first. It cannot be executed until the delay has passed. The wallet shows this as a pending operation and lets you finish it when it becomes ready.

Keep an eye on [Pending Operations](../pending-operations.md) after signing a delayed proxy action.

## Use proxy with multisig

Proxy and multisig can work together in two ways.

First, a multisig can be the real account. In that case, creating or changing the proxy requires a multisig operation.

Second, a multisig can use a proxy or pure proxy while starting an operation. In the multisig operation form, turn on **Execute via Proxy** and choose the proxy account. The operation still needs enough multisig approvals before it runs.

## Manage proxy details

Open a proxy account to see:

- real account;
- delegate account;
- proxy type;
- delay;
- fee payer information, when available;
- pending announcements;
- options to forget the local record or revoke the relationship on-chain.

Forgetting removes the relationship only from this wallet. Revoking changes it on-chain.

If the wallet cannot find a signing delegate, or the proxy type does not permit the selected call, the operation remains unavailable. Import or restore the correct relationship instead of choosing an unrelated signer.

## Things to check before signing

- Is the real account correct?
- Is the delegate correct?
- Does the proxy type allow the action?
- Is there a delay?
- Is this a normal proxy, pure proxy, or multisig action?
- Who pays the network fee?

If any of those details looks wrong, go back before signing.

## Related pages

- [Staking](../staking.md)
- [Staked Positions](../staked-positions.md)
- [Pure Proxy Accounts](./pure-proxy.md)
- [Multisig Accounts](./multisig.md)
- [Pending Operations](../pending-operations.md)
