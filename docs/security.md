---
title: 'Security reporting'
description: "Privately report vulnerabilities in Taoswap Wallet without exposing wallet secrets or other users' data."
---

# Security reporting

Report suspected vulnerabilities privately through GitHub's
[private vulnerability reporting](https://github.com/kusanagi-ventures/taoswap-wallet/security/advisories/new).
Without a GitHub account, write to [contact@kusanagi.ventures](mailto:contact@kusanagi.ventures) and ask for a private
channel, without the details. Do not publish exploit instructions or other users' data in a public
issue. For a vulnerability in an independent fork or hosted service, contact its operator as well.

Include the affected source revision or extension version, browser and operating system,
impact, and a minimal reproduction using disposable accounts. Never send recovery phrases,
private keys, passwords, or wallet backup files.

The policy covers vault and session handling, recovery formats, dApp permissions,
page/extension boundaries, signing, and transaction verification. It does not promise a
response deadline, bounty, or legal safe harbor.

See [SECURITY.md](https://github.com/kusanagi-ventures/taoswap-wallet/blob/HEAD/SECURITY.md)
and the [security model](./security-model.md). The documented architecture is not a statement
that the wallet has completed an independent security audit.
