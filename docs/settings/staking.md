---
title: 'Staking Settings'
description: 'Choose default MEV Shield and relay behavior for staking.'
---

# Staking Settings

Staking Settings controls the default privacy and relay options used by staking.

These settings do not choose the subnet, validator, amount, slippage, or account for you. You still review those on each staking transaction.

They also do not change how positions are displayed. See [Staked Positions](../staked-positions.md) to review existing stake.

## Open staking settings

Open **Settings**, then open **Staking**.

The page shows MEV Shield and relay options.

## MEV Shield

MEV Shield adds extra protection to supported staking transactions before they are sent.

When MEV Shield is on, the staking flow may include an extra signing step. The wallet shows that step before anything is sent.

When MEV Shield is off, relay options are turned off as well.

## Relay Service

Relay Service can submit a protected staking transaction for you when MEV Shield is on. It is off by default: the account that signs the staking transaction then signs the MEV Shield wrapper too.

If relay is unavailable for the current network or transaction type, the wallet disables the option or explains why it cannot be used.

## External relay

External relay hands the protected transaction to a relay service that charges a fee. Taoswap Wallet ships without such a service, so the option is shown but unavailable. Choose personal relay or turn relay off.

## Personal relay

Personal relay uses one of your own accounts to submit the protected transaction.

Pick a relay account from the list. The relay account must be able to sign and must be different from the account that signs the staking transaction. Watch-only, multisig, proxy, and similar account types cannot be used as a personal relay.

The relay account also needs enough balance to pay the network fee.

## Compensate relay fee

When compensation is on, the staking transaction can include a fee payment for the personal relay account.

Leave it on if you want the relay account to be reimbursed. Turn it off if you prefer to fund the relay account yourself.

## When settings change during staking

The wallet checks these settings again when you open the staking flow.

If a saved setting no longer works, for example because you changed network or removed the relay account, the wallet adjusts the staking flow and may turn relay off for that transaction.

## What to check before signing

On the staking review screen, check whether MEV Shield or relay is active.

If the flow asks for an extra signature, make sure you understand which account is signing. For personal relay, the relay account may need to sign the wrapper transaction.

## Related pages

- [Staking](../staking.md)
- [Staked Positions](../staked-positions.md)
- [Locked Stake](../locked-stake.md)
- [Settings overview](/settings)
