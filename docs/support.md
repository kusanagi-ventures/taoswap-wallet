---
title: 'Source support'
description: 'Find documentation, report reproducible source bugs, and keep sensitive wallet information out of public reports.'
---

# Source support

Browse the user guides for wallet behavior and the [technical documentation](/technical)
for implementation details. For source bugs, use the
[repository issue tracker](https://github.com/latent-to/wallet-tao-app-open/issues).
For a particular browser-store release, fork, RPC endpoint, or hosted service, contact its publisher.

Include the source revision or extension version, browser and operating system, reproduction
steps, expected behavior, and actual behavior. Redact personal data from logs and screenshots.
Never share recovery phrases, private keys, passwords, or wallet backups.

Report vulnerabilities privately through [Security reporting](./security.md), not the issue tracker.

## Common questions

**Can maintainers recover a password or seed phrase?**
No. Recovery depends on the recovery material, hardware device, or backup you kept. Do not
reset or delete a wallet until you understand which accounts you can restore.

**Which browsers are supported by the build?**
The configured target is Chromium. There is no separate Firefox build in this repository.

**Is all data kept on this computer?**
Wallet storage is local, but network queries and submitted transactions reach your chosen
RPC nodes and other services. See [Privacy notes](./privacy.md).
