# Security reporting

Report suspected vulnerabilities privately through GitHub's private vulnerability reporting:
this repository's **Security** tab, then **Report a vulnerability**. Without a GitHub account,
write to contact@kusanagi.ventures and ask for a private channel, without the details. Do not disclose
exploit steps, wallet secrets, or other users' data in a public issue.

Include the affected source revision or extension version, browser and operating system,
a description of the impact, and a minimal reproduction using disposable accounts. Never
send recovery phrases, private keys, passwords, or wallet backups.

Relevant areas include vault and session handling, recovery formats, dApp permissions,
content-script boundaries, signing, and transaction verification. Taoswap Wallet shares most
of its code with [TAOApp Wallet](https://github.com/latent-to/wallet-tao-app): when an issue
affects that code too, report it to its maintainers as well.

This policy does not promise a response deadline, bounty, or legal safe harbor.
The [security model](docs/security-model.md) documents implementation boundaries and limitations;
it is not a claim that the software has completed an independent security audit.
