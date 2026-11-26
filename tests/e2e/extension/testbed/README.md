# Extension dApp testbed

This directory contains the small localhost dApp used to exercise the wallet's injected provider. The browser UI and Playwright harness call the same `window.testDapp` API.

## Run it by hand

1. Build and load the unpacked extension from `dist/chromium`:

    ```bash
    yarn build:chromium
    ```

2. Start the dApp from the repository root:

    ```bash
    yarn e2e:dapp
    ```

3. Open `http://127.0.0.1:4173` in the Chrome profile where the extension is loaded.

Set another server port with `DAPP_SERVER_PORT=4174 yarn e2e:dapp`. The server binds only to `127.0.0.1`.

The page does not start a Subtensor node. Enter the WebSocket endpoint of any node you intentionally want to use, for example `ws://127.0.0.1:9944`, and press **Check endpoint** before signing or submitting.

## What the page can do

- connect to `window.injectedWeb3['wallet.tao.app']` and list authorized accounts;
- sign a complete payload with `withSignedTransaction` set to `true`, `false`, or omitted;
- sign a raw hex message;
- submit exact signed extrinsic bytes through `author_submitAndWatchExtrinsic` and wait for finalization;
- call `notifyTxSubmitted` with editable JSON;
- display the exact request, raw wallet response, finalized submission, and error separately.

When the wallet returns `signedTransaction`, the page copies it into the submission field. For signature-only responses, paste the signed extrinsic produced by the SDK. The testbed deliberately does not contain another SCALE encoder or transaction builder.

## Use it in Playwright

Import the extended test fixture:

```ts
import { test, expect } from '../testbed/test';

test('dApp flow', async ({ chain, wallet, dapp, approval }) => {
    await dapp.setRpcEndpoint(chain.wsEndpoint);
    await dapp.startConnectFromUi('Example dApp');
    await approval.approveConnect(['Alice']);
    await dapp.finishUiRequest();
});
```

`chain` starts an isolated localnet through its fixture dependency. `dapp` starts `DappServer`, opens its page in the extension browser context, and closes both during teardown. Request fixtures explicitly; browser-only tests that request only `extension` do not start Docker.

Run the full dApp signing scenario with:

```bash
yarn playwright test --config playwright.config.ts tests/e2e/extension/specs/dapp-signing.spec.ts --workers=1
```

## Files

| File                     | Responsibility                                                                          |
| ------------------------ | --------------------------------------------------------------------------------------- |
| `dapp-server.ts`         | Loopback static server, dynamic port for tests, fixed configurable port for manual use. |
| `dapp-page.html`         | Accessible controls and evidence panels.                                                |
| `dapp-page.js`           | Injected-provider requests, UI wiring, WebSocket RPC, and exact-byte submission.        |
| `dapp-page.css`          | Standalone test-page styling.                                                           |
| `dapp-harness.ts`        | Playwright page object for the dApp API and visible controls.                           |
| `approval-harness.ts`    | Connect, transaction, and raw-message approval actions.                                 |
| `wallet-harness.ts`      | Wallet setup, account import, endpoint selection, lock, and unlock actions.             |
| `test.ts`                | Composes the shared extension/localnet fixtures with the dApp-specific fixtures.        |
| `dapp-server.test.ts`    | Server routing and asset-boundary tests.                                                |
| `owned-localnet.test.ts` | Docker ownership and safe-cleanup tests for the shared localnet fixture.                |
