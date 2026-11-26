---
title: 'Dev Accounts'
description: 'Use public development keys on local or test networks.'
---

# Dev Accounts

Dev accounts use well-known public development keys such as Alice and Bob. Anyone can derive these keys. Never send real funds to them.

## Enable dev accounts

1. Open **Settings** > **Developer Mode**.
2. Enable Developer Mode.
3. Open **Dev Accounts**.
4. Turn on only the accounts you need.

Enabled accounts appear with a **DEV** badge and can sign on a local node or test network.

## Understand automatic removal

Disabling Developer Mode removes dev accounts from the wallet. The same removal happens when Developer Mode reaches its configured expiry time.

Before the timer expires, finish any test that depends on those accounts. Re-enabling Developer Mode does not make a dev account active until you enable that account again.

Developer Mode and dev accounts are separate from **Custom Extrinsic**. Developer Mode controls access to both features, but enabling a dev account does not submit or prepare an extrinsic.
