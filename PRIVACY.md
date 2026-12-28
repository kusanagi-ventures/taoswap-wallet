# Taoswap Wallet privacy policy

Taoswap Wallet is a browser extension for the Bittensor network, published by Kusanagi. This
policy covers the extension. Taoswap's website and its other services follow their own policy,
at [taoswap.org/privacy](https://taoswap.org/privacy).

## In short

Kusanagi receives no data from the extension. It has no account, no analytics and no
advertising, and no server of Kusanagi's sees your keys, your addresses or what you do in it. The
extension reaches the Bittensor network and the services listed below only to do what you ask.
Its source code is public in this repository, so every statement here can be checked.

## What stays on your device

- The vault: your recovery phrases, private keys, accounts, settings and the sites you connected,
  encrypted with a key derived from your password (PBKDF2 with SHA-256, then AES-256-GCM) and kept
  in the browser's extension storage.
- Public account details, the names you give your accounts, the network you chose, display
  preferences, chain caches and the transactions whose end the wallet has not seen yet, which hold no
  key and are stored unencrypted.
- While the wallet is unlocked, its unlock state in the browser's session storage, cleared when it
  locks or when the browser closes.
- For passkey unlock, the passkey's details and an encrypted copy of the wallet's key.

None of it leaves your device unless you export it yourself, as a backup file or a recovery phrase
you copy.

## What the extension sends, and to whom

| Recipient                                                                                  | When                                                                                                                                                                                                                                                                     | What it receives                                                                     |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| The Bittensor node you select (by default, the Opentensor Foundation's public Finney node) | Whenever the wallet reads balances or positions, or submits a transaction                                                                                                                                                                                                | Your IP address, the account addresses in its queries, and the transactions you sign |
| The Opentensor Foundation's archive node                                                   | On Finney, to read price history and older multisig blocks when the selected node keeps no history, and to check how a transaction ended when that node says it failed, or while an earlier one is still open (the foundation's public node if you selected the archive) | Your IP address and those queries                                                    |
| The nodes listed in Network Settings                                                       | Only when you test their latency                                                                                                                                                                                                                                         | Your IP address and a connection test                                                |
| CoinGecko (`api.coingecko.com`)                                                            | To show TAO's price and the currencies it can be shown in                                                                                                                                                                                                                | Your IP address and the currency asked for                                           |
| A site you connect                                                                         | Only after you approve it                                                                                                                                                                                                                                                | The accounts you choose to share with it, and the signatures you approve             |
| taoswap.org and other websites                                                             | Only when you open one of their links                                                                                                                                                                                                                                    | What any website receives from a visit, including the address or hash in the link    |

Each of them applies its own privacy policy. A transaction you submit, and the account that signed
it, become public on the Bittensor blockchain.

## What Kusanagi does not do

Kusanagi does not collect, sell or transfer your data, does not use it for any purpose unrelated
to the wallet, and does not use it to determine creditworthiness or for lending.

## Device access and permissions

The browser asks you before the extension uses the camera, a Ledger device or a passkey. The camera
reads a QR code only while you scan one, on your device; no frame is kept or sent.

- `storage` keeps the encrypted vault and the settings on your device.
- `alarms` locks the wallet after the delay you chose, and runs its scheduled checks.
- `windows` opens the wallet's own window when a site asks to connect or to sign.
- `sidePanel` shows the wallet in the browser's side panel, if you choose that view.
- `notifications` tells you when a delayed transaction is ready, or when Developer Mode turned
  itself off.
- Access to websites lets Bittensor apps on https pages, and on the developer's own machine, ask
  the wallet to connect. The wallet stays silent until a page calls it, and each request opens its
  own window for your approval.
- Access to `taoswap.org` lets the wallet reuse an open taoswap.org tab for the links you open,
  and access to `api.coingecko.com` lets it read TAO's price.

## Deleting your data

Delete Wallet, in Settings, removes the wallet from the extension. An encrypted copy can stay in
the browser's own files until the browser clears its data, its profile is deleted or you uninstall
the extension, and an older copy opens with the password of its time. Nothing here can remove public
blockchain records, what the services above hold, or the backups and copies you made.

## Changes and contact

Changes to this policy are published in this file, whose history lists each one. For a question,
write to [contact@kusanagi.ventures](mailto:contact@kusanagi.ventures).
