import type { Page } from '@playwright/test';
import type { SignerPayloadJSON } from '@polkadot-api/tx-utils';

export type SignedTransactionMode = 'true' | 'false' | 'omit';

export interface SignPayloadResponse {
    id?: number | string;
    signature: string;
    signedTransaction?: string;
}

export interface DappSubmission {
    blockHash: string;
    extrinsicIndex: number;
    signedTransaction: string;
}

interface DappSnapshot {
    pendingKind: string | null;
    rawResponse: unknown;
    lastRequest: unknown;
    lastSubmission: DappSubmission | null;
    lastError: { message: string } | null;
    signedTransaction: string;
}

export class DappHarness {
    readonly pageErrors: string[] = [];
    readonly consoleErrors: string[] = [];

    constructor(readonly page: Page) {
        page.on('pageerror', (error) => this.pageErrors.push(error.message));
        page.on('console', (message) => {
            if (message.type() === 'error') this.consoleErrors.push(message.text());
        });
    }

    async open(origin: string): Promise<void> {
        await this.page.goto(origin, { waitUntil: 'domcontentloaded' });
        await this.page.evaluate(() => (window as any).testDapp.ready());
    }

    async setRpcEndpoint(endpoint: string): Promise<void> {
        await this.page.getByRole('textbox', { name: 'WebSocket endpoint' }).fill(endpoint);
    }

    async checkEndpointFromUi(): Promise<{ endpoint: string; finalizedHead: string }> {
        await this.page.getByRole('button', { name: 'Check endpoint' }).click();
        return this.waitForUiResult<{ endpoint: string; finalizedHead: string }>();
    }

    async startConnectFromUi(appName: string): Promise<void> {
        await this.page.getByRole('textbox', { name: 'App name' }).fill(appName);
        await this.page.getByRole('button', { name: 'Connect', exact: true }).click();
        await this.waitForPendingKind('connect');
    }

    async connectFromUi(appName: string): Promise<{ connected: true; provider: string }> {
        await this.page.getByRole('textbox', { name: 'App name' }).fill(appName);
        await this.page.getByRole('button', { name: 'Connect', exact: true }).click();
        return this.waitForUiResult<{ connected: true; provider: string }>();
    }

    async accountsFromUi(): Promise<Array<{ address: string; name?: string }>> {
        await this.page.getByRole('button', { name: 'Get accounts' }).click();
        return this.waitForUiResult<Array<{ address: string; name?: string }>>();
    }

    async startSignPayloadFromUi(payload: SignerPayloadJSON, mode: SignedTransactionMode): Promise<void> {
        await this.page.getByRole('textbox', { name: 'Payload JSON' }).fill(JSON.stringify(payload, null, 2));
        await this.page.getByLabel('withSignedTransaction').selectOption(mode);
        await this.page.getByRole('button', { name: 'Sign payload', exact: true }).click();
        await this.waitForPendingKind('signPayload');
    }

    async signPayloadFromUi(payload: SignerPayloadJSON, mode: SignedTransactionMode): Promise<SignPayloadResponse> {
        await this.page.getByRole('textbox', { name: 'Payload JSON' }).fill(JSON.stringify(payload, null, 2));
        await this.page.getByLabel('withSignedTransaction').selectOption(mode);
        await this.page.getByRole('button', { name: 'Sign payload', exact: true }).click();
        return this.waitForUiResult<SignPayloadResponse>();
    }

    async startSignRawFromUi(address: string, data: string, type: 'bytes' | 'payload' = 'bytes'): Promise<void> {
        await this.page.getByRole('textbox', { name: 'Signer address' }).fill(address);
        await this.page.getByLabel('Message type').selectOption(type);
        await this.page.getByRole('textbox', { name: 'Message hex' }).fill(data);
        await this.page.getByRole('button', { name: 'Sign message', exact: true }).click();
        await this.waitForPendingKind('signRaw');
    }

    async finishUiRequest<T = SignPayloadResponse>(): Promise<T> {
        return this.waitForUiResult<T>();
    }

    async submitFromUi(): Promise<DappSubmission> {
        await this.page.getByRole('button', { name: 'Submit and wait for finalization' }).click();
        await this.page.waitForFunction(() => {
            const snapshot = (window as any).testDapp.snapshot();
            return snapshot.lastSubmission !== null || snapshot.lastError !== null;
        });
        const snapshot = await this.snapshot();
        if (snapshot.lastError) throw new Error(snapshot.lastError.message);
        if (!snapshot.lastSubmission) throw new Error('dApp UI did not record a submission.');
        return snapshot.lastSubmission;
    }

    async notifyFromUi(params: Record<string, unknown>): Promise<{ notified: true }> {
        await this.page
            .getByRole('textbox', { name: 'notifyTxSubmitted params JSON' })
            .fill(JSON.stringify(params, null, 2));
        await this.page.getByRole('button', { name: 'Send notification' }).click();
        return this.waitForUiResult<{ notified: true }>();
    }

    async disconnectFromUi(): Promise<{ disconnected: true }> {
        await this.page.getByRole('button', { name: 'Disconnect' }).click();
        return this.waitForUiResult<{ disconnected: true }>();
    }

    async accountsAfterDisconnect(): Promise<Array<{ address: string; name?: string }>> {
        return this.page.evaluate(() => (window as any).testDapp.disconnectedAccounts());
    }

    async signRawAfterDisconnect(request: {
        address: string;
        data: string;
        type: 'bytes';
    }): Promise<{ signature: string }> {
        await this.page.evaluate((payload) => (window as any).testDapp.startDisconnectedSignRaw(payload), request);
        return this.page.evaluate(() => (window as any).testDapp.finish());
    }

    async startConnect(): Promise<void> {
        await this.page.evaluate(() => (window as any).testDapp.startConnect());
    }

    async finishConnect(): Promise<void> {
        await this.page.evaluate(() => (window as any).testDapp.finish());
    }

    async accounts(): Promise<Array<{ address: string; name?: string }>> {
        return this.page.evaluate(() => (window as any).testDapp.accounts());
    }

    async startSignPayload(payload: SignerPayloadJSON, mode: SignedTransactionMode): Promise<void> {
        await this.page.evaluate(
            ({ request, requestMode }) => (window as any).testDapp.startSignPayload(request, requestMode),
            { request: payload, requestMode: mode },
        );
        await this.page.waitForFunction(() => (window as any).testDapp.snapshot().pendingKind === 'signPayload');
    }

    async finishSignPayload(): Promise<SignPayloadResponse> {
        return this.page.evaluate(() => (window as any).testDapp.finish());
    }

    async signRaw(request: { address: string; data: string; type: 'bytes' }): Promise<{ signature: string }> {
        await this.page.evaluate((payload) => (window as any).testDapp.startSignRaw(payload), request);
        return this.page.evaluate(() => (window as any).testDapp.finish());
    }

    async submitWalletTransaction(wsEndpoint: string, response: SignPayloadResponse): Promise<DappSubmission> {
        if (!response.signedTransaction) throw new Error('Wallet response does not contain a signed transaction.');
        return this.page.evaluate(
            ({ endpoint, signedTransaction }) =>
                (window as any).testDapp.submitSignedTransaction(endpoint, signedTransaction),
            { endpoint: wsEndpoint, signedTransaction: response.signedTransaction },
        );
    }

    async notifyTxSubmitted(params: Record<string, unknown>): Promise<void> {
        await this.page.evaluate((value) => (window as any).testDapp.notifyTxSubmitted(value), params);
    }

    assertClean(): void {
        if (this.pageErrors.length > 0) throw new Error(`dApp page errors: ${this.pageErrors.join('; ')}`);
        if (this.consoleErrors.length > 0) throw new Error(`dApp console errors: ${this.consoleErrors.join('; ')}`);
    }

    private async waitForPendingKind(kind: string): Promise<void> {
        await this.page.waitForFunction(
            (expectedKind) => (window as any).testDapp.snapshot().pendingKind === expectedKind,
            kind,
        );
    }

    private async waitForUiResult<T>(): Promise<T> {
        await this.page.waitForFunction(() => {
            const snapshot = (window as any).testDapp.snapshot();
            return snapshot.pendingKind === null && (snapshot.rawResponse !== null || snapshot.lastError !== null);
        });
        const snapshot = await this.snapshot();
        if (snapshot.lastError) throw new Error(snapshot.lastError.message);
        return snapshot.rawResponse as T;
    }

    snapshot(): Promise<DappSnapshot> {
        return this.page.evaluate(() => (window as any).testDapp.snapshot());
    }
}
