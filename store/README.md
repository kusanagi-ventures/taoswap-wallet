# Chrome Web Store

```sh
yarn store:assets       # store/out: five 1280x800 screenshots, the 440x280 and 1400x560 promo tiles
yarn package:chromium   # taoswap-wallet-v<version>-chrome-web-store.zip, after lint, tests and the build
yarn store:verify       # compares the package the store serves with a build of this checkout
```

The screenshots come from the built extension on the Opentensor Foundation's node, with live subnet
data and a new wallet that shows demo holdings (`HOLDINGS`, in `screenshots.spec.ts`) valued at the
live prices; the connection request is the testbed page served under polkadot.js.org, which asks to
connect as polkadot.js apps does. `captions.json` holds their captions, a `**word**` in the accent.
The cut between the words and the screens follows the slant of the mark (`SLANT`), and the halos on its
blue side are drawn at random from `DRAW`: another value draws them again. Every upload needs a `version`
in `package.json` above the last one uploaded, and its section in `CHANGELOG.md`, since the store has no
field for what changed.

## Signed uploads

Once **Verified CRX uploads** is on, under **Package** in the dashboard, the store refuses a package that
the publisher's key did not sign, even from someone who holds the account. The private key stays out of
this repository and of the Google account that publishes; the store's support replaces a lost one.

```sh
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out <key>.pem   # once
openssl rsa -in <key>.pem -pubout                                             # the public key to give the dashboard
SIGNING_KEY=<key>.pem yarn package:chromium                                   # also writes the signed .crx to upload
```

## Store listing

- Name and summary: `extName` and `extDescription` in `_locales/<locale>/messages.json`, read from the
  package (132 characters at most).
- Description: `description/<locale>.txt`, under each dashboard language: `en` (default) and `fr`;
  the other languages show the English one.
- Category: Productivity, Tools. Language: English. Homepage: `https://taoswap.org`. Support:
  `https://github.com/kusanagi-ventures/taoswap-wallet/issues`. Mature content: no.
- Store icon: `src/public/icons/icon-128.png`. Screenshots: `out/1-wallet.png` to `out/5-connect.png`.
  Promo tiles: `out/small-promo-tile.png` and `out/marquee-promo-tile.png`.

## Privacy practices

- Single purpose: Taoswap Wallet is a Bittensor wallet: it keeps the user's keys encrypted on their
  device, shows their TAO and staked positions, and signs the transfers and staking transactions they
  review, including those that sites they connect ask for.
- `storage`: Keeps the encrypted vault (recovery phrases, keys, accounts), the settings and the sites
  the user connected on the device; the unlock state stays in session storage until the wallet locks.
- `alarms`: Locks the wallet after the delay the user chose and runs its scheduled checks, even when
  the popup is closed and the service worker has stopped.
- `windows`: Opens the wallet's own window when a site asks to connect or to sign, so the user
  reviews each request apart from the page.
- `sidePanel`: Shows the wallet in the browser's side panel when the user chooses that view.
- `notifications`: Tells the user when a delayed transaction is ready to execute, or when Developer
  Mode turned itself off.
- Host permissions: The content script gives web pages the polkadot.js extension interface
  (`injectedWeb3`), so that a Bittensor app can ask to connect. It stays silent until a page calls
  it, and every request opens the wallet's window, where the user chooses the accounts a site sees
  and approves each signature. Bittensor apps live on any https domain, and localhost serves the
  apps and nodes developers run. `taoswap.org` lets the wallet reuse an open taoswap.org tab for the
  links the user opens, and `api.coingecko.com` provides TAO's price.
- Remote code: No, I am not using remote code (the CSP's `script-src` is `'self'` and
  `'wasm-unsafe-eval'` for the bundled crypto WebAssembly).
- Data usage, ticked since the policy counts data handled on the device too:
    - Personally identifiable information: account addresses, which the selected node receives, and
      the account names connected sites see.
    - Financial and payment information: balances, positions and the transactions the user signs.
    - Authentication information: the password, recovery phrases and keys, encrypted on the device
      and never sent.
    - Web history: the sites the user connected, kept on the device.
    - Website content: the messages and transactions connected sites ask the wallet to sign.
    - The three certifications (no sale or transfer, no unrelated use, no creditworthiness).
- Privacy policy: `https://github.com/kusanagi-ventures/taoswap-wallet/blob/HEAD/PRIVACY.md`.

## Distribution

Free, all regions, public.
