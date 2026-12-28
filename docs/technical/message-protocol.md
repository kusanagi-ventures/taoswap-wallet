---
title: 'Extension message protocol'
description: 'Review envelopes and validation across inpage, content-script, background, and extension UI channels.'
---

# Message protocol

The wallet uses three channels. Each has its own envelope, validation rules, and threat model. Popup and background routing details: [Background services](background-services.md). dApp usage: [dApp integration](dapp-integration.md).

## Channel 1: Page to content script

The inpage bundle and `src/content-script/index.ts` exchange JSON via `window.postMessage`.

**Request (inpage to content):**

```
{
  source: 'tao-wallet:inpage',
  target: 'tao-wallet:content',
  id: '<unique-id>',
  method: '<PageRpcMethod>',
  params?: <any>
}
```

**Response (content to inpage):**

```
{
  source: 'tao-wallet:content',
  target: 'tao-wallet:inpage',
  id: '<matching-id>',
  success: true | false,
  result?: <payload>,
  error?: '<message>'
}
```

Both sides require `event.source === window` and `event.origin === window.location.origin`. Only messages with the expected `source` / `target` pair are handled (`src/inpage/index.ts`, `src/content-script/index.ts`).

Successful page RPC responses wrap the background data as `{ result: <PageRpcResult> }`. The inpage helper unwraps the inner `result` field before interpreting status values (`assertPageRpcResult` in `src/inpage/index.ts`).

## Channel 2: Content script to background

Validated calls use `chrome.runtime.sendMessage` with this shape (`src/content-script/index.ts`):

```
{
  channel: 'tao-wallet',
  scope: 'content',
  action: 'page_rpc',
  payload: {
    origin: window.location.origin,
    method: '<PageRpcMethod>',
    params?: <any>
  }
}
```

`validateContentMessageSender` in `src/background/index.ts` compares the normalized `sender.url` with `payload.origin` so a tampered payload cannot spoof another origin.

**Allowed methods** - exactly the strings in `PAGE_RPC_METHODS` (`src/shared/constants.ts`):

- `wallet_enable`
- `wallet_getAccounts`
- `wallet_signRaw`
- `wallet_signPayload`
- `wallet_pollRequest`
- `wallet_notify_tx_submitted`
- `wallet_disconnect`
- `wallet_disconnectAccounts`

Unknown methods never leave the content script (`PAGE_RPC_METHODS.has` guard).

## Channel 3: Extension UI to background

Popup, side panel, tab, and auxiliary windows send:

```
{
  channel: 'tao-wallet',
  scope: 'popup',
  action: '<PopupAction>',
  payload?: <action-specific>,
  genesisHash: '<the network the page shows>',
  visit: '<this opening of the screen shown>'
}
```

A signing action (`assertShownNetwork` in `src/background/index.ts`) is refused when `genesisHash` is absent or is not the wallet's current network, so an answer given on one network never signs on another. An order asked again with the same terms by the same `visit` while the first is under way is answered with the first one's `operationId` (`startOnce` in `src/background/orders-under-way.ts`).

`PopupAction` is the large string union in `src/shared/messages.ts` (nearly a hundred variants today). `isPopupSender` in `src/background/index.ts` requires `sender.url` to start with `chrome.runtime.getURL('/')` so only extension pages can call these handlers.

The `unlock` action is special-cased before `POPUP_ROUTES` so failed attempts can attach `lockedUntil` metadata.

## Response format

Structured replies use `ok` / `fail` helpers from `src/shared/messages.ts`:

```
{ ok: true, data: <result> }
```

or

```
{
  ok: false,
  error: '<message>',
  errorCode?: '<code>',
  retryable?: boolean,
  ledgerOpId?: string,
  lockedUntil?: number
}
```

Page RPC responses embed the payload under `data.result` before the content script forwards it to the page (see `handleContentMessage` in `src/background/index.ts`).

## Special messages

Ledger authorization and WebAuthn helpers send untyped messages that bypass the `channel` / `scope` / `action` envelope:

- `{ type: 'ledger_device_authorized', ... }` from `src/ui/ledger-auth/`
- `{ type: 'webauthn_result', ... }` from `src/ui/webauthn/`

Listeners for those types live in `src/background/index.ts` alongside the main `onMessage` handler.

## Message authority and transaction verification (internal popup actions)

These extension-only actions do not add page RPC methods:

- `get_receiving_address`: returns the canonical SDK `tao_` descriptor for a
  rotating account or its existing SS58 address for fixed/legacy accounts.
  Rotating receiving data is derived from unlocked recovery on demand with a
  captured-session guard and AccountId validation; no recovery enters the reply
  or public account projection. This read does not register, sign or submit.
- `prepare_message_authority`: reads finalized owner state and optionally prepares an
  allowlisted hashed `retire` action. PQ message setup is unsupported. The quote contains
  the profile, original network, nonce/generation, exact backend-built call and fee.
  A read/quote never signs or submits.
- `submit_message_authority`: requires ordinary transaction authentication and the
  explicitly reviewed quote. The controller rebuilds the allowlisted call from the
  actual account and finalized state, compares terms, and returns only an operation ID.
  Changed terms require a new quote and confirmation. It cannot approve a raw request.
- Every quote is held to what was reviewed by `sameTerms` (`src/background/reviewed-terms.ts`): all terms are
  equal, except a network fee up to `FEE_RISE_PERCENT` over the reviewed one, since the chain moves it by less
  than 0.4% a block. The estimated amount of a **Max** transfer whose sender pays the fee follows that fee.
- `get_tx_operation_status` accepts optional `refresh: true` for bounded, coalesced,
  verification-only recovery using the saved context. Ordinary polling remains a read,
  which marks an order as seen once it answers how the order ended (`isSeen`).

`TxOperationStatus` additively exposes `dispatchOutcome` (`success`, `failure`, `unknown`)
and `verificationContext` (`genesisHash`, `rpcEndpoint`). Optional `submissionWindow`
(`fromBlock`, `toBlock`, inclusive) retains the original mortal submission search bounds
when an inclusion callback was lost. It is persisted before submission and never
inferred for old rows from the current head. Inclusion and dispatch are
separate facts. Unknown outcomes expose verification retry instead of a signing retry.

- `prepare_recipient_registration` accepts a canonical receiving address and an
  optional explicitly selected direct sponsor. SS58 does not imply a profile.
  Finalized descriptor checks do not require recipient recovery or signing readiness.
  Quotes bind the sponsor, recipient, network/session, nonce/authority, backend-built
  registration call, fee and permanent reserve. Identical existing registration needs
  no second reserve or transaction.
- `submit_recipient_registration` requires transaction authentication and the reviewed
  quote. It rechecks terms before signing and submission, then uses the existing
  operation receipt. Optional public `registration` terms on that receipt let the same
  verification-only refresh recover finalized registration after a worker restart.
  A matching scoped registration event proves the approved reserve; idempotent success
  after another sponsor registers reports zero new reserve, with the transaction fee
  still applicable. Neither action adds a page RPC or starts a downstream transfer.
