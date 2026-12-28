---
title: 'Privacy notes'
description: "See what Taoswap Wallet keeps on your device and which hosts it contacts, beside the wallet's privacy policy."
---

# Privacy notes

Taoswap Wallet's privacy policy is
[PRIVACY.md](https://github.com/kusanagi-ventures/taoswap-wallet/blob/HEAD/PRIVACY.md) in its
repository. This page describes, in technical terms, what the extension keeps on your device and
which hosts it contacts.

## Local wallet data

The extension stores its encrypted vault in `chrome.storage.local`. Recovery material is
stored inside that encrypted vault. Public account metadata, the names you give your accounts,
network choices, display preferences, chain caches, and the transactions whose end the wallet has
not seen yet can be stored locally without encryption.

Unlock state and temporary operation data use memory-backed `chrome.storage.session`.
That session can survive service-worker suspension and is cleared when the browser session
ends. Passkey unlock uses locally stored credential metadata and an encrypted wrapped
session. See the [security model](./security-model.md) for the implementation and limits.

The extension can copy an address or recovery secret when you explicitly choose Copy.
It does not automatically clear the clipboard. Clipboard contents, exported backups, and
files you save are outside the encrypted wallet's storage boundary.

## Hosts the extension contacts

The extension contains no analytics or advertising trackers. It contacts these hosts:

| Host                                                           | When                                                                                                                                                                                                                                                                                                                      | What the host can observe                                                                              |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| The selected Bittensor RPC node                                | Whenever the wallet reads chain data or submits a transaction                                                                                                                                                                                                                                                             | IP address, queries, subscriptions, and submitted transaction data                                     |
| The archive node `archive.chain.opentensor.ai`                 | On Finney, to read subnet price history and older multisig blocks when the selected node is not an archive node, and to check how a transaction ended when the selected node says that it failed, or while an earlier one is still open. If you selected this node, `entrypoint-finney.opentensor.ai` is asked the latter | IP address and those queries, which name an account only when the same operator runs the selected node |
| Every node listed in [Network Settings](./settings/network.md) | Only when you select **Test latency**                                                                                                                                                                                                                                                                                     | IP address and a connection test                                                                       |
| CoinGecko (`api.coingecko.com`)                                | To show TAO's price and the list of supported currencies                                                                                                                                                                                                                                                                  | IP address and the requested price data                                                                |
| taoswap.org                                                    | Only when you open a portfolio, transaction, or block link                                                                                                                                                                                                                                                                | The page address, which can include an account address or a transaction hash                           |
| Other websites                                                 | Only when you open them, such as Polkadot.js Apps for networks other than Finney, or links a subnet publishes                                                                                                                                                                                                             | The page address and normal browser request data                                                       |

The built-in nodes are run by the Opentensor Foundation (OTF), except Archive (Kusanagi), which
Kusanagi runs. A custom node is run by whoever operates it.

Sites you connect see only the accounts you share with them and the signatures you approve, as
described in [Sites and Permissions](./sites-and-permissions.md).

Submitted transactions and their resulting chain state can be public. A node's operator has
its own policy, and MEV Shield's encryption does not make the connection anonymous.

## Browser and device access

Camera access supports QR scanning; hardware access supports Ledger; WebAuthn supports
passkey operations. Browser permission prompts and device confirmations are separate from
wallet transaction approval. Review and revoke browser-granted permissions in your browser.

## Documentation website measurement

This documentation website loads no analytics by default. A deployer can configure Google Ads
and X IDs as described in [development and hosting](./technical/development.md#documentation-hosting);
configured providers load only after the visitor allows marketing measurement.

When enabled, providers may receive page URLs, titles, IP address, browser information,
identifiers, and conversion events. The website stores the visitor's privacy choice locally.
Use **Privacy choices** to change that choice; withdrawing consent stops future optional
loading after reload but cannot delete data already received by a provider.

## Deletion and questions

The wallet's Delete Wallet action removes the wallet from the extension. An encrypted copy can
stay in the browser's own files until the browser clears its data, its profile is deleted or you
uninstall the extension, and an older copy opens with the password of its time.

None of these can erase public blockchain records, another service's records, clipboard contents,
or backups you exported.

For a privacy question, read the
[privacy policy](https://github.com/kusanagi-ventures/taoswap-wallet/blob/HEAD/PRIVACY.md) or write to
[contact@kusanagi.ventures](mailto:contact@kusanagi.ventures). Report a vulnerability through
[Security reporting](./security.md).
