---
title: 'Privacy notes for the source release'
description: 'Understand local wallet storage, external network requests, and optional analytics in independently built documentation sites.'
---

# Privacy notes

This page describes the behavior and configuration of this source release. It is not a
privacy policy on behalf of every fork, browser-store build, or hosted service. The
operator of a distributed build or website must describe its actual configuration and
data practices. The official TAOApp website is a separate deployment.

## Local wallet data

The extension stores its encrypted vault in `chrome.storage.local`. Recovery material is
stored inside that encrypted vault. Public account metadata, network choices, display
preferences, and chain caches can be stored locally without encryption.

Unlock state and temporary operation data use memory-backed `chrome.storage.session`.
That session can survive service-worker suspension and is cleared when the browser session
ends. Passkey unlock uses locally stored credential metadata and an encrypted wrapped
session. See the [security model](./security-model.md) for the implementation and limits.

The extension can copy an address or recovery secret when you explicitly choose Copy.
It does not automatically clear the clipboard. Clipboard contents, exported backups, and
files you save are outside the encrypted wallet's storage boundary.

## External requests

The source includes connections to external services:

| Service or action                             | Information the destination can observe                                          |
| --------------------------------------------- | -------------------------------------------------------------------------------- |
| Selected Bittensor RPC endpoint               | IP address, queries, subscriptions, and submitted transaction data               |
| CoinGecko and other configured data APIs      | IP address and the requested market or network data                              |
| Optional transaction relay                    | IP address, request metadata, and the encrypted payload submitted to it          |
| dApps you authorize                           | The account information and signatures permitted by the wallet's approval flow   |
| Portfolio, explorer, or Savant links you open | The URL and query content sent to that website, plus normal browser request data |

Submitted transactions and their resulting chain state can be public. RPC or relay operators
have their own policies; an encrypted transaction envelope does not make the connection
anonymous. A fork can change service endpoints, permissions, or logging behavior.

The extension source does not configure the documentation site's marketing pixels inside
the wallet. Review any distributed build before relying on its data-handling claims.

## Documentation website measurement

Analytics are disabled by default in this source release. No provider IDs means no optional
tracker requests or consent banner. A deployer can configure its own Google Ads and X IDs
as described in [development and hosting](./technical/development.md#documentation-hosting).
Configured optional providers load only after the visitor allows marketing measurement.

When enabled, providers may receive page URLs, titles, IP address, browser information,
identifiers, and conversion events. The website stores the visitor's privacy choice locally.
Use **Privacy choices** to change that choice; withdrawing consent stops future optional
loading after reload but cannot delete data already received by a provider.

Deployment operators must publish a policy for the services and identifiers they actually
use. This repository does not supply a Google Ads account, X account, or hosting account.

## Browser and device access

Camera access supports QR scanning; hardware access supports Ledger; WebAuthn supports
passkey operations. Browser permission prompts and device confirmations are separate from
wallet transaction approval. Review and revoke browser-granted permissions in your browser.

## Deletion and questions

The wallet's Delete Wallet action removes its local wallet data. It cannot erase public
blockchain records, another service's records, clipboard contents, or backups you exported.
Uninstalling a build also does not remove those external copies.

For a privacy question about a specific build or hosted service, contact that publisher or
operator. For source defects, see [Support](./support.md); for vulnerabilities, use
[Security reporting](./security.md).
