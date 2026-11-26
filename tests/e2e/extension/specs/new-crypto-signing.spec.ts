import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import { blake2AsHex, decodeAddress } from '@polkadot/util-crypto';
import { hexToU8a, u8aWrapBytes } from '@polkadot/util';
import * as sdk from '../../../../src/platform/subtensor-crypto/generated/wallet_crypto';
import { CRYPTO_PROFILES } from '../../../../src/domain/subtensor-crypto/types';
import { test, expect } from '../testbed/test';
import { E2E_CHARLIE_ADDRESS, E2E_PASSWORD } from '../fixtures/config';
import { getPopupState, sendPopupAction, switchToCustomEndpoint } from '../pages/popup';
import { CHAIN_CALLS, CHAIN_PALLETS } from '../fixtures/chain-calls';
import { screenshotLuminance, decodeQr } from '../pages/qr-transfer';
import type { TxOperationStatus } from '../../../../src/shared/types';

// Session persistence contract from src/shared/constants.ts; avoid loading UI i18n in Node.
const TX_OPERATIONS_KEY = 'tao_wallet_tx_operations_v1';
test.use({ actionTimeout: 20_000 });

test('registers a rotating receiver, approves SDK transactions and rejects unsupported PQ messages in the installed wallet', async ({
    extension,
    wallet,
    chain,
    localnet,
    dapp,
    approval,
}, testInfo) => {
    test.setTimeout(420_000);
    await testInfo.attach('hashed-accounts-runtime', {
        body: JSON.stringify(await chain.enableHashedAccounts()),
        contentType: 'application/json',
    });
    dapp.page.setDefaultTimeout(90_000);
    await wallet.setupSoftwareAccounts(chain.wsEndpoint, [{ label: 'Sponsor', pair: chain.devPair('alice') }]);
    const page = await extension.openPopup('account-import');
    await page.getByRole('button', { name: 'Key type sr25519', exact: true }).click();
    await page.getByRole('button', { name: 'ML-DSA-65 · Rotating', exact: true }).click();
    await page.locator('textarea').fill(`0x${randomBytes(32).toString('hex')}`);
    await page.getByPlaceholder(/e.g. Main/).fill('Rotating');
    await page.getByRole('button', { name: 'Import Account', exact: true }).click();
    await expect.poll(async () => (await getPopupState(page)).accounts.length).toBe(2);
    const account = (await getPopupState(page)).accounts.find((item) => item.label === 'Rotating')!;
    await chain.transferFromAlice(account.address, 100_000_000_000n);
    await page.goto(new URL('?screen=receive', page.url()).toString());
    await extension.context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByRole('button', { name: 'Copy Address', exact: true }).click();
    const receiving = await page.evaluate(() => navigator.clipboard.readText());
    expect(receiving).toMatch(/^tao_/);
    const qr = page.getByRole('img', { name: 'Receive', exact: true });
    await expect(page.getByText('Generating…', { exact: true })).toBeHidden();
    // Receive uses light modules on dark ground and the surrounding card as its quiet zone.
    const pixels = await screenshotLuminance(page, await qr.locator('..').screenshot());
    const inverseGray = Buffer.from(Buffer.from(pixels.gray, 'base64').map((value) => 255 - value)).toString('base64');
    expect(decodeQr(pixels.width, pixels.height, inverseGray)).toBe(receiving);
    await page.getByRole('button', { name: 'Register receiving account', exact: true }).click();
    await page.getByRole('button', { name: 'Select Sponsor', exact: true }).click();
    await expect(page.getByText(/Permanent reserve \(not refundable\):/)).toBeVisible();
    const sponsorNonce = await chain.accountNonce(chain.devPair('alice').address);
    await page.locator('input[type="password"]').fill(E2E_PASSWORD);
    await page.getByRole('button', { name: 'Approve registration', exact: true }).click();
    await expect(
        page.getByText('Registration finalized. Refresh registration before continuing with a transfer.', {
            exact: true,
        }),
    ).toBeVisible({ timeout: 90_000 });
    expect(await chain.accountNonce(chain.devPair('alice').address)).toBe(sponsorNonce + 1);
    await page.close();

    await dapp.setRpcEndpoint(chain.wsEndpoint);
    await dapp.startConnectFromUi('Versioned signing acceptance');
    await approval.approveConnect(['Rotating']);
    await dapp.finishUiRequest();
    expect((await dapp.accounts()).map((item) => item.address)).toEqual([account.address]);
    const payload = await chain.buildSignPayload(
        account.address,
        CHAIN_PALLETS.balances,
        CHAIN_CALLS.transferKeepAlive,
        [E2E_CHARLIE_ADDRESS, '1000000'],
        true,
    );
    const nonce = await chain.accountNonce(account.address);
    const before = await chain.freeBalance(E2E_CHARLIE_ADDRESS);
    await dapp.startSignPayloadFromUi({ ...payload, id: 'installed-sdk-payload' } as typeof payload, 'true');
    await approval.approveDirect(E2E_CHARLIE_ADDRESS);
    const response = await dapp.finishUiRequest<{
        id: string;
        signature: string;
        signedTransaction: string;
        signatureFormat: string;
    }>();
    expect(response.id).toBe('installed-sdk-payload');
    expect(response.signatureFormat).toBe('subtensor-authorization-v2');
    expect(response.signature).toMatch(/^0x[0-9a-f]+$/i);
    expect(response.signedTransaction).toMatch(/^0x[0-9a-f]+$/i);
    expect(await chain.accountNonce(account.address)).toBe(nonce);
    const submission = await dapp.submitFromUi();
    expect(submission.signedTransaction).toBe(response.signedTransaction);
    await chain.assertFinalizedTransfer({
        submission,
        from: account.address,
        to: E2E_CHARLIE_ADDRESS,
        amount: 1_000_000n,
    });
    expect(await chain.freeBalance(E2E_CHARLIE_ADDRESS)).toBe(before + 1_000_000n);
    const detailsPage = await extension.context.newPage();
    const detailsQuery = new URLSearchParams({
        variant: 'single',
        tx: blake2AsHex(response.signedTransaction, 256),
        block: submission.blockHash,
        genesis: await chain.genesisHash(),
        rpc: chain.wsEndpoint,
    });
    await detailsPage.goto(
        `chrome-extension://${extension.extensionId}/ui/operation-details/index.html?${detailsQuery}`,
    );
    await expect(detailsPage.getByText('mldsa65-rotating', { exact: true })).toBeVisible();
    await detailsPage.close();

    const nonceBeforeRaw = await chain.accountNonce(account.address);
    const pagesBeforeRaw = extension.context.pages();
    await dapp.page.getByRole('textbox', { name: 'Signer address' }).fill(account.address);
    await dapp.page.getByLabel('Message type').selectOption('bytes');
    await dapp.page.getByRole('textbox', { name: 'Message hex' }).fill('0x68656c6c6f');
    await dapp.page.getByRole('button', { name: 'Sign message', exact: true }).click();
    await expect(dapp.finishUiRequest()).rejects.toThrow('Post-quantum arbitrary message signing is not supported.');
    expect((await dapp.snapshot()).rawResponse).toBeNull();
    approval.assertNoApprovalWindow();
    expect(extension.context.pages()).toEqual(pagesBeforeRaw);
    expect(await chain.accountNonce(account.address)).toBe(nonceBeforeRaw);

    const sendPage = await extension.openPopup('send');
    const walletBefore = await chain.freeBalance(E2E_CHARLIE_ADDRESS);
    const priorOperationIds = await sendPage.evaluate(
        async (key) => Object.keys((await (chrome.storage as any).session.get(key))[key]),
        TX_OPERATIONS_KEY,
    );
    await sendPage.getByRole('combobox').fill(E2E_CHARLIE_ADDRESS);
    await sendPage.getByRole('textbox', { name: 'Amount', exact: true }).fill('0.001');
    await sendPage.getByRole('button', { name: 'Review transfer', exact: true }).click();
    await expect(sendPage.getByRole('heading', { name: 'Confirm Send', exact: true })).toBeVisible();
    await sendPage.getByPlaceholder('Enter your wallet password').fill(E2E_PASSWORD);
    await sendPage.getByRole('button', { name: 'Confirm & Send', exact: true }).click();
    await expect(sendPage.getByText('Send complete', { exact: true })).toBeVisible({ timeout: 90_000 });
    expect(await chain.freeBalance(E2E_CHARLIE_ADDRESS)).toBe(walletBefore + 1_000_000n);
    const stored = await sendPage.evaluate((key) => (chrome.storage as any).session.get(key), TX_OPERATIONS_KEY);
    const operations = Object.values(stored[TX_OPERATIONS_KEY]) as TxOperationStatus[];
    const registration = operations.find((operation) => operation.registration?.recipient === receiving)!;
    const newTransfers = operations.filter(
        (operation) => operation.kind === 'transfer' && !priorOperationIds.includes(operation.operationId),
    );
    expect(newTransfers).toHaveLength(1);
    const transfer = newTransfers[0];
    for (const operation of [registration, transfer]) {
        expect(operation.dispatchOutcome).toBe('success');
        expect(operation.txHash).toMatch(/^0x[0-9a-f]{64}$/i);
        expect(operation.verificationContext?.rpcEndpoint).toBe(chain.wsEndpoint);
        await chain.waitForFinalizedBlockHash(operation.blockHash!);
    }
    const walletIndex = await chain.extrinsicIndexByHash(transfer.blockHash!, transfer.txHash!);
    const walletEvents = await chain.extrinsicEvents(transfer.blockHash!, walletIndex);
    expect(
        walletEvents
            .filter((event) => event.section === 'balances' && event.method === 'Transfer')
            .map((event) => event.data),
    ).toEqual([{ from: account.address, to: E2E_CHARLIE_ADDRESS, amount: 1_000_000n }]);
    const nonceBeforeRefresh = await chain.accountNonce(account.address);
    const sponsorNonceBeforeRefresh = await chain.accountNonce(chain.devPair('alice').address);
    const settingsPage = await extension.openPopup();
    const secondaryEndpoint = localnet.secondaryWsEndpoint;
    await switchToCustomEndpoint(settingsPage, secondaryEndpoint);
    await settingsPage.close();
    await wallet.lockThroughUi();
    // Controlled persistence fixture: retain actual chain hashes/windows/registration
    // terms but model a lost terminal callback. Chain results themselves are never mocked.
    await sendPage.evaluate(
        async ({ key, receipts }) => {
            const values = await (chrome.storage as any).session.get(key);
            const next = values[key];
            for (const receipt of receipts)
                next[receipt.operationId] = {
                    ...receipt,
                    phase: 'error',
                    dispatchOutcome: 'unknown',
                    blockHash: undefined,
                    blockNumber: undefined,
                    error: 'accounts:messageAuthority.verificationUnknown',
                };
            await (chrome.storage as any).session.set({ [key]: next });
        },
        { key: TX_OPERATIONS_KEY, receipts: [registration, transfer] },
    );
    const cdp = await extension.context.newCDPSession(sendPage);
    await cdp.send('ServiceWorker.enable');
    await cdp.send('ServiceWorker.stopAllWorkers');
    expect((await getPopupState(sendPage)).isLocked).toBe(true);
    expect((await getPopupState(sendPage)).network.rpcEndpoint).toBe(secondaryEndpoint);
    const restartedWorker = extension.context.serviceWorkers()[0];
    await restartedWorker.evaluate(() => {
        const observed = globalThis as unknown as { __e2eRpcMethods: Array<{ endpoint: string; method: string }> };
        observed.__e2eRpcMethods = [];
        const original = WebSocket.prototype.send;
        WebSocket.prototype.send = function (data) {
            if (typeof data === 'string')
                observed.__e2eRpcMethods.push({ endpoint: this.url, method: JSON.parse(data).method });
            return original.call(this, data);
        };
    });
    for (const operation of [registration, transfer]) {
        expect(
            (await sendPopupAction(sendPage, 'get_tx_operation_status', { operationId: operation.operationId }))
                ?.dispatchOutcome,
        ).toBe('unknown');
        const refreshed = await sendPopupAction(sendPage, 'get_tx_operation_status', {
            operationId: operation.operationId,
            refresh: true,
        });
        expect(refreshed).toMatchObject({
            txHash: operation.txHash,
            phase: 'done',
            dispatchOutcome: 'success',
            blockHash: operation.blockHash,
            verificationContext: operation.verificationContext,
        });
    }
    expect(await chain.accountNonce(account.address)).toBe(nonceBeforeRefresh);
    expect(await chain.accountNonce(chain.devPair('alice').address)).toBe(sponsorNonceBeforeRefresh);
    expect(await chain.freeBalance(E2E_CHARLIE_ADDRESS)).toBe(walletBefore + 1_000_000n);
    const refreshMethods = await restartedWorker.evaluate(
        () =>
            (globalThis as unknown as { __e2eRpcMethods: Array<{ endpoint: string; method: string }> }).__e2eRpcMethods,
    );
    expect(refreshMethods).toContainEqual({ endpoint: new URL(chain.wsEndpoint).href, method: 'chain_getBlock' });
    expect(refreshMethods.filter(({ method }) => /submit|broadcast/i.test(method))).toEqual([]);
    const receipt = JSON.stringify(
        {
            account: account.address,
            receiving,
            submission,
            signatureFormat: response.signatureFormat,
            messageError: 'Post-quantum arbitrary message signing is not supported.',
            registration,
            transfer,
            refreshMethods,
        },
        null,
        2,
    );
    await testInfo.attach('installed-crypto-transaction.json', {
        body: Buffer.from(receipt),
        contentType: 'application/json',
    });
    await fs.writeFile(testInfo.outputPath('installed-crypto-transaction.json'), receipt);
});

test('retires generation zero through separate fee approval before explicitly signing a hashed Ed25519 message', async ({
    extension,
    wallet,
    chain,
    dapp,
    approval,
}, testInfo) => {
    test.setTimeout(420_000);
    await testInfo.attach('hashed-accounts-runtime', {
        body: JSON.stringify(await chain.enableHashedAccounts()),
        contentType: 'application/json',
    });
    dapp.page.setDefaultTimeout(90_000);
    await wallet.setupSoftwareAccounts(chain.wsEndpoint, [{ label: 'Sponsor', pair: chain.devPair('alice') }]);
    const page = await extension.openPopup('account-import');
    await page.getByRole('button', { name: 'Key type sr25519', exact: true }).click();
    await page.getByRole('button', { name: 'ed25519 · Hashed', exact: true }).click();
    await page.locator('textarea').fill(`0x${randomBytes(32).toString('hex')}`);
    await page.getByPlaceholder(/e.g. Main/).fill('Hashed message');
    await page.getByRole('button', { name: 'Import Account', exact: true }).click();
    await expect.poll(async () => (await getPopupState(page)).accounts.length).toBe(2);
    const account = (await getPopupState(page)).accounts.find((item) => item.label === 'Hashed message')!;
    expect(account.cryptoType).toBe('ed25519-hashed');
    await chain.transferFromAlice(account.address, 100_000_000_000n);
    await page.goto(new URL('?screen=receive', page.url()).toString());
    await extension.context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByRole('button', { name: 'Copy Address', exact: true }).click();
    const receiving = await page.evaluate(() => navigator.clipboard.readText());
    expect(receiving).toMatch(/^tao_/);
    await page.getByRole('button', { name: 'Register receiving account', exact: true }).click();
    await page.getByRole('button', { name: 'Select Sponsor', exact: true }).click();
    await expect(page.getByText(/Permanent reserve \(not refundable\):/)).toBeVisible();
    const sponsorNonce = await chain.accountNonce(chain.devPair('alice').address);
    await page.locator('input[type="password"]').fill(E2E_PASSWORD);
    await page.getByRole('button', { name: 'Approve registration', exact: true }).click();
    await expect(
        page.getByText('Registration finalized. Refresh registration before continuing with a transfer.', {
            exact: true,
        }),
    ).toBeVisible({ timeout: 90_000 });
    expect(await chain.accountNonce(chain.devPair('alice').address)).toBe(sponsorNonce + 1);
    const initialAuthority = await sendPopupAction(page, 'prepare_message_authority', { address: account.address });
    expect(initialAuthority).toMatchObject({ status: 'setup_required', generation: '0', nonce: '1' });
    const priorOperations = await page.evaluate(
        async (key) => Object.keys((await (chrome.storage as any).session.get(key))[key]),
        TX_OPERATIONS_KEY,
    );
    await page.close();

    await dapp.setRpcEndpoint(chain.wsEndpoint);
    await dapp.startConnectFromUi('Hashed message setup acceptance');
    await approval.approveConnect(['Hashed message']);
    await dapp.finishUiRequest();
    expect((await dapp.accounts()).map((item) => item.address)).toEqual([account.address]);
    const message = '0x68656c6c6f';
    await dapp.startSignRawFromUi(account.address, message);
    const rawPage = await approval.waitForApproval();
    await expect(rawPage.getByRole('heading', { name: 'Sign message', exact: true })).toBeVisible();
    await rawPage.getByRole('button', { name: 'Message signing', exact: true }).click();
    const sheet = rawPage.getByRole('dialog', { name: 'Message signing', exact: true });
    await sheet.getByRole('button', { name: 'Refresh authority', exact: true }).click();
    await sheet.getByRole('button', { name: 'Retire generation zero', exact: true }).click();
    await expect(sheet.getByText(/Estimated fee:/)).toBeVisible();
    await expect(sheet.locator('input[type="password"]')).toBeVisible();
    expect((await dapp.snapshot()).rawResponse).toBeNull();
    expect(await chain.accountNonce(account.address)).toBe(1);
    await sheet.locator('input[type="password"]').fill(E2E_PASSWORD);
    await sheet.getByRole('button', { name: 'Approve setup and fee', exact: true }).click();
    await expect(
        sheet.getByText('Transaction included. Refresh authority after finalization.', { exact: true }),
    ).toBeVisible({ timeout: 90_000 });
    expect(await dapp.snapshot()).toMatchObject({ pendingKind: 'signRaw', rawResponse: null });
    const stored = await rawPage.evaluate((key) => (chrome.storage as any).session.get(key), TX_OPERATIONS_KEY);
    const setupOperations = (Object.values(stored[TX_OPERATIONS_KEY]) as TxOperationStatus[]).filter(
        (operation) => !priorOperations.includes(operation.operationId),
    );
    expect(setupOperations).toHaveLength(1);
    const retirement = setupOperations[0];
    expect(retirement.dispatchOutcome).toBe('success');
    expect(retirement.txHash).toMatch(/^0x[0-9a-f]{64}$/i);
    expect(retirement.verificationContext?.rpcEndpoint).toBe(chain.wsEndpoint);
    await chain.waitForFinalizedBlockHash(retirement.blockHash!);
    expect(await dapp.snapshot()).toMatchObject({ pendingKind: 'signRaw', rawResponse: null });
    await sheet.getByRole('button', { name: 'Refresh authority', exact: true }).click();
    await expect(sheet.getByText('Message signing is available.', { exact: true })).toBeVisible();
    const authority = await sendPopupAction(rawPage, 'prepare_message_authority', { address: account.address });
    expect(authority).toMatchObject({ status: 'ready', generation: '1', nonce: '2' });
    expect(await chain.accountNonce(account.address)).toBe(2);
    // Refresh disables its button temporarily. Restore sheet focus for scoped Escape.
    await sheet.getByRole('button', { name: 'Refresh authority', exact: true }).focus();
    await rawPage.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    expect(await dapp.snapshot()).toMatchObject({ pendingKind: 'signRaw', rawResponse: null });
    await approval.confirm(rawPage);
    const raw = await dapp.finishUiRequest<{ signature: string; signatureFormat: string; genesisHash: string }>();
    expect(raw.signatureFormat).toBe('subtensor-hashed-message-v1');
    expect(raw.genesisHash).toBe(await chain.genesisHash());
    expect(raw.signature).toMatch(/^0x[0-9a-f]+$/i);
    sdk.initSync({
        module: await fs.readFile(
            new URL('../../../../src/platform/subtensor-crypto/generated/wallet_crypto_bg.wasm', import.meta.url),
        ),
    });
    const receiver = new sdk.Receiver(receiving);
    try {
        expect(receiver.profile).toBe(CRYPTO_PROFILES['ed25519-hashed'].code);
        expect(receiver.accountId).toEqual(decodeAddress(account.address));
        expect(
            sdk.verifyMessage(
                receiver.profile,
                receiver.descriptor,
                u8aWrapBytes(hexToU8a(message)),
                hexToU8a(raw.signature),
            ),
        ).toBe(true);
        expect(
            sdk.verifyMessage(
                receiver.profile,
                receiver.descriptor,
                u8aWrapBytes(hexToU8a('0x646966666572656e74')),
                hexToU8a(raw.signature),
            ),
        ).toBe(false);
    } finally {
        receiver.free();
    }
    expect(await chain.accountNonce(account.address)).toBe(2);
    await dapp.startSignRawFromUi(account.address, '0x63616e63656c');
    await approval.rejectRaw();
    await expect(dapp.finishUiRequest()).rejects.toThrow('User rejected request.');
    expect((await dapp.snapshot()).rawResponse).toBeNull();
    expect(await chain.accountNonce(account.address)).toBe(2);
    const receipt = JSON.stringify(
        { account: account.address, receiving, initialAuthority, retirement, authority, raw },
        null,
        2,
    );
    await testInfo.attach('installed-hashed-message.json', {
        body: Buffer.from(receipt),
        contentType: 'application/json',
    });
    await fs.writeFile(testInfo.outputPath('installed-hashed-message.json'), receipt);
});
