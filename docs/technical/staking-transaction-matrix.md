---
title: 'Staking transaction routes'
description: 'Review supported staking routes, account roles, and stake transfer semantics.'
---

# Staking Transaction Matrix

This document is the implementation contract for direct staking transaction construction.
Multisig staking is intentionally handled by the existing multisig flow.

Current implementation sources:

- `src/shared/staking-transaction-routes.ts`
- `src/domain/staking-proxy-routes.ts`
- `src/background/controller/staking.ts`

## Invariants

- MEV Shield is only an outer transport wrapper.
- Never build `proxy.proxy(real, ..., mevShield.submitEncrypted(...))`.
- Batch proxy staking with zero delay is `proxy.proxy(real, proxyType, utility.batchAll(calls))`: the chain keeps every call of the batch or none, where a proxy succeeds whatever becomes of the call it carries.
- Never put that proxy in another `utility.batchAll`: the runtime refuses a batch inside a batch, through a proxy too.
- Every proxy type of runtime 602 that may make a staking call may also make `utility.batchAll` (`ProxyFilterRuntimeApi.get_proxy_filters`). The estimate refuses a type that may not, before anything is signed.
- Batch delayed proxy staking announces each inner call and stores each pending announcement for later execution. The form sends such a batch only for calls without a limit price (a sale from Root, a move within a subnet): a call that signs one is announced for one position at a time.
- Proxy fee compensation is unavailable for direct staking through proxy or pure proxy.
- External HTTP relay is unavailable for direct staking through proxy or pure proxy in this implementation.
- External HTTP relay also needs a relay service in `EXTERNAL_RELAY`. Taoswap Wallet ships none, so every **External** entry below applies only to a build that configures one.
- Personal relay is available for proxy staking only without fee compensation.
- `proxyType` comes from the selected proxy relationship and must pass route capability checks.
- Popup staking sends `selectedExecutionRouteId`; the background controller resolves `proxyFor` from wallet proxy relationships.
- Popup staking must not send `proxyFor`; legacy proxy staking payloads without `selectedExecutionRouteId` are rejected.

## Routes

| Operation             | Chain call                                        | Limit price     | Allow partial | Proxy delay 0                                        | Proxy delay > 0                                                | MEV                           | Relay                                          |
| --------------------- | ------------------------------------------------- | --------------- | ------------- | ---------------------------------------------------- | -------------------------------------------------------------- | ----------------------------- | ---------------------------------------------- |
| Stake root            | `addStake`                                        | No              | No            | `proxy.proxy(real, proxyType, addStake)`             | `announce` then `proxyAnnounced`                               | Yes                           | Personal only without compensation             |
| Stake subnet          | `addStakeLimit`                                   | Yes             | Yes           | `proxy.proxy(real, proxyType, addStakeLimit)`        | `announce` then `proxyAnnounced`                               | Yes                           | Personal only without compensation             |
| Unstake root          | `removeStake`                                     | No              | No            | `proxy.proxy(real, proxyType, removeStake)`          | `announce` then `proxyAnnounced`                               | Yes                           | Personal only without compensation             |
| Unstake subnet        | `removeStakeLimit`                                | Yes             | Yes           | `proxy.proxy(real, proxyType, removeStakeLimit)`     | `announce` then `proxyAnnounced`                               | Yes                           | Personal only without compensation             |
| Unstake all subnet    | `removeStakeFullLimit`                            | Yes             | No            | `proxy.proxy(real, proxyType, removeStakeFullLimit)` | `announce` then `proxyAnnounced`                               | Yes                           | Personal only without compensation             |
| Batch unstake         | `removeStake` or `removeStakeFullLimit` per entry | Route-dependent | No            | `proxy.proxy(real, proxyType, batchAll(...calls))`   | `batchAll(announce(callN))`; execute each pending announcement | Yes                           | Personal only without compensation             |
| Swap protected        | `swapStakeLimit`                                  | Yes             | Yes           | `proxy.proxy(real, proxyType, swapStakeLimit)`       | `announce` then `proxyAnnounced`                               | Yes                           | Personal only without compensation             |
| Move across subnets   | `moveStakeLimit`                                  | Yes             | Yes           | `proxy.proxy(real, proxyType, moveStakeLimit)`       | `announce` then `proxyAnnounced`                               | Yes                           | Personal only without compensation             |
| Move within a subnet  | `moveStake`                                       | Not applicable  | No            | `proxy.proxy(real, proxyType, moveStake)`            | `announce` then `proxyAnnounced`                               | No                            | No                                             |
| Batch swap protected  | `swapStakeLimit` per entry                        | Yes             | Yes           | `proxy.proxy(real, proxyType, batchAll(...calls))`   | `batchAll(announce(callN))`; execute each pending announcement | Yes                           | Personal only without compensation             |
| Batch move stake      | `moveStakeLimit` or `moveStake` per entry         | Per entry       | Per entry     | `proxy.proxy(real, proxyType, batchAll(...calls))`   | `batchAll(announce(callN))`; execute each pending announcement | Across subnets                | Personal only, across subnets                  |
| Transfer same subnet  | `transferStake`                                   | No              | No            | `proxy.proxy(real, proxyType, transferStake)`        | `announce` then `proxyAnnounced`                               | No                            | No                                             |
| Transfer cross subnet | `transferStake`                                   | Unavailable     | No            | `proxy.proxy(real, proxyType, transferStake)`        | `announce` then `proxyAnnounced`                               | Yes, without price protection | External or personal; compensation direct only |
| Claim root dividends  | `claimRootWithHotkey`                             | No              | No            | `proxy.proxy(real, proxyType, claimRootWithHotkey)`  | `announce` then `proxyAnnounced`                               | No                            | No                                             |

## Root Claim Semantics

- `claimRootWithHotkey` sells the pro-rata alpha of one validator's basket and stakes the TAO on root with that validator. The call takes no minimum: the review shows what `BetaBasketRuntimeApi.get_root_basket_claim_previews` answers, and `startClaimRoot` refuses to sign once that has fallen by more than `CLAIM_TOLERANCE_PERCENT`.
- Dividends and purchased basket shares are one balance on chain. A claim sells both, and nothing the wallet can read tells them apart.
- Under `RootClaimableThreshold` the call succeeds, takes nothing and charges its fee: `startClaimRoot` reads the preview again and refuses to sign, and a `RootClaimed` event with no TAO ends as an error. The execution of an announced or multisig claim does neither.
- A claim burns the whole entitlement. The slices too small to sell stay with the basket's other holders (`forfeited_tao_est` of the preview, `BasketClaimDustSkipped` of the claim), and their share falls as the claim grows.
- The fee is taken from free TAO. The runtime has no alpha fallback for this call. Through a proxy with a delay, `estimateClaimRootFee` adds the one of `proxyAnnounced`.
- `RootClaimTooHeavy` and `BasketDepositPending` are the refusals the wallet words itself. The first charges the fee at every attempt.

## Stake Transfer Semantics

- `transferStake` transfers stake ownership to `destinationColdkey` and retains the selected hotkey.
- The origin coldkey is the only required runtime signer. The destination coldkey does not sign or approve the call.
- Same-subnet transfer debits and credits the exact requested alpha amount without an AMM protocol fee. Locked alpha follows the stake only when the destination account accepts locked alpha and its existing lock, if any, uses the retained hotkey.
- Cross-subnet transfer unstakes through the source AMM, transfers the resulting TAO, and restakes through the destination AMM. Destination alpha therefore differs from requested source alpha. Locked alpha is unavailable on this route, and the call has no limit-price field.
- Normal transaction payment is TAO-first and may fall back to alpha from the source position. A full-alpha transfer can fail if fallback fee withdrawal leaves insufficient stake for dispatch.
- `transferStakeAndHotkey` is not a behavioral superset of `transferStake`: it has a different runtime call, event, weight, and fee. It represents a distinct atomic ownership-transfer-and-redelegation user need and is not part of the current wallet flow.

## Account Roles

| Role                       | Meaning                                                   |
| -------------------------- | --------------------------------------------------------- |
| `stakingAccountAddress`    | Account whose stake changes.                              |
| `executionSignerAddress`   | Account that signs the direct or proxy inner transaction. |
| `selectedExecutionRouteId` | Wallet proxy relationship id selected by the staking UI.  |
| `proxyFor.realAddress`     | Must equal `stakingAccountAddress`.                       |
| `proxyFor.proxyType`       | Selected relationship proxy type.                         |
| `relayAddress`             | Optional personal relay signer for the MEV outer wrapper. |

Direct staking uses the same address for `stakingAccountAddress` and `executionSignerAddress`.
Proxy staking uses the real or pure proxy address as `stakingAccountAddress` and the delegate/controller as `executionSignerAddress`.
