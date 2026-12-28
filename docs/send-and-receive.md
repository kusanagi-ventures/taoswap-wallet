---
title: 'Send and Receive'
description: 'Send TAO or share an account address for receiving TAO.'
---

# Send and Receive

## Receive TAO

Select **Receive** on Wallet Home. The wallet shows the selected account's address as text and as a QR code.

1. Check the account name and address.
2. Copy the address or let the sender scan the QR code.
3. Ask the sender to verify the first and last characters before sending.
4. Confirm that the sender is using the Bittensor network.

Receive is available for every account type, including watch-only, proxy, pure proxy, and multisig accounts. Receiving does not require a signature, but it also does not prove that this wallet can later move the funds. Check the [account capability matrix](/accounts#account-capabilities) before using a new address.

## Send TAO

Select **Send** on Wallet Home. For a watch-only account the button remains visible but is disabled because the wallet has no signing path.

### Enter transfer details

1. Choose the account whose balance will be used.
2. Enter the recipient's SS58 address.
3. Enter an amount, or select **Max**.
4. Check any address, balance, or network warning.
5. Select **Continue** to estimate the fee.

When you use **Max**, the wallet keeps enough balance for the fee unless another account is shown as the fee payer.

### Review the transfer

Before signing, check:

- the account the funds come from;
- the recipient's full address;
- the amount;
- the network fee and fee payer;
- any proxy, multisig, or delay notice.

The wallet warns if the recipient matches the sending account. Do not continue until every address and amount matches your intent.

The network fee moves a little with how busy the network is. The wallet signs at a fee up to a tenth over the one you reviewed, and asks you to review again beyond that. A **Max** transfer sends what the fee of that moment leaves. Anything else that changed since the review also stops the transfer.

### Confirm for your account type

| Account path        | What you do                                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Software            | Authenticate with the wallet password or passkey, then confirm.                                                          |
| Ledger              | Keep the device connected, open the Polkadot app, and confirm the details on the device.                                 |
| Polkadot Vault      | Scan the wallet's transaction QR with Vault, approve it offline, then use **Scan signed QR** in the wallet.              |
| Proxy or Pure Proxy | Check the account that owns the funds, the signing delegate or controller, the proxy type, the delay, and the fee payer. |
| Multisig            | Create or approve the operation with a local signatory. The transfer finishes only after the threshold is met.           |

If a pure proxy is controlled by a multisig, the wallet directs you to the multisig operation flow. For delayed proxies, the first transaction announces the transfer; finish it later from [Pending Operations](./pending-operations.md).

### Check the result

A successful result shows the transferred amount, recipient, and transaction hash. Use the explorer link when you need to inspect the finalized chain result.

An error result means the transfer did not complete through this flow. Read the message, correct the problem, and start again. Do not assume a transfer failed solely because the interface was closed: open the wallet again, or another of its screens, and it tells you of each transaction that you have not seen the end of, with its amount, its recipient and its time. Check the transaction hash or recipient balance when a submission may already have reached the network.

When a transaction ends before the wallet sees its block, for example because the connection dropped, your next transaction from the same account takes its place: only one of the two can go through. If the first may have gone through, the wallet says so once and sends nothing. Check your balance, then try again. For a short while it can also ask you to wait until the earlier transaction can no longer go through, half an hour at most.
