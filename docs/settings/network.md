---
title: 'Network Settings'
description: 'Choose an RPC endpoint and test its connection latency.'
---

# Network Settings

Network Settings controls the RPC endpoint Taoswap Wallet uses for chain data and transaction submission.

## Choose a Finney endpoint

Select one of the built-in Finney endpoints:

- OTF, the default;
- Archive (OTF);
- Archive (Kusanagi).

The OTF endpoints are run by the Opentensor Foundation, and Archive (Kusanagi) by Kusanagi.

## Test latency

Select **Test latency** to check the listed endpoints. The control changes to **Testing latency** while checks are running.

A successful endpoint shows its latency in milliseconds. An endpoint error badge means the test did not receive a usable response. Latency is only a point-in-time check; it does not guarantee future availability.

## Use a developer endpoint

Testnet and Custom options require [Developer Mode](./developer-mode.md). Custom endpoints are unavailable when Developer Mode is off.

For Custom, enter the full WebSocket URL, such as `ws://localhost:9944` or `wss://node.example.com`.

The wallet warns that:

- a custom endpoint is not verified by the wallet team;
- `ws://` is unencrypted and should not be used over an untrusted network.

## Save and reconnect

Select **Save** to apply the endpoint. The wallet returns to Home and reconnects. Recheck the network name and account data before signing after a network change.
