---
title: 'Bittensor dApp Approval Flow'
description: 'Review connection and signature requests from dApps.'
---

# Approval Flow

A dApp request opens a separate approval window. It is different from the wallet popup, side panel and full screen. Requests expire if they are not answered within the displayed time.

## Review a connection request

The window shows the requesting site's name, origin, and available wallet accounts. Localhost and unencrypted HTTP origins receive visible warnings.

1. Confirm that the origin belongs to the site you intended to connect.
2. Select only the accounts the site needs.
3. Choose **Connect** or **Reject**.

If the wallet is locked, unlock it first. Unlocking does not connect the site automatically.

## Review a signature request

### Review

Read the decoded transaction or message, requesting site, selected account, amount, destination, and any warning. If the wallet cannot find a valid signer, controller, or signatory, the request stops here.

A request that opens a short or a long shows the subnet, the collateral it locks, what it borrows, and the least its trade may bring. A request that closes one shows the most it may cost: the buy-back of a short, or the TAO your balance adds to a long that no longer repays what it borrowed. A request that redeems basket shares shows the validator, how many shares it takes, and the least the sale may bring. A request sent through a proxy also names the account that holds the position. A batch lists every transaction it contains, and a multisig, a proxy or any other call that carries a transaction shows it too, each with all its arguments. An argument made of several parts, such as the children of a validator, prints each part whole on its own line: the first twelve, then how many are left, all of them in the details.

An account of yours shows the name you gave it, over its address. On the card of a stake, a short or a long, a validator shows the name its owner wrote on chain, if it belongs to the root network or if the account already stakes with it. Any other validator shows its address alone: asking for its name would tell the network's node which one your order names before you sign. Anyone can write any name on chain, so check the address before you approve.

A message or a transaction that can place a limit order says so, and **Approve** stays disabled until you tick **I am placing a limit order**. Tick it only when you are placing one on that site.

A transaction that approves a limit order prints its terms, one a line and none cut: what it waits for, the account that signs it, the amount, the subnet, the validator, the limit price, the worst price it accepts, when it expires, the fee and who receives it, who can execute it, its nonce and its chain. A fee, or a sale of your whole position, has a warning of its own, and so has a sale whose position could not be read. An order placed by a message reaches the wallet as a digest alone, so its terms cannot be printed.

When a site builds the multisig call itself, **From** is the multisig and **Signing as** is your account. The fees then include the deposit that opening the operation reserves on your account, given back once it is executed or cancelled.

### Sign As

This step appears when an execution route must be chosen. Depending on the account setup, you can be asked to choose:

- a proxy delegate;
- a pure proxy controller;
- a multisig signatory;
- a proxy or pure proxy used by a multisig.

Check which account the dApp requested, which account will be changed, who signs, and who pays the fee.

### Confirm

The final step shows the selected execution method and fee breakdown. Select **Approve**, then authenticate or confirm with the signing device:

- software accounts use the wallet password or passkey;
- Ledger confirms on the hardware device;
- Polkadot Vault uses the transaction and signed-response QR exchange;
- multisig can create or continue a threshold operation.

When the request sells part of a stake and leaves less than the network's minimum, this step shows the rest, which the network sells too. It also names each subnet where a lock holds the stake being sold: the sale fails if it takes more than the unlocked part. See [Staking](./staking.md#sell-or-unstake).

When no routed execution is needed, Review and Confirm can appear together on one screen.

## Network mismatch

If the request targets a different network, the wallet shows a mismatch warning instead of the approval steps. Close the request, switch only to the network you trust, and ask the dApp to send a new request.

## Reopen or reject a request

Use [Sites and Permissions](./sites-and-permissions.md) to reopen or reject a pending request. If another window already resolved it, the approval window shows that final status instead of signing again.

## Related pages

- [Sites and Permissions](./sites-and-permissions.md)
- [Ledger Wallet for Bittensor](./accounts/ledger.md)
- [Polkadot Vault for Bittensor](./accounts/polkadot-vault.md)
- [dApp Integration](./technical/dapp-integration.md)
