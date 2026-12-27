/**
 * Unit tests for SignRequest wizard (src/ui/approval/screens/sign-request.test.tsx).
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import {
    APPROVAL_KIND,
    KIND,
    type ApprovalRequestRecord,
    type ProxyRelationship,
    type SignPayloadRequestData,
    type VaultAccountPublicInfo,
} from '../../../shared/types';
import { formatProxyBadge } from '../../../domain/proxy';
import { truncateMiddle } from '../../lib/format';
import {
    buildProxySigningPlan,
    getActOnBehalfGroup,
    PROXY_ELIGIBILITY_ERRORS,
} from '../../../domain/proxy-signing-plan';
import { LEDGER_ERROR } from '../../../shared/ledger-errors';
import { APPROVAL_ERROR_MESSAGES } from '../../../shared/tx-messages';
import { setupI18nForTests } from '../../../i18n/test-setup';
import { SignRequest } from './SignRequest';

vi.stubGlobal('chrome', {
    storage: { local: { get: vi.fn().mockResolvedValue({}), set: vi.fn().mockResolvedValue(undefined) } },
    i18n: { getUILanguage: () => 'en' },
});

beforeAll(async () => {
    await setupI18nForTests();
});

const { sendMessageMock, onDoneMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
    onDoneMock: vi.fn(),
}));

vi.mock('../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../shared/vault-settings', () => ({
    isVaultV7Enabled: vi.fn(async () => false),
    setVaultV7Enabled: vi.fn(async () => undefined),
}));

vi.mock('../../components/AuthConfirm', () => ({
    AuthConfirm: ({
        password,
        onPasswordChange,
        onAuth,
        placeholder,
        loading: _loading,
        disabled = false,
    }: {
        password: string;
        onPasswordChange: (v: string) => void;
        onAuth: (r: { password?: string; passkeyPrfOutput?: string }) => void;
        placeholder?: string;
        loading?: boolean;
        disabled?: boolean;
    }) => (
        <input
            data-testid="password-input"
            data-held={String(disabled)}
            value={password}
            onInput={(e: Event) => {
                const val = (e.target as HTMLInputElement).value;
                onPasswordChange(val);
            }}
            onKeyDown={(e: KeyboardEvent) => {
                if (e.key === 'Enter') onAuth({ password });
            }}
            placeholder={placeholder || 'Password'}
        />
    ),
}));

async function flushMicrotasks(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
}

async function navigateToConfirm(): Promise<void> {
    // Skip disabled Next (blocked wizard): fireEvent.click ignores `disabled` and would
    // otherwise loop forever when callDecodeStatus is missing/non-ok.
    let nextBtn = screen.queryByRole('button', { name: 'Next' }) as HTMLButtonElement | null;
    while (nextBtn && !nextBtn.disabled) {
        fireEvent.click(nextBtn);
        await flushMicrotasks();
        nextBtn = screen.queryByRole('button', { name: 'Next' }) as HTMLButtonElement | null;
    }
}

async function navigateToSignAs(): Promise<void> {
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await flushMicrotasks();
}

function attachBackendProxyPlan(
    req: ApprovalRequestRecord,
    accounts: VaultAccountPublicInfo[],
    proxyRelationships: ProxyRelationship[],
): ApprovalRequestRecord {
    const signData = req.data as SignPayloadRequestData;
    req.proxyPlan = buildProxySigningPlan(
        signData.request.address,
        accounts,
        signData.request.method ?? '',
        proxyRelationships,
        false,
    );
    return req;
}

function makeSignPayloadRequest(signerKind?: 'ledger' | 'software'): ApprovalRequestRecord {
    const now = Date.now();
    return {
        id: 'req_sign_payload_1',
        kind: APPROVAL_KIND.sign_payload,
        origin: 'https://dapp.example',
        status: 'pending',
        approvalWindowId: 1,
        createdAt: now,
        updatedAt: now,
        expiresAt: now + 60_000,
        callDecodeStatus: 'ok',
        proxyPlan: { kind: KIND.direct, feePayerAddress: '5Dw6x2uxb5fA8hATY6QXg6S8x7bFjXy9m8Pv6xQk2o9J3KxL' },
        data: {
            request: {
                id: 1,
                address: '5Dw6x2uxb5fA8hATY6QXg6S8x7bFjXy9m8Pv6xQk2o9J3KxL',
                blockHash: '0x1234',
                blockNumber: 1,
                era: '0x00',
                genesisHash: '0xabcd',
                method: '0x0600',
                nonce: 1,
                specVersion: 1,
                tip: 0,
                transactionVersion: 1,
                version: 4,
            },
            ...(signerKind ? { signerKind } : {}),
        },
    };
}

const ORDER_WARNING =
    'This request can place a limit order that sells your stake or spends your TAO at any price. Approve only if you are placing a limit order on this site now.';

describe('SignRequest for a raw message', () => {
    const ADDRESS = '5Dw6x2uxb5fA8hATY6QXg6S8x7bFjXy9m8Pv6xQk2o9J3KxL';
    const ORDER = `0x${'ab'.repeat(32)}`;
    const ORDER_SENTENCE = 'Limit order v1: Stop-loss 1 on subnet 1';
    const hex = (text: string) => `0x${Buffer.from(text).toString('hex')}`;
    const GENERAL_WARNING = 'Signing arbitrary data. Only approve if you trust this site.';
    const PROOF_OF_CONTROL = 'Proves you control this account. No transaction is sent.';

    const open = (data: string, signer: object = { kind: KIND.software }, origin = 'https://dapp.example') => {
        sendMessageMock.mockReset();
        sendMessageMock.mockImplementation((action: string) =>
            Promise.resolve(action === 'approve_request' ? { status: 'approved' } : {}),
        );
        const now = Date.now();
        const request = {
            id: 'req_sign_raw_1',
            kind: APPROVAL_KIND.sign_raw,
            origin,
            status: 'pending',
            createdAt: now,
            updatedAt: now,
            expiresAt: now + 60_000,
            data: { request: { address: ADDRESS, data, type: 'bytes' } },
        } as unknown as ApprovalRequestRecord;
        const account = { id: 'one', label: 'One', address: ADDRESS, createdAt: '', signer } as VaultAccountPublicInfo;
        render(
            <SignRequest
                request={request}
                accounts={[account]}
                proxyRelationships={[]}
                autoLockMinutes={15}
                isLocked={false}
                networkName="Test"
                blockTimeSeconds={12}
                genesisHash="0xabcd"
                rpcEndpoint="wss://test"
                onDone={onDoneMock}
            />,
        );
    };
    const approve = () =>
        screen.getByRole('button', { name: /^(Approve|Confirm|Sign with Vault)$/ }) as HTMLButtonElement;
    const approvals = () => sendMessageMock.mock.calls.filter(([action]) => action === 'approve_request');
    const tick = () => fireEvent.click(screen.getByRole('checkbox', { name: 'I am placing a limit order' }));

    afterEach(() => cleanup());

    it.each(['https://dapp.example', 'https://taoswap.org'])(
        'that can place a limit order: says so, and waits for the user to say it is one (%s)',
        async (origin) => {
            open(ORDER, undefined, origin);
            expect(screen.getByText(ORDER_WARNING).closest('.inline-danger')).toBeTruthy();
            expect(screen.queryByText(GENERAL_WARNING)).toBeNull();
            expect(screen.queryByText(PROOF_OF_CONTROL)).toBeNull();

            const password = screen.getByTestId('password-input');
            fireEvent.input(password, { target: { value: 'secret' } });
            expect(approve().disabled).toBe(true);
            expect(password.dataset.held).toBe('true');
            fireEvent.keyDown(password, { key: 'Enter' });
            await flushMicrotasks();
            expect(approvals()).toEqual([]);

            tick();
            expect(approve().disabled).toBe(false);
            expect(password.dataset.held).toBe('false');
            tick();
            expect(approve().disabled).toBe(true);
            tick();
            fireEvent.click(approve());
            await waitFor(() => expect(approvals()).toHaveLength(1));
        },
    );

    it.each([
        ['a Ledger, an id', { kind: KIND.ledger }, ORDER],
        ['a Ledger, the sentence of an order', { kind: KIND.ledger }, hex(ORDER_SENTENCE)],
        ['Polkadot Vault', { kind: KIND.qr_signer }, ORDER],
    ])('waits for the same word before a device is asked to sign: %s', async (_, signer, data) => {
        open(data, signer);
        expect(screen.getByText(ORDER_WARNING)).toBeTruthy();
        expect(approve().disabled).toBe(true);
        tick();
        fireEvent.click(approve());
        await waitFor(() => expect(approvals()).toHaveLength(1));
    });

    it.each([
        ['a text', 'Sign in to dapp.example', undefined],
        ['the sentence of an order, which only a Ledger signs as one', ORDER_SENTENCE, undefined],
        ['the same on Polkadot Vault', ORDER_SENTENCE, { kind: KIND.qr_signer }],
        ['a text on a Ledger', 'Sign in to dapp.example', { kind: KIND.ledger }],
    ])('keeps its general warning for anything else: %s', (_, text, signer) => {
        open(hex(text), signer);
        expect(screen.getByText(text)).toBeTruthy();
        expect(screen.getByText(GENERAL_WARNING)).toBeTruthy();
        expect(screen.getByText(PROOF_OF_CONTROL)).toBeTruthy();
        expect(screen.queryByRole('checkbox', { name: 'I am placing a limit order' })).toBeNull();
        if (!signer) fireEvent.input(screen.getByTestId('password-input'), { target: { value: 'secret' } });
        expect(approve().disabled).toBe(false);
    });
});

describe('SignRequest for a transaction', () => {
    const order = { section: 'limitOrders', method: 'authorizeOrder', args: [{ name: 'order', value: 'V1' }] };
    const other = { section: 'system', method: 'remark', args: [{ name: 'remark', value: '0x00' }] };
    const batch = { section: 'utility', method: 'batchAll', args: [], innerCalls: [other, order] };

    const open = (call: { section: string; method: string }, more: Partial<ApprovalRequestRecord> = {}) => {
        sendMessageMock.mockReset();
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'decode_call_data') return Promise.resolve(call);
            if (action === 'approve_request') return Promise.resolve({ status: 'approved' });
            return Promise.resolve(action === 'estimate_sign_request_fee' ? { estimatedFeeRao: '1' } : {});
        });
        const request = makeSignPayloadRequest('software');
        request.decodedCall = { palletName: call.section, callName: call.method };
        request.description = { transfer: null, staking: null, lending: [], mevShield: false, batchLabel: null };
        const window = (told: Partial<ApprovalRequestRecord>) => (
            <SignRequest
                request={{ ...request, ...told }}
                accounts={[]}
                proxyRelationships={[]}
                autoLockMinutes={15}
                isLocked={false}
                networkName="Test"
                blockTimeSeconds={12}
                genesisHash="0xabcd"
                rpcEndpoint="wss://test"
                onDone={onDoneMock}
            />
        );
        const { rerender } = render(window(more));
        return (told: Partial<ApprovalRequestRecord>) => rerender(window(told));
    };
    const approvals = () => sendMessageMock.mock.calls.filter(([action]) => action === 'approve_request');

    afterEach(() => cleanup());

    it('that places a limit order: says what the chain told of it, and that its position is unread until then', async () => {
        const limitOrder = {
            type: 'TakeProfit' as const,
            signer: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
            netuid: 118,
            hotkey: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
            amount: { rao: '1000000000' },
            limitPriceRao: '2875800',
            worstPriceRao: null,
            expiresAt: '1799759373865',
            feePpb: 0,
            feeRecipient: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
            relayers: null,
            allowsPartialFills: false,
            feedsLinkedOrder: false,
            nonce: '3',
            chainId: '964',
        };
        const carried = { section: 'proxy', method: 'proxy', args: [], innerCalls: [other, { ...order, limitOrder }] };
        const poll = open(carried);
        const unread = 'Your position on SN118 could not be read: this order may sell all of it.';
        expect(await screen.findByText(unread)).toBeTruthy();

        poll({ orderFacts: [{ subnetName: 'HODL', validatorName: 'Kusanagi', sellsWholePosition: true }] });
        const whole = 'This order can sell all, or nearly all, of your position on SN118 HODL.';
        expect(await screen.findByText(whole)).toBeTruthy();
        expect(screen.queryByText(unread)).toBeNull();
        for (const name of ['SN118 HODL', 'Kusanagi']) expect(screen.getByText(name)).toBeTruthy();
    });

    it.each([
        ['itself', order],
        ['by a call it carries', { section: 'proxy', method: 'proxy', args: [], innerCalls: [batch] }],
    ])('that places a limit order %s: waits for the user to say it is one', async (_, call) => {
        open(call);
        expect((await screen.findByText(ORDER_WARNING)).closest('.inline-danger')).toBeTruthy();
        expect(screen.getByText('Verify this looks correct before you proceed.')).toBeTruthy();
        const password = screen.getByTestId('password-input');
        fireEvent.input(password, { target: { value: 'secret' } });
        fireEvent.keyDown(password, { key: 'Enter' });
        await flushMicrotasks();
        const approve = screen.getByRole('button', { name: 'Approve' }) as HTMLButtonElement;
        expect(approve.disabled).toBe(true);
        expect(approvals()).toEqual([]);

        fireEvent.click(screen.getByRole('checkbox', { name: 'I am placing a limit order' }));
        fireEvent.click(approve);
        await waitFor(() => expect(approvals()).toHaveLength(1));
    });

    it('that could not be read: says so, and tells of no call, in its details either', async () => {
        sendMessageMock
            .mockReset()
            .mockImplementation((action: string) => Promise.resolve(action === 'decode_call_data' ? other : {}));
        render(
            <SignRequest
                request={{
                    ...makeSignPayloadRequest('software'),
                    decodedCall: null,
                    callDecodeStatus: 'metadata_missing',
                }}
                accounts={[]}
                proxyRelationships={[]}
                autoLockMinutes={15}
                isLocked={false}
                networkName="Test"
                blockTimeSeconds={12}
                genesisHash="0xabcd"
                rpcEndpoint="wss://test"
                onDone={onDoneMock}
            />,
        );
        expect(screen.getAllByText(/^This call cannot be verified/).length).toBeGreaterThan(0);
        fireEvent.click(screen.getByRole('button', { name: 'Request details' }));
        expect(await screen.findByText('Unable to decode this call data.')).toBeTruthy();
        await flushMicrotasks();
        expect(sendMessageMock.mock.calls.map(([action]) => action)).not.toContain('decode_call_data');
        expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(true);
        expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    });

    it('that places none: asks nothing more', async () => {
        open({ section: 'utility', method: 'batchAll', args: [], innerCalls: [other, other] } as typeof batch);
        const password = await screen.findByTestId('password-input');
        await waitFor(() => expect(password.closest('[hidden]')).toBeNull());
        fireEvent.input(password, { target: { value: 'secret' } });
        expect(screen.queryByText(ORDER_WARNING)).toBeNull();
        expect((screen.getByRole('button', { name: 'Approve' }) as HTMLButtonElement).disabled).toBe(false);
    });
});

describe('SignRequest password confirmation', () => {
    beforeEach(() => {
        sendMessageMock.mockReset();
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'estimate_sign_request_fee') return Promise.resolve({ estimatedFeeRao: '127000' });
            if (action === 'get_account_balances') return Promise.resolve({});
            return undefined;
        });
        onDoneMock.mockReset();
    });

    afterEach(() => {
        cleanup();
    });

    it('shows remember-password label with configured auto-lock minutes', async () => {
        render(
            <SignRequest
                request={makeSignPayloadRequest()}
                accounts={[]}
                proxyRelationships={[]}
                autoLockMinutes={15}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToConfirm();
        expect(screen.getByText('Skip verification for the next 15 min')).toBeTruthy();
    });

    it.each([
        ['a batch', { batchLabel: 'Batch all' }],
        ['a call without a card', { batchLabel: null }],
    ])('approves %s only once its calls are on screen', async (_name, { batchLabel }) => {
        const reads: Array<{ resolve: (value: unknown) => void; reject: (error: Error) => void }> = [];
        sendMessageMock.mockImplementation((action: string) =>
            action === 'decode_call_data'
                ? new Promise((resolve, reject) => reads.push({ resolve, reject }))
                : Promise.resolve(action === 'estimate_sign_request_fee' ? { estimatedFeeRao: '1' } : {}),
        );
        const request = makeSignPayloadRequest('software');
        request.decodedCall = { palletName: 'utility', callName: 'batchAll' };
        request.description = { transfer: null, staking: null, lending: [], mevShield: false, batchLabel };
        render(
            <SignRequest
                request={request}
                accounts={[]}
                proxyRelationships={[]}
                autoLockMinutes={15}
                isLocked={false}
                networkName="Test"
                blockTimeSeconds={12}
                genesisHash="0xabcd"
                rpcEndpoint="wss://test"
                onDone={onDoneMock}
            />,
        );
        await navigateToConfirm();
        expect(screen.queryByTestId('password-input')?.closest('[hidden]')).not.toBeNull();
        reads[0].reject(new Error('worker gone'));
        expect(await screen.findByText('Unable to decode batched calls.')).toBeTruthy();
        expect(screen.queryByTestId('password-input')?.closest('[hidden]')).not.toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
        const args = [
            { name: 'dest', value: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty' },
            { name: 'value', value: '9000000000' },
        ];
        const payment = { section: 'balances', method: 'transferKeepAlive', args };
        reads[1].resolve({ section: 'utility', method: 'batchAll', args: [], innerCalls: [payment] });
        expect(await screen.findByText('9 TAO')).toBeTruthy();
        expect(screen.getByTestId('password-input').closest('[hidden]')).toBeNull();
    });

    it.each([
        [0, '0.0001'],
        [1_000_000_000, '1.0001'],
    ])('counts a tip of %s rao in what the signature costs', async (tip, total) => {
        sendMessageMock.mockImplementation((type: string) =>
            Promise.resolve(type === 'estimate_sign_request_fee' ? { estimatedFeeRao: '100000' } : {}),
        );
        const request = makeSignPayloadRequest('software');
        (request.data as SignPayloadRequestData).request.tip = tip;
        const { container } = render(
            <SignRequest
                request={request}
                accounts={[]}
                proxyRelationships={[]}
                autoLockMinutes={15}
                isLocked={false}
                networkName="Test"
                blockTimeSeconds={12}
                genesisHash="0xabcd"
                rpcEndpoint="wss://test"
                onDone={onDoneMock}
            />,
        );
        await vi.waitFor(() => expect(container.querySelector('.fee-summary')?.textContent).toContain('0.0001'));
        const cost = container.querySelector('.fee-summary')!.textContent!;
        expect(cost.includes('Tip')).toBe(tip > 0);
        expect(cost).toContain(total);
    });

    it('says what a lock holds and what the network unstakes with a partial sale', async () => {
        const request = makeSignPayloadRequest('software');
        request.sweptRests = [{ netuid: 64, amountRao: '300000000', minimumRao: '20000000' }];
        request.lockedSales = [
            { netuid: 9, isWhole: false },
            { netuid: 64, isWhole: true },
        ];
        render(
            <SignRequest
                request={request}
                accounts={[]}
                proxyRelationships={[]}
                autoLockMinutes={15}
                isLocked={true}
                networkName="Test"
                blockTimeSeconds={12}
                genesisHash="0xabcd"
                rpcEndpoint="wss://test"
                onDone={onDoneMock}
            />,
        );
        await navigateToConfirm();
        for (const sentence of [
            'What stays (0.3 Alpha) is worth under 0.02 TAO, so the network unstakes it too.',
            'Part of the stake on SN9 is locked. The sale fails if it takes more than the unlocked part.',
            'None of the stake on SN64 can be sold now: it is locked.',
        ])
            expect(screen.getByText(sentence)).toBeTruthy();
    });

    it('forgets a password typed once the wallet locks', async () => {
        sendMessageMock.mockResolvedValue({ status: 'approved' });
        const window = (isLocked: boolean) => (
            <SignRequest
                request={makeSignPayloadRequest()}
                accounts={[]}
                proxyRelationships={[]}
                autoLockMinutes={20}
                isLocked={isLocked}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />
        );
        const { rerender } = render(window(false));
        await navigateToConfirm();
        const field = () => screen.getByTestId('password-input') as HTMLInputElement;
        fireEvent.input(field(), { target: { value: 'StrongPass1!' } });
        await waitFor(() => expect(field().value).toBe('StrongPass1!'));

        rerender(window(true));
        await waitFor(() => expect(field().value).toBe(''));
    });

    it('requires password and sends rememberPassword flag on approve', async () => {
        sendMessageMock.mockResolvedValue({ status: 'approved' });
        render(
            <SignRequest
                request={makeSignPayloadRequest()}
                accounts={[]}
                proxyRelationships={[]}
                autoLockMinutes={20}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToConfirm();

        const approveButton = screen.getByRole('button', { name: 'Approve' }) as HTMLButtonElement;
        expect(approveButton.disabled).toBe(true);

        fireEvent.input(screen.getByPlaceholderText('Password'), {
            target: { value: 'StrongPass1!' },
        });
        fireEvent.click(screen.getByLabelText('Skip verification for the next 20 min'));
        fireEvent.click(approveButton);
        await flushMicrotasks();

        expect(sendMessageMock).toHaveBeenCalledWith('approve_request', {
            requestId: 'req_sign_payload_1',
            password: 'StrongPass1!',
            rememberPassword: true,
        });
        expect(onDoneMock).toHaveBeenCalledTimes(1);
    });

    it('shows AlertSheet with warning tone for action-required ledger error from background', async () => {
        // A device error worth retrying leaves the request open — the backend keeps it pending
        // rather than resolving it, which is what makes the retry in the sheet meaningful.
        sendMessageMock.mockResolvedValue({
            status: 'pending',
            error: 'Ledger is busy with another request. Wait a second and try again.',
        });
        render(
            <SignRequest
                request={makeSignPayloadRequest()}
                accounts={[
                    {
                        id: 'acct_ledger',
                        label: 'Ledger',
                        address: '5Dw6x2uxb5fA8hATY6QXg6S8x7bFjXy9m8Pv6xQk2o9J3KxL',
                        createdAt: '2024-01-01T00:00:00.000Z',
                        signer: {
                            kind: KIND.ledger,
                            publicKeyHex: '0x00',
                            derivationPath: "m/44'/354'/0'/0'/0'",
                            ledgerAccountIndex: 0,
                            ledgerAddressOffset: 0,
                        },
                    },
                ]}
                proxyRelationships={[]}
                autoLockMinutes={20}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToConfirm();
        fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
        await flushMicrotasks();

        expect(onDoneMock).not.toHaveBeenCalled();
        expect(screen.getByRole('dialog', { name: 'Device Busy' })).toBeTruthy();
        expect(screen.getByText('Ledger is busy with another request. Wait a second and try again.')).toBeTruthy();
        expect(screen.getByText('Ledger is processing another request. Wait briefly and retry.')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
    });

    it('shows the localized generic error when a device approval fails without a public error message', async () => {
        sendMessageMock.mockResolvedValue({ status: 'error' });
        render(
            <SignRequest
                request={makeSignPayloadRequest('ledger')}
                accounts={[]}
                proxyRelationships={[]}
                autoLockMinutes={20}
                isLocked={true}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToConfirm();
        fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
        await flushMicrotasks();

        expect(onDoneMock).not.toHaveBeenCalled();
        expect(screen.getByText('This request could not be completed.')).toBeTruthy();
    });

    it('keeps a software approval open with a dismiss-only terminal revalidation error', async () => {
        sendMessageMock.mockResolvedValue({
            status: 'error',
            error: APPROVAL_ERROR_MESSAGES.regularProxyRelationshipUnavailable,
        });
        render(
            <SignRequest
                request={makeSignPayloadRequest()}
                accounts={[]}
                proxyRelationships={[]}
                autoLockMinutes={20}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToConfirm();
        fireEvent.input(screen.getByPlaceholderText('Password'), { target: { value: 'StrongPass1!' } });
        fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
        await flushMicrotasks();

        expect(onDoneMock).not.toHaveBeenCalled();
        expect(screen.getByText('This request could not be completed.')).toBeTruthy();
        expect(screen.queryByText(APPROVAL_ERROR_MESSAGES.regularProxyRelationshipUnavailable)).toBeNull();
        expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Close' }));
        expect(onDoneMock).toHaveBeenCalledOnce();
        expect(sendMessageMock).not.toHaveBeenCalledWith('reject_request', expect.anything());
    });

    it('shows the terminal revalidation failure as dismiss-only for Ledger', async () => {
        sendMessageMock.mockResolvedValue({
            status: 'error',
            error: APPROVAL_ERROR_MESSAGES.regularProxyRelationshipUnavailable,
        });
        render(
            <SignRequest
                request={makeSignPayloadRequest('ledger')}
                accounts={[]}
                proxyRelationships={[]}
                autoLockMinutes={20}
                isLocked={true}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToConfirm();
        fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
        await flushMicrotasks();

        expect(screen.getByText('This request could not be completed.')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Close' }));
        expect(onDoneMock).toHaveBeenCalledOnce();
        expect(sendMessageMock).not.toHaveBeenCalledWith('reject_request', expect.anything());
    });

    it('shows the terminal revalidation failure as dismiss-only for Vault QR', async () => {
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'estimate_sign_request_fee') return Promise.resolve({ estimatedFeeRao: '127000' });
            if (action === 'get_account_balances') return Promise.resolve({});
            if (action === 'get_tx_operation_status') return Promise.resolve(null);
            if (action === 'approve_request') {
                return Promise.resolve({
                    status: 'error',
                    error: APPROVAL_ERROR_MESSAGES.regularProxyRelationshipUnavailable,
                });
            }
            return undefined;
        });
        const request = makeSignPayloadRequest();
        const address = (request.data as SignPayloadRequestData).request.address;
        render(
            <SignRequest
                request={request}
                accounts={[
                    {
                        id: 'acct_qr',
                        label: 'Vault',
                        address,
                        createdAt: '2024-01-01T00:00:00.000Z',
                        cryptoType: 'sr25519',
                        signer: { kind: KIND.qr_signer, publicKeyHex: '0x00' },
                    },
                ]}
                proxyRelationships={[]}
                autoLockMinutes={20}
                isLocked={true}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToConfirm();
        fireEvent.click(screen.getByRole('button', { name: 'Sign with Vault' }));
        await flushMicrotasks();

        expect(screen.getByText('This request could not be completed.')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Close' }));
        expect(onDoneMock).toHaveBeenCalledOnce();
        expect(sendMessageMock).not.toHaveBeenCalledWith('reject_request', expect.anything());
    });

    it('skips password for locked ledger approvals (signerKind fallback)', async () => {
        render(
            <SignRequest
                request={makeSignPayloadRequest('ledger')}
                accounts={[]}
                proxyRelationships={[]}
                autoLockMinutes={20}
                isLocked={true}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToConfirm();

        expect(screen.queryByPlaceholderText('Password')).toBeNull();
        expect(screen.queryByText(/Skip verification/)).toBeNull();
        const confirmBtn = screen.getByRole('button', { name: 'Confirm' }) as HTMLButtonElement;
        expect(confirmBtn).toBeTruthy();
        expect(confirmBtn.disabled).toBe(false);
    });

    it('approves locked ledger without password', async () => {
        sendMessageMock.mockResolvedValue({ status: 'approved' });
        render(
            <SignRequest
                request={makeSignPayloadRequest('ledger')}
                accounts={[]}
                proxyRelationships={[]}
                autoLockMinutes={20}
                isLocked={true}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToConfirm();
        fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
        await flushMicrotasks();

        expect(sendMessageMock).toHaveBeenCalledWith('approve_request', {
            requestId: 'req_sign_payload_1',
        });
        expect(onDoneMock).toHaveBeenCalledTimes(1);
    });

    it('shows AlertSheet with warning tone on thrown action-required ledger error', async () => {
        sendMessageMock.mockRejectedValue(
            Object.assign(new Error('Ledger app not open'), {
                code: LEDGER_ERROR.APP_NOT_OPEN,
                errorCode: LEDGER_ERROR.APP_NOT_OPEN,
            }),
        );
        render(
            <SignRequest
                request={makeSignPayloadRequest()}
                accounts={[
                    {
                        id: 'acct_ledger',
                        label: 'Ledger',
                        address: '5Dw6x2uxb5fA8hATY6QXg6S8x7bFjXy9m8Pv6xQk2o9J3KxL',
                        createdAt: '2024-01-01T00:00:00.000Z',
                        signer: {
                            kind: KIND.ledger,
                            publicKeyHex: '0x00',
                            derivationPath: "m/44'/354'/0'/0'/0'",
                            ledgerAccountIndex: 0,
                            ledgerAddressOffset: 0,
                        },
                    },
                ]}
                proxyRelationships={[]}
                autoLockMinutes={20}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToConfirm();
        fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
        await flushMicrotasks();

        expect(onDoneMock).not.toHaveBeenCalled();
        expect(screen.getByRole('dialog', { name: 'App Not Open' })).toBeTruthy();
        expect(
            screen.getByText('Polkadot App does not seem to be open. Please open Polkadot app and try again.'),
        ).toBeTruthy();
        expect(screen.getByText('Open the Polkadot app on Ledger and retry.')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
    });

    it('shows a backend error to a software signer instead of closing the window', async () => {
        sendMessageMock.mockResolvedValue({ status: 'error', error: 'Password is required.' });
        render(
            <SignRequest
                request={makeSignPayloadRequest()}
                accounts={[]}
                proxyRelationships={[]}
                autoLockMinutes={20}
                isLocked={true}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToConfirm();

        fireEvent.input(screen.getByPlaceholderText('Password'), {
            target: { value: 'StrongPass1!' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
        await flushMicrotasks();

        expect(onDoneMock).not.toHaveBeenCalled();
        expect(screen.getByText('Password is required.')).toBeTruthy();

        // The request is already resolved, so the sheet closes the window instead of offering a
        // retry that could only come back as "already resolved".
        expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Close' }));
        expect(onDoneMock).toHaveBeenCalled();
    });

    it('keeps the retry when the backend leaves the request pending', async () => {
        sendMessageMock.mockResolvedValue({ status: 'pending', error: 'Something moved, try again.' });
        render(
            <SignRequest
                request={makeSignPayloadRequest()}
                accounts={[]}
                proxyRelationships={[]}
                autoLockMinutes={20}
                isLocked={true}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToConfirm();
        fireEvent.input(screen.getByPlaceholderText('Password'), { target: { value: 'StrongPass1!' } });
        fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
        await flushMicrotasks();

        expect(screen.getByText('Something moved, try again.')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
        expect(onDoneMock).not.toHaveBeenCalled();
    });

    it('shows password field even when wallet is unlocked (no remembered timer)', async () => {
        render(
            <SignRequest
                request={makeSignPayloadRequest()}
                accounts={[]}
                proxyRelationships={[]}
                autoLockMinutes={15}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToConfirm();

        expect(screen.getByPlaceholderText('Password')).toBeTruthy();
        expect(screen.getByText('Skip verification for the next 15 min')).toBeTruthy();
        const approveButton = screen.getByRole('button', { name: 'Approve' }) as HTMLButtonElement;
        expect(approveButton.disabled).toBe(true);
    });

    it('hides password and shows countdown when passwordRememberedAt is active', async () => {
        render(
            <SignRequest
                request={makeSignPayloadRequest()}
                accounts={[]}
                proxyRelationships={[]}
                autoLockMinutes={15}
                isLocked={false}
                passwordRememberedAt={Date.now()}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToConfirm();

        expect(screen.queryByPlaceholderText('Password')).toBeNull();
        expect(screen.queryByText(/Skip verification/)).toBeNull();
        expect(screen.getByText(/Password remembered/)).toBeTruthy();
        expect(screen.getByText(/min/)).toBeTruthy();
        const approveButton = screen.getByRole('button', { name: 'Approve' }) as HTMLButtonElement;
        expect(approveButton.disabled).toBe(false);
    });

    it('approves without password when remembered timer is active', async () => {
        sendMessageMock
            .mockResolvedValueOnce({ estimatedFeeRao: '0' })
            .mockResolvedValueOnce({ isLocked: false })
            .mockResolvedValueOnce({ status: 'approved' });
        render(
            <SignRequest
                request={makeSignPayloadRequest()}
                accounts={[]}
                proxyRelationships={[]}
                autoLockMinutes={15}
                isLocked={false}
                passwordRememberedAt={Date.now()}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToConfirm();
        fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
        await flushMicrotasks();

        expect(sendMessageMock).toHaveBeenCalledWith('get_state');
        expect(sendMessageMock).toHaveBeenCalledWith('approve_request', {
            requestId: 'req_sign_payload_1',
        });
        expect(onDoneMock).toHaveBeenCalledTimes(1);
    });

    it('shows password field when wallet locks during approval with active timer', async () => {
        sendMessageMock.mockResolvedValueOnce({ estimatedFeeRao: '0' }).mockResolvedValueOnce({ isLocked: true });
        render(
            <SignRequest
                request={makeSignPayloadRequest()}
                accounts={[]}
                proxyRelationships={[]}
                autoLockMinutes={15}
                isLocked={false}
                passwordRememberedAt={Date.now()}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToConfirm();
        fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
        await flushMicrotasks();

        expect(onDoneMock).not.toHaveBeenCalled();
        expect(screen.getByText(/Session expired/)).toBeTruthy();
        expect(screen.getByPlaceholderText('Password')).toBeTruthy();
    });

    it('shows DeviceErrorSheet on invalid password instead of closing the window', async () => {
        sendMessageMock.mockRejectedValue(new Error('Invalid password.'));
        render(
            <SignRequest
                request={makeSignPayloadRequest()}
                accounts={[]}
                proxyRelationships={[]}
                autoLockMinutes={15}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToConfirm();

        fireEvent.input(screen.getByPlaceholderText('Password'), {
            target: { value: 'WrongPass1!' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
        await flushMicrotasks();

        expect(onDoneMock).not.toHaveBeenCalled();
        expect(screen.getByText('Invalid password.')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
        expect(screen.getAllByRole('button', { name: 'Reject' }).length).toBeGreaterThan(0);
    });
});

const ADDR_CTRL = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const ADDR_PURE = '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd';

describe('SignRequest proxy / Pure Proxy', () => {
    beforeEach(() => {
        sendMessageMock.mockReset();
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'estimate_sign_request_fee') return Promise.resolve({ estimatedFeeRao: '127000' });
            if (action === 'get_account_balances') return Promise.resolve({});
            return undefined;
        });
        onDoneMock.mockReset();
    });

    afterEach(() => {
        cleanup();
    });

    it('waits for the backend proxyPlan instead of offering a direct sign', () => {
        const req = makeSignPayloadRequest();
        delete req.proxyPlan;
        render(
            <SignRequest
                request={req}
                accounts={[
                    {
                        id: 's1',
                        label: 'Signer',
                        address: (req.data as SignPayloadRequestData).request.address,
                        createdAt: '2024-01-01T00:00:00.000Z',
                        signer: { kind: KIND.software },
                    },
                ]}
                proxyRelationships={[]}
                autoLockMinutes={15}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
        expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(true);
        expect(document.querySelector('[aria-busy="true"]')).toBeTruthy();
    });

    it('shows Pure Proxy execution block when controller relationship exists', async () => {
        const req = makeSignPayloadRequest();
        (req.data as { request: { address: string } }).request.address = ADDR_PURE;
        const accounts = [
            {
                id: 'c1',
                label: 'Controller',
                address: ADDR_CTRL,
                createdAt: '2024-01-01T00:00:00.000Z',
                signer: { kind: KIND.software },
            },
        ];
        const proxyRelationships = [
            {
                id: 'p1',
                kind: KIND.pure_proxy,
                delegateAddress: ADDR_CTRL,
                realAddress: ADDR_PURE,
                proxyType: 'Any',
                delay: 0,
                createdAt: '2024-01-01T00:00:00.000Z',
                realPaysFee: false,
            },
        ];
        attachBackendProxyPlan(req, accounts, proxyRelationships);
        render(
            <SignRequest
                request={req}
                accounts={accounts}
                proxyRelationships={proxyRelationships}
                autoLockMinutes={15}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToSignAs();
        expect(screen.getByText('Executes as Pure Proxy')).toBeTruthy();
        expect(screen.getAllByText('Controller').length).toBeGreaterThan(0);
        expect(screen.getByText(formatProxyBadge('Any', 0))).toBeTruthy();
    });

    it('blocks the wizard when the only pure proxy controller has no key', async () => {
        const req = makeSignPayloadRequest();
        (req.data as { request: { address: string } }).request.address = ADDR_PURE;
        const accounts = [
            {
                id: 'p1',
                label: 'Pure',
                address: ADDR_PURE,
                createdAt: '2024-01-01T00:00:00.000Z',
                signer: { kind: KIND.pure_proxy },
            },
            {
                id: 'c1',
                label: 'Watcher',
                address: ADDR_CTRL,
                createdAt: '2024-01-01T00:00:00.000Z',
                signer: { kind: KIND.watch_only },
            },
        ];
        const proxyRelationships = [
            {
                id: 'p1',
                kind: KIND.pure_proxy,
                delegateAddress: ADDR_CTRL,
                realAddress: ADDR_PURE,
                proxyType: 'Any',
                delay: 0,
                createdAt: '2024-01-01T00:00:00.000Z',
                realPaysFee: false,
            },
        ];
        attachBackendProxyPlan(req, accounts, proxyRelationships);
        expect(req.proxyPlan?.kind).toBe('pure_incomplete');

        render(
            <SignRequest
                request={req}
                accounts={accounts}
                proxyRelationships={proxyRelationships}
                autoLockMinutes={15}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
        expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(true);
        expect(screen.getByText(truncateMiddle(ADDR_CTRL, 12, 8))).toBeTruthy();
    });

    it('exposes only the active wizard step to the accessibility tree after advancing', async () => {
        const req = makeSignPayloadRequest();
        (req.data as { request: { address: string } }).request.address = ADDR_PURE;
        const accounts = [
            {
                id: 'c1',
                label: 'Controller',
                address: ADDR_CTRL,
                createdAt: '2024-01-01T00:00:00.000Z',
                signer: { kind: KIND.software },
            },
        ];
        const proxyRelationships = [
            {
                id: 'p1',
                kind: KIND.pure_proxy,
                delegateAddress: ADDR_CTRL,
                realAddress: ADDR_PURE,
                proxyType: 'Any',
                delay: 0,
                createdAt: '2024-01-01T00:00:00.000Z',
                realPaysFee: false,
            },
        ];
        attachBackendProxyPlan(req, accounts, proxyRelationships);
        render(
            <SignRequest
                request={req}
                accounts={accounts}
                proxyRelationships={proxyRelationships}
                autoLockMinutes={15}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        expect(screen.getByRole('heading', { name: 'Review transaction' })).toBeTruthy();

        fireEvent.click(screen.getByRole('button', { name: 'Next' }));
        await flushMicrotasks();

        expect(screen.getByText('Choose how to sign')).toBeTruthy();
        expect(screen.queryByRole('heading', { name: 'Review transaction' })).toBeNull();
        expect(screen.getAllByRole('button', { name: 'Reject' })).toHaveLength(1);
        expect(screen.getAllByRole('button', { name: 'Next' })).toHaveLength(1);
    });

    it('disables Next when Pure Proxy has no controller in wallet', () => {
        const req = makeSignPayloadRequest();
        (req.data as { request: { address: string } }).request.address = ADDR_PURE;
        const accounts = [
            {
                id: 'pure1',
                label: 'Pure',
                address: ADDR_PURE,
                createdAt: '2024-01-01T00:00:00.000Z',
                signer: { kind: KIND.pure_proxy },
            },
        ];
        attachBackendProxyPlan(req, accounts, []);
        render(
            <SignRequest
                request={req}
                accounts={accounts}
                proxyRelationships={[]}
                autoLockMinutes={15}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        expect(screen.getByText(/none are in your wallet/)).toBeTruthy();
        expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(true);
    });

    it('pure multi eligible: BottomSheet picker, proxy type selection', async () => {
        const req = makeSignPayloadRequest();
        (req.data as { request: { address: string } }).request.address = ADDR_PURE;
        const accounts = [
            {
                id: 'c1',
                label: 'Controller',
                address: ADDR_CTRL,
                createdAt: '2024-01-01T00:00:00.000Z',
                signer: { kind: KIND.software },
            },
        ];
        const proxyRelationships = [
            {
                id: 'pp-any',
                kind: KIND.pure_proxy,
                delegateAddress: ADDR_CTRL,
                realAddress: ADDR_PURE,
                proxyType: 'Any',
                delay: 0,
                createdAt: '2024-01-01T00:00:00.000Z',
                realPaysFee: false,
            },
            {
                id: 'pp-staking',
                kind: KIND.pure_proxy,
                delegateAddress: ADDR_CTRL,
                realAddress: ADDR_PURE,
                proxyType: 'Staking',
                delay: 0,
                createdAt: '2024-01-01T00:00:00.000Z',
                realPaysFee: false,
            },
        ];
        attachBackendProxyPlan(req, accounts, proxyRelationships);
        render(
            <SignRequest
                request={req}
                accounts={accounts}
                proxyRelationships={proxyRelationships}
                autoLockMinutes={15}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToSignAs();
        expect(screen.getByText('Executes as Pure Proxy')).toBeTruthy();

        fireEvent.click(screen.getByRole('button', { name: 'Open list to choose proxy type' }));

        const dialog = screen.getByRole('dialog', { name: 'Select proxy type' });
        expect(dialog).toBeTruthy();

        const sheetRows = dialog.querySelectorAll('[data-list-row="true"]');
        expect(sheetRows.length).toBe(2);

        fireEvent.click(sheetRows[1].querySelector('.list-row__action')!);

        expect(screen.queryByRole('dialog', { name: 'Select proxy type' })).toBeNull();
        expect(screen.getByText(formatProxyBadge('Staking', 0))).toBeTruthy();
    });
});

const ADDR_MS = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYUM3aUFhA';
const ADDR_SIG1 = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const ADDR_SIG2 = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const ADDR_DELEGATE_EXT = '5HpG9w8EBLe5XCrbczpwq5TSXvedjrBGCwqxK1iQ7qUsSWFc';
const ADDR_PURE_MS = '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd';

const msAccounts = [
    {
        id: 'ms1',
        label: 'Multisig',
        address: ADDR_MS,
        createdAt: '',
        signer: { kind: KIND.multisig, signatories: [ADDR_SIG1, ADDR_SIG2], threshold: 2 },
    },
    { id: 's1', label: 'Signatory 1', address: ADDR_SIG1, createdAt: '', signer: { kind: KIND.software } },
    { id: 's2', label: 'Signatory 2', address: ADDR_SIG2, createdAt: '', signer: { kind: KIND.software } },
];

function makeMultisigRequest(
    accounts: VaultAccountPublicInfo[] = msAccounts as VaultAccountPublicInfo[],
    proxyRelationships: ProxyRelationship[] = [],
): ApprovalRequestRecord {
    const now = Date.now();
    const req: ApprovalRequestRecord = {
        id: 'req_ms_1',
        kind: APPROVAL_KIND.sign_payload,
        origin: 'https://dapp.example',
        status: 'pending',
        approvalWindowId: 1,
        createdAt: now,
        updatedAt: now,
        expiresAt: now + 60_000,
        callDecodeStatus: 'ok',
        data: {
            request: {
                id: 1,
                address: ADDR_MS,
                blockHash: '0x1234',
                blockNumber: 1,
                era: '0x00',
                genesisHash: '0xabcd',
                method: '0x0600',
                nonce: 1,
                specVersion: 1,
                tip: 0,
                transactionVersion: 1,
                version: 4,
            },
            signerKind: 'multisig' as const,
        },
    };
    return attachBackendProxyPlan(req, accounts, proxyRelationships);
}

describe('SignRequest — multisig', () => {
    beforeEach(() => {
        sendMessageMock.mockReset();
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'estimate_sign_request_fee') return Promise.resolve({ estimatedFeeRao: '127000' });
            if (action === 'get_account_balances') return Promise.resolve({});
            return undefined;
        });
        onDoneMock.mockReset();
    });

    afterEach(() => {
        cleanup();
    });

    it('shows multisig operation card with threshold info', async () => {
        render(
            <SignRequest
                request={makeMultisigRequest(msAccounts as VaultAccountPublicInfo[])}
                accounts={msAccounts as any}
                proxyRelationships={[]}
                autoLockMinutes={10}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToSignAs();

        expect(screen.getByText('Multisig operation')).toBeTruthy();
        expect(screen.getByText('2 of 2 approvals required')).toBeTruthy();
    });

    it('shows multisig_incomplete warning when no signatory in wallet', () => {
        const accounts = [
            {
                id: 'ms1',
                label: 'Multisig',
                address: ADDR_MS,
                createdAt: '',
                signer: { kind: KIND.multisig, signatories: [ADDR_SIG1, ADDR_SIG2], threshold: 2 },
            },
        ];

        render(
            <SignRequest
                request={makeMultisigRequest(accounts as VaultAccountPublicInfo[])}
                accounts={accounts as any}
                proxyRelationships={[]}
                autoLockMinutes={10}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        expect(screen.getByText("None of this multisig's 2 signatories is in this wallet.")).toBeTruthy();
        expect(screen.getByText('Add at least one signatory of this multisig to the wallet.')).toBeTruthy();
        for (const address of [ADDR_SIG1, ADDR_SIG2]) {
            expect(screen.getByText(truncateMiddle(address, 12, 8))).toBeTruthy();
        }
        expect(screen.getAllByRole('button', { name: 'Copy signatory address' })).toHaveLength(2);
        const nextButton = screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement;
        expect(nextButton.disabled).toBe(true);
    });

    it('sends signatoryAddress on approve for multisig', async () => {
        sendMessageMock.mockResolvedValue({ status: 'approved' });

        render(
            <SignRequest
                request={makeMultisigRequest(msAccounts as VaultAccountPublicInfo[])}
                accounts={msAccounts as any}
                proxyRelationships={[]}
                autoLockMinutes={10}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToConfirm();

        fireEvent.input(screen.getByPlaceholderText('Password'), {
            target: { value: 'StrongPass1!' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
        await flushMicrotasks();

        expect(sendMessageMock).toHaveBeenCalledWith(
            'approve_request',
            expect.objectContaining({
                signatoryAddress: ADDR_SIG1,
            }),
        );
    });

    it('leaves out the nonce of the site when another account signs, and says when no cost can be read', async () => {
        sendMessageMock.mockImplementation((action: string) =>
            action === 'estimate_sign_request_fee' ? Promise.reject(new Error('node away')) : new Promise(() => {}),
        );
        render(
            <SignRequest
                request={makeMultisigRequest(msAccounts as VaultAccountPublicInfo[], [])}
                accounts={msAccounts as any}
                proxyRelationships={[]}
                autoLockMinutes={10}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );
        await navigateToConfirm();
        await flushMicrotasks();
        expect(screen.getAllByText('Unable to estimate fee').length).toBeGreaterThan(0);

        fireEvent.click(screen.getByRole('button', { name: /details/i }));
        await flushMicrotasks();
        expect(screen.getByText('Lifetime')).toBeTruthy();
        expect(screen.queryByText('Nonce')).toBeNull();
    });

    it('sends multisigFor in fee estimation', async () => {
        render(
            <SignRequest
                request={makeMultisigRequest(msAccounts as VaultAccountPublicInfo[])}
                accounts={msAccounts as any}
                proxyRelationships={[]}
                autoLockMinutes={10}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await flushMicrotasks();

        expect(sendMessageMock).toHaveBeenCalledWith(
            'estimate_sign_request_fee',
            expect.objectContaining({
                multisigFor: expect.objectContaining({
                    multisigAddress: ADDR_MS,
                    threshold: 2,
                }),
            }),
        );
    });

    it('renders proxy checkbox when multisig controls a Pure Proxy', async () => {
        const pureRels = [
            {
                id: 'pp1',
                kind: KIND.pure_proxy,
                delegateAddress: ADDR_MS,
                realAddress: ADDR_PURE_MS,
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
        ];
        render(
            <SignRequest
                request={makeMultisigRequest(msAccounts as VaultAccountPublicInfo[], pureRels as ProxyRelationship[])}
                accounts={msAccounts as any}
                proxyRelationships={pureRels as any}
                autoLockMinutes={10}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToSignAs();
        expect(screen.getByText('Act for proxied account')).toBeTruthy();
    });

    it('renders delegate checkbox when multisig has own delegates', async () => {
        const delegateRels = [
            {
                id: 'od1',
                kind: KIND.proxy,
                delegateAddress: ADDR_SIG1,
                realAddress: ADDR_MS,
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
        ];
        render(
            <SignRequest
                request={makeMultisigRequest(
                    msAccounts as VaultAccountPublicInfo[],
                    delegateRels as ProxyRelationship[],
                )}
                accounts={msAccounts as any}
                proxyRelationships={delegateRels as any}
                autoLockMinutes={10}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToSignAs();
        expect(screen.getByText('Or sign via delegate')).toBeTruthy();
    });

    it('sends delegate payload (proxyFor + delegateAddress, no signatoryAddress) on approve', async () => {
        sendMessageMock.mockResolvedValue({ status: 'approved' });
        const delegateRels = [
            {
                id: 'od1',
                kind: KIND.proxy,
                delegateAddress: ADDR_SIG1,
                realAddress: ADDR_MS,
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
        ];
        render(
            <SignRequest
                request={makeMultisigRequest(
                    msAccounts as VaultAccountPublicInfo[],
                    delegateRels as ProxyRelationship[],
                )}
                accounts={msAccounts as any}
                proxyRelationships={delegateRels as any}
                autoLockMinutes={10}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToSignAs();
        fireEvent.click(screen.getByText('Or sign via delegate'));
        await flushMicrotasks();

        await navigateToConfirm();

        fireEvent.input(screen.getByPlaceholderText('Password'), {
            target: { value: 'StrongPass1!' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
        await flushMicrotasks();

        const approveCall = sendMessageMock.mock.calls.find((c: unknown[]) => c[0] === 'approve_request');
        expect(approveCall).toBeTruthy();
        const payload = approveCall![1] as Record<string, unknown>;
        expect(payload.proxyFor).toEqual({ realAddress: ADDR_MS, proxyType: 'Any', delay: 0 });
        expect(payload.delegateAddress).toBe(ADDR_SIG1);
        expect(payload.signatoryAddress).toBeUndefined();
        // The delegate executes at once: no other signatory is waited for.
        expect(onDoneMock).toHaveBeenCalledTimes(1);
    });

    it('dims signatory picker and adds a11y attrs when delegate is enabled', async () => {
        const delegateRels = [
            {
                id: 'od1',
                kind: KIND.proxy,
                delegateAddress: ADDR_SIG1,
                realAddress: ADDR_MS,
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
        ];
        render(
            <SignRequest
                request={makeMultisigRequest(
                    msAccounts as VaultAccountPublicInfo[],
                    delegateRels as ProxyRelationship[],
                )}
                accounts={msAccounts as any}
                proxyRelationships={delegateRels as any}
                autoLockMinutes={10}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToSignAs();
        fireEvent.click(screen.getByText('Or sign via delegate'));
        await flushMicrotasks();

        const signatoryBtn = document.querySelector(`[aria-controls="${'sign-request-signatory-sheet'}"]`);
        expect(signatoryBtn).toBeTruthy();
        expect(signatoryBtn!.getAttribute('aria-disabled')).toBe('true');
        expect(signatoryBtn!.getAttribute('tabindex')).toBe('-1');
    });

    it('mutual exclusion: enabling delegate unchecks proxy checkbox', async () => {
        const proxyRels = [
            {
                id: 'pr1',
                kind: KIND.proxy,
                delegateAddress: ADDR_MS,
                realAddress: ADDR_DELEGATE_EXT,
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
        ];
        const delegateRels = [
            {
                id: 'od1',
                kind: KIND.proxy,
                delegateAddress: ADDR_SIG1,
                realAddress: ADDR_MS,
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
        ];
        render(
            <SignRequest
                request={makeMultisigRequest(msAccounts as VaultAccountPublicInfo[], [
                    ...(proxyRels as ProxyRelationship[]),
                    ...(delegateRels as ProxyRelationship[]),
                ])}
                accounts={msAccounts as any}
                proxyRelationships={[...proxyRels, ...delegateRels] as any}
                autoLockMinutes={10}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToSignAs();

        fireEvent.click(screen.getByText('Act for proxied account'));
        await flushMicrotasks();

        const proxyCheckbox = screen
            .getByText('Act for proxied account')
            .closest('label')
            ?.querySelector('input[type="checkbox"]') as HTMLInputElement;
        expect(proxyCheckbox).toBeTruthy();
        expect(proxyCheckbox.checked).toBe(true);

        fireEvent.click(screen.getByText('Or sign via delegate'));
        await flushMicrotasks();

        expect(proxyCheckbox.checked).toBe(false);
    });

    it('renders FeeBreakdown with deposit labels when deposits are present', async () => {
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'estimate_sign_request_fee') {
                return Promise.resolve({
                    estimatedFeeRao: '127000',
                    multisigDepositRao: '500000',
                    announcementDepositRao: '300000',
                });
            }
            if (action === 'get_account_balances') return Promise.resolve({});
            return undefined;
        });

        render(
            <SignRequest
                request={makeMultisigRequest(msAccounts as VaultAccountPublicInfo[])}
                accounts={msAccounts as any}
                proxyRelationships={[]}
                autoLockMinutes={10}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await flushMicrotasks();
        await navigateToConfirm();

        expect(screen.getByText('Deposit (multisig)')).toBeTruthy();
        expect(screen.getByText('Deposit (announcement)')).toBeTruthy();
    });

    it('renders proxy picker with BottomSheet when multisig has 2+ proxy relationships', async () => {
        const proxyRels = [
            {
                id: 'pr1',
                kind: KIND.proxy,
                delegateAddress: ADDR_MS,
                realAddress: ADDR_DELEGATE_EXT,
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
            {
                id: 'pr2',
                kind: KIND.proxy,
                delegateAddress: ADDR_MS,
                realAddress: ADDR_PURE_MS,
                proxyType: 'Staking',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
        ];
        render(
            <SignRequest
                request={makeMultisigRequest(msAccounts as VaultAccountPublicInfo[], proxyRels as ProxyRelationship[])}
                accounts={msAccounts as any}
                proxyRelationships={proxyRels as any}
                autoLockMinutes={10}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToSignAs();

        fireEvent.click(screen.getByText('Act for proxied account'));
        await flushMicrotasks();

        const pickerBtn = screen.getByLabelText('Open list to choose proxy target');
        expect(pickerBtn).toBeTruthy();
    });

    it('does not show incapable hint on proxy target sheet when Pure Proxies are available', async () => {
        const proxyRels = [
            {
                id: 'pp1',
                kind: KIND.pure_proxy,
                delegateAddress: ADDR_MS,
                realAddress: ADDR_PURE_MS,
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
            {
                id: 'pr1',
                kind: KIND.proxy,
                delegateAddress: ADDR_MS,
                realAddress: ADDR_DELEGATE_EXT,
                proxyType: 'Registration',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
            {
                id: 'pr2',
                kind: KIND.proxy,
                delegateAddress: ADDR_MS,
                realAddress: ADDR_PURE_MS,
                proxyType: 'Registration',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
        ];
        const req = makeMultisigRequest(msAccounts as VaultAccountPublicInfo[], proxyRels as ProxyRelationship[]);
        const signData = req.data as SignPayloadRequestData;
        const onlyAny = (proxyType: string) => proxyType === 'Any';
        req.proxyPlan = buildProxySigningPlan(
            signData.request.address,
            msAccounts as VaultAccountPublicInfo[],
            signData.request.method ?? '',
            proxyRels as ProxyRelationship[],
            false,
            onlyAny,
        );

        render(
            <SignRequest
                request={req}
                accounts={msAccounts as any}
                proxyRelationships={proxyRels as any}
                autoLockMinutes={10}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToSignAs();
        fireEvent.click(screen.getByText('Act for proxied account'));
        await flushMicrotasks();

        fireEvent.click(screen.getByLabelText('Open list to choose proxy target'));
        const dialog = screen.getByRole('dialog', {
            name: 'Select proxy target',
        });
        expect(dialog.textContent).not.toContain(
            'No delegate can execute this operation. Unavailable options are listed below.',
        );
    });
});

const ADDR_DELEGATE_ACCOUNT = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const ADDR_REAL_EXTERNAL = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const ADDR_REAL_EXTERNAL_2 = '5HpG9w8EBLe5XCrbczpwq5TSXvedjrBGCwqxK1iQ7qUsSWFc';

const delegateAccounts = [
    { id: 'd1', label: 'Roman Proxy', address: ADDR_DELEGATE_ACCOUNT, createdAt: '', signer: { kind: KIND.software } },
];

function makeDelegateRequest(proxyRelationships: ProxyRelationship[] = []): ApprovalRequestRecord {
    const now = Date.now();
    const req: ApprovalRequestRecord = {
        id: 'req_delegate_1',
        kind: APPROVAL_KIND.sign_payload,
        origin: 'https://dapp.example',
        status: 'pending',
        approvalWindowId: 1,
        createdAt: now,
        updatedAt: now,
        expiresAt: now + 60_000,
        callDecodeStatus: 'ok',
        data: {
            request: {
                id: 1,
                address: ADDR_DELEGATE_ACCOUNT,
                blockHash: '0x1234',
                blockNumber: 1,
                era: '0x00',
                genesisHash: '0xabcd',
                method: '0x0600',
                nonce: 1,
                specVersion: 1,
                tip: 0,
                transactionVersion: 1,
                version: 4,
            },
        },
    };
    return attachBackendProxyPlan(req, delegateAccounts as VaultAccountPublicInfo[], proxyRelationships);
}

describe('SignRequest -- delegate_for_reals', () => {
    beforeEach(() => {
        sendMessageMock.mockReset();
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'estimate_sign_request_fee') return Promise.resolve({ estimatedFeeRao: '127000' });
            if (action === 'get_account_balances') return Promise.resolve({});
            return undefined;
        });
        onDoneMock.mockReset();
    });

    afterEach(() => {
        cleanup();
    });

    it('renders "Act on behalf of" checkbox with tooltip', async () => {
        const proxyRels = [
            {
                id: 'dfr1',
                kind: KIND.proxy,
                delegateAddress: ADDR_DELEGATE_ACCOUNT,
                realAddress: ADDR_REAL_EXTERNAL,
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
        ];
        render(
            <SignRequest
                request={makeDelegateRequest(proxyRels as ProxyRelationship[])}
                accounts={delegateAccounts as any}
                proxyRelationships={proxyRels as any}
                autoLockMinutes={10}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToSignAs();
        expect(screen.getByText('Act on behalf of')).toBeTruthy();
    });

    it('sends proxyFor in approve payload when enabled', async () => {
        sendMessageMock.mockResolvedValue({ status: 'approved' });
        const proxyRels = [
            {
                id: 'dfr1',
                kind: KIND.proxy,
                delegateAddress: ADDR_DELEGATE_ACCOUNT,
                realAddress: ADDR_REAL_EXTERNAL,
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
        ];
        render(
            <SignRequest
                request={makeDelegateRequest(proxyRels as ProxyRelationship[])}
                accounts={delegateAccounts as any}
                proxyRelationships={proxyRels as any}
                autoLockMinutes={10}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToSignAs();
        fireEvent.click(screen.getByText('Act on behalf of'));
        await flushMicrotasks();

        await navigateToConfirm();

        fireEvent.input(screen.getByPlaceholderText('Password'), {
            target: { value: 'StrongPass1!' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
        await flushMicrotasks();

        const approveCall = sendMessageMock.mock.calls.find((c: unknown[]) => c[0] === 'approve_request');
        expect(approveCall).toBeTruthy();
        const payload = approveCall![1] as Record<string, unknown>;
        expect(payload.proxyFor).toEqual({ realAddress: ADDR_REAL_EXTERNAL, proxyType: 'Any', delay: 0 });
        expect(payload.delegateAddress).toBeUndefined();
    });

    it('renders picker when multiple proxied accounts', async () => {
        const proxyRels = [
            {
                id: 'dfr1',
                kind: KIND.proxy,
                delegateAddress: ADDR_DELEGATE_ACCOUNT,
                realAddress: ADDR_REAL_EXTERNAL,
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
            {
                id: 'dfr2',
                kind: KIND.proxy,
                delegateAddress: ADDR_DELEGATE_ACCOUNT,
                realAddress: ADDR_REAL_EXTERNAL_2,
                proxyType: 'Staking',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
        ];
        render(
            <SignRequest
                request={makeDelegateRequest(proxyRels as ProxyRelationship[])}
                accounts={delegateAccounts as any}
                proxyRelationships={proxyRels as any}
                autoLockMinutes={10}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToSignAs();
        fireEvent.click(screen.getByText('Act on behalf of'));
        await flushMicrotasks();

        const pickerBtn = screen.getByLabelText('Open list to choose proxied account');
        expect(pickerBtn).toBeTruthy();
    });
});

describe('SignRequest -- a plan read again on the last step', () => {
    const relation = (id: string, realAddress: string) =>
        ({
            id,
            kind: KIND.proxy,
            delegateAddress: ADDR_DELEGATE_ACCOUNT,
            realAddress,
            proxyType: 'Any',
            delay: 0,
            createdAt: '',
            realPaysFee: false,
        }) as ProxyRelationship;
    const [FIRST, SECOND] = [relation('dfr1', ADDR_REAL_EXTERNAL), relation('dfr2', ADDR_REAL_EXTERNAL_2)];
    const approve = () => screen.queryByRole('button', { name: 'Approve' });
    const next = () => screen.queryByRole('button', { name: 'Next' });
    const ask = (relations: ProxyRelationship[], isAble: boolean) => {
        const request = makeDelegateRequest(relations);
        for (const offer of getActOnBehalfGroup(request.proxyPlan!).proxiedAccounts) offer.canExecute = isAble;
        return request;
    };
    const window = (relations: ProxyRelationship[], isAble = true) => (
        <SignRequest
            request={ask(relations, isAble)}
            accounts={delegateAccounts as any}
            proxyRelationships={relations}
            autoLockMinutes={10}
            isLocked={false}
            networkName="Latent"
            blockTimeSeconds={12}
            genesisHash="0xabc"
            rpcEndpoint="ws://127.0.0.1:9944"
            onDone={onDoneMock}
        />
    );
    /** On the last step, for the second account. */
    const openLastStep = async () => {
        sendMessageMock.mockReset().mockResolvedValue({ status: 'approved' });
        const { rerender } = render(window([FIRST, SECOND]));
        await navigateToSignAs();
        fireEvent.click(screen.getByText('Act on behalf of'));
        await flushMicrotasks();
        fireEvent.click(screen.getByLabelText('Open list to choose proxied account'));
        await flushMicrotasks();
        fireEvent.click(screen.getByText(truncateMiddle(ADDR_REAL_EXTERNAL_2, 8, 6)));
        await flushMicrotasks();
        fireEvent.click(next()!);
        await flushMicrotasks();
        expect(approve()).toBeTruthy();
        return async (relations: ProxyRelationship[], isAble?: boolean) => {
            rerender(window(relations, isAble));
            for (let i = 0; i < 4; i += 1) await flushMicrotasks();
        };
    };
    const password = () => screen.getByPlaceholderText<HTMLInputElement>('Password');
    const sent = () => sendMessageMock.mock.calls.filter(([action]) => action === 'approve_request');
    /** For whom the last step, which says what it signs, approves it. */
    const approved = async () => {
        expect(password().closest('.wizard-step')!.textContent).toMatch(/Unknown call.*Roman Proxy/);
        fireEvent.input(password(), { target: { value: 'StrongPass1!' } });
        fireEvent.click(approve()!);
        await flushMicrotasks();
        expect(sent()).toHaveLength(1);
        return sent()[0][1].proxyFor?.realAddress;
    };

    afterEach(cleanup);

    it('stays on it while the account picked is offered', async () => {
        const read = await openLastStep();
        await read([relation('dfr0', ADDR_DELEGATE_ACCOUNT), FIRST, SECOND]);
        expect(await approved()).toBe(ADDR_REAL_EXTERNAL_2);
    });

    it('asks for the password or the key on that step alone, and keeps what was typed', async () => {
        await openLastStep();
        fireEvent.input(screen.getByPlaceholderText('Password'), { target: { value: 'StrongPass1!' } });
        fireEvent.click(screen.getByText('← Back'));
        await flushMicrotasks();
        expect(screen.queryByTestId('password-input')).toBeNull();
        fireEvent.click(next()!);
        await flushMicrotasks();
        expect(screen.getByPlaceholderText<HTMLInputElement>('Password').value).toBe('StrongPass1!');
    });

    it('leads back to the pick when that account is no longer offered', async () => {
        const read = await openLastStep();
        await read([FIRST]);
        expect([approve(), screen.queryByText('Act on behalf of') !== null]).toEqual([null, true]);
        fireEvent.click(next()!);
        await flushMicrotasks();
        expect(await approved()).toBe(ADDR_REAL_EXTERNAL);
    });

    it('leads back to the first step when there is nothing left to pick', async () => {
        const read = await openLastStep();
        await read([]);
        expect(approve()).toBeNull();
        fireEvent.click(next()!);
        await flushMicrotasks();
        expect(await approved()).toBeUndefined();
    });

    it('approves nothing from a last step that was gone back from', async () => {
        const read = await openLastStep();
        fireEvent.click(screen.getByText('← Back'));
        await flushMicrotasks();
        fireEvent.click(screen.getByText('Act on behalf of'));
        await flushMicrotasks();
        fireEvent.click(next()!);
        await flushMicrotasks();
        fireEvent.input(password(), { target: { value: 'StrongPass1!' } });
        fireEvent.click(screen.getByText('← Back'));
        await flushMicrotasks();
        fireEvent.click(screen.getByText('Act on behalf of'));
        await flushMicrotasks();
        await read([]);
        expect([approve(), next() !== null]).toEqual([null, true]);
    });

    it('does not sign for the account itself when nobody is left to act for', async () => {
        const read = await openLastStep();
        await read([FIRST], false);
        expect(approve()).toBeNull();
        fireEvent.click(next()!);
        await flushMicrotasks();
        fireEvent.input(password(), { target: { value: 'StrongPass1!' } });
        fireEvent.keyDown(password(), { key: 'Enter' });
        await flushMicrotasks();
        expect(sent()).toEqual([]);
        expect(approve()!.hasAttribute('disabled')).toBe(true);
    });
});

const ADDR_REAL_SIGNER = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const ADDR_DELEGATE_ALPHA = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const ADDR_DELEGATE_ZULU = '5HpG9w8EBLe5XCrbczpwq5TSXvedjrBGCwqxK1iQ7qUsSWFc';

const realWithDelegatesAccounts = [
    { id: 'real1', label: 'Roman', address: ADDR_REAL_SIGNER, createdAt: '', signer: { kind: KIND.software } },
    {
        id: 'del-alpha',
        label: 'Alpha Delegate',
        address: ADDR_DELEGATE_ALPHA,
        createdAt: '',
        signer: { kind: KIND.software },
    },
    {
        id: 'del-zulu',
        label: 'Zulu Delegate',
        address: ADDR_DELEGATE_ZULU,
        createdAt: '',
        signer: { kind: KIND.software },
    },
];

function makeRealWithDelegatesRequest(
    proxyRelationships: ProxyRelationship[],
    proxyCapabilityCheck?: (proxyType: string) => boolean,
): ApprovalRequestRecord {
    const now = Date.now();
    const req: ApprovalRequestRecord = {
        id: 'req_real_delegates_1',
        kind: APPROVAL_KIND.sign_payload,
        origin: 'https://dapp.example',
        status: 'pending',
        approvalWindowId: 1,
        createdAt: now,
        updatedAt: now,
        expiresAt: now + 60_000,
        callDecodeStatus: 'ok',
        data: {
            request: {
                id: 1,
                address: ADDR_REAL_SIGNER,
                blockHash: '0x1234',
                blockNumber: 1,
                era: '0x00',
                genesisHash: '0xabcd',
                method: '0x0600',
                nonce: 1,
                specVersion: 1,
                tip: 0,
                transactionVersion: 1,
                version: 4,
            },
        },
    };
    req.proxyPlan = buildProxySigningPlan(
        ADDR_REAL_SIGNER,
        realWithDelegatesAccounts as VaultAccountPublicInfo[],
        '0x0600',
        proxyRelationships,
        false,
        proxyCapabilityCheck,
    );
    return req;
}

describe('SignRequest -- real_with_delegates picker', () => {
    beforeEach(() => {
        sendMessageMock.mockReset();
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'estimate_sign_request_fee') return Promise.resolve({ estimatedFeeRao: '127000' });
            if (action === 'get_account_balances') return Promise.resolve({});
            return undefined;
        });
        onDoneMock.mockReset();
    });

    afterEach(() => {
        cleanup();
    });

    it('shows both proxy toggles when signing account is both real and delegate', async () => {
        const proxyRels = [
            {
                id: 'rd1',
                kind: KIND.proxy,
                delegateAddress: ADDR_DELEGATE_ALPHA,
                realAddress: ADDR_REAL_SIGNER,
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
            {
                id: 'da1',
                kind: KIND.proxy,
                delegateAddress: ADDR_REAL_SIGNER,
                realAddress: ADDR_REAL_EXTERNAL_2,
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
        ] as ProxyRelationship[];

        render(
            <SignRequest
                request={makeRealWithDelegatesRequest(proxyRels)}
                accounts={realWithDelegatesAccounts as VaultAccountPublicInfo[]}
                proxyRelationships={proxyRels}
                autoLockMinutes={10}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToSignAs();
        const executeCheckbox = screen.getByRole('checkbox', { name: /execute as proxy/i });
        const behalfCheckbox = screen.getByRole('checkbox', { name: /act on behalf of/i });
        expect(executeCheckbox).toBeTruthy();
        expect(behalfCheckbox).toBeTruthy();

        fireEvent.click(executeCheckbox);
        expect((executeCheckbox as HTMLInputElement).checked).toBe(true);
        expect((behalfCheckbox as HTMLInputElement).checked).toBe(false);

        fireEvent.click(behalfCheckbox);
        expect((behalfCheckbox as HTMLInputElement).checked).toBe(true);
        expect((executeCheckbox as HTMLInputElement).checked).toBe(false);
    });

    it('renders delegate picker items in alphabetical order by account label', async () => {
        const proxyRels = [
            {
                id: 'rd-zulu',
                kind: KIND.proxy,
                delegateAddress: ADDR_DELEGATE_ZULU,
                realAddress: ADDR_REAL_SIGNER,
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
            {
                id: 'rd-alpha',
                kind: KIND.proxy,
                delegateAddress: ADDR_DELEGATE_ALPHA,
                realAddress: ADDR_REAL_SIGNER,
                proxyType: 'Staking',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
        ] as ProxyRelationship[];

        render(
            <SignRequest
                request={makeRealWithDelegatesRequest(proxyRels)}
                accounts={realWithDelegatesAccounts as VaultAccountPublicInfo[]}
                proxyRelationships={proxyRels}
                autoLockMinutes={10}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToSignAs();
        fireEvent.click(screen.getByText('Execute as proxy'));
        await flushMicrotasks();

        fireEvent.click(screen.getByLabelText('Select delegate'));
        const dialog = screen.getByRole('dialog', { name: 'Select delegate' });
        const labels = Array.from(dialog.querySelectorAll('.u-text-sm.u-role-medium')).map((el) => el.textContent);
        expect(labels[0]).toBe('Alpha Delegate');
        expect(labels[1]).toBe('Zulu Delegate');
    });

    it('shows disabled row with warning tooltip for incompatible proxy type', async () => {
        const proxyRels = [
            {
                id: 'rd-any',
                kind: KIND.proxy,
                delegateAddress: ADDR_DELEGATE_ALPHA,
                realAddress: ADDR_REAL_SIGNER,
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
            {
                id: 'rd-staking',
                kind: KIND.proxy,
                delegateAddress: ADDR_DELEGATE_ZULU,
                realAddress: ADDR_REAL_SIGNER,
                proxyType: 'Staking',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
        ] as ProxyRelationship[];
        const onlyAny = (pt: string) => pt === 'Any';

        render(
            <SignRequest
                request={makeRealWithDelegatesRequest(proxyRels, onlyAny)}
                accounts={realWithDelegatesAccounts as VaultAccountPublicInfo[]}
                proxyRelationships={proxyRels}
                autoLockMinutes={10}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToSignAs();
        fireEvent.click(screen.getByText('Execute as proxy'));
        await flushMicrotasks();

        fireEvent.click(screen.getByLabelText('Select delegate'));
        const dialog = screen.getByRole('dialog', { name: 'Select delegate' });
        const disabledRow = dialog.querySelector('.sign-picker-row.is-disabled');
        expect(disabledRow).not.toBeNull();
        const disabledPrimary = disabledRow?.querySelector<HTMLButtonElement>('.list-row__action');
        expect(disabledPrimary).not.toBeNull();
        expect(disabledRow?.getAttribute('aria-disabled')).toBeNull();
        expect(disabledPrimary?.getAttribute('aria-disabled')).toBe('true');
        expect(disabledPrimary?.disabled).toBe(false);
        const disabledDescriptionId = disabledPrimary?.getAttribute('aria-describedby');
        expect(disabledDescriptionId).not.toBeNull();
        expect(document.getElementById(disabledDescriptionId!)?.textContent).toContain(
            'Proxy type "Staking" is not compatible with this transaction.',
        );
        const warningBadge = disabledRow?.querySelector('.badge--warning');
        expect(warningBadge).not.toBeNull();

        const tooltipWrapper = warningBadge?.closest('.u-relative');
        expect(tooltipWrapper).not.toBeNull();
        fireEvent.mouseEnter(tooltipWrapper!);
        await flushMicrotasks();
        const tooltip = await screen.findByRole('tooltip');
        expect(tooltip.textContent).toContain('Proxy type "Staking" is not compatible with this transaction.');
    });

    it('does not change selection when clicking a disabled delegate row', async () => {
        const proxyRels = [
            {
                id: 'rd-any',
                kind: KIND.proxy,
                delegateAddress: ADDR_DELEGATE_ALPHA,
                realAddress: ADDR_REAL_SIGNER,
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
            {
                id: 'rd-staking',
                kind: KIND.proxy,
                delegateAddress: ADDR_DELEGATE_ZULU,
                realAddress: ADDR_REAL_SIGNER,
                proxyType: 'Staking',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
        ] as ProxyRelationship[];
        const onlyAny = (pt: string) => pt === 'Any';

        render(
            <SignRequest
                request={makeRealWithDelegatesRequest(proxyRels, onlyAny)}
                accounts={realWithDelegatesAccounts as VaultAccountPublicInfo[]}
                proxyRelationships={proxyRels}
                autoLockMinutes={10}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToSignAs();
        fireEvent.click(screen.getByText('Execute as proxy'));
        await flushMicrotasks();

        fireEvent.click(screen.getByLabelText('Select delegate'));
        const dialog = screen.getByRole('dialog', { name: 'Select delegate' });
        const activeBefore = dialog.querySelector('[data-list-row="true"][data-selected="true"]');
        expect(activeBefore).not.toBeNull();

        const disabledRow = dialog.querySelector('.sign-picker-row.is-disabled');
        const disabledPrimary = disabledRow?.querySelector<HTMLButtonElement>('.list-row__action');
        expect(disabledPrimary).not.toBeNull();
        fireEvent.click(disabledPrimary!);
        await flushMicrotasks();

        const activeAfter = dialog.querySelector('[data-list-row="true"][data-selected="true"]');
        expect(activeAfter).toBe(activeBefore);
        expect(activeAfter?.textContent).toContain('Alpha Delegate');
    });

    it('shows incapable delegate hint when every delegate is disabled', async () => {
        const proxyRels = [
            {
                id: 'rd-staking',
                kind: KIND.proxy,
                delegateAddress: ADDR_DELEGATE_ZULU,
                realAddress: ADDR_REAL_SIGNER,
                proxyType: 'Staking',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
            {
                id: 'rd-any',
                kind: KIND.proxy,
                delegateAddress: ADDR_DELEGATE_ALPHA,
                realAddress: ADDR_REAL_SIGNER,
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
        ] as ProxyRelationship[];
        const onlyStaking = (proxyType: string) => proxyType === 'Staking';
        const req = makeRealWithDelegatesRequest(proxyRels, onlyStaking);
        if (req.proxyPlan?.kind === 'regular_proxy_options') {
            req.proxyPlan.executeViaDelegate.allDelegates = req.proxyPlan.executeViaDelegate.allDelegates.map(
                (item) => ({
                    ...item,
                    canExecute: false,
                    disabledReason: PROXY_ELIGIBILITY_ERRORS.incompatibleProxyType(item.relationship.proxyType),
                }),
            );
        }

        render(
            <SignRequest
                request={req}
                accounts={realWithDelegatesAccounts as VaultAccountPublicInfo[]}
                proxyRelationships={proxyRels}
                autoLockMinutes={10}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToSignAs();
        fireEvent.click(screen.getByText('Execute as proxy'));
        await flushMicrotasks();

        fireEvent.click(screen.getByLabelText('Select delegate'));
        const dialog = screen.getByRole('dialog', { name: 'Select delegate' });
        expect(dialog.textContent).toContain(
            'No delegate can execute this operation. Unavailable options are listed below.',
        );
    });

    it('sorts incapable delegate rows after capable rows', async () => {
        const proxyRels = [
            {
                id: 'rd-staking',
                kind: KIND.proxy,
                delegateAddress: ADDR_DELEGATE_ZULU,
                realAddress: ADDR_REAL_SIGNER,
                proxyType: 'Staking',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
            {
                id: 'rd-any',
                kind: KIND.proxy,
                delegateAddress: ADDR_DELEGATE_ALPHA,
                realAddress: ADDR_REAL_SIGNER,
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
        ] as ProxyRelationship[];
        const onlyAny = (pt: string) => pt === 'Any';

        render(
            <SignRequest
                request={makeRealWithDelegatesRequest(proxyRels, onlyAny)}
                accounts={realWithDelegatesAccounts as VaultAccountPublicInfo[]}
                proxyRelationships={proxyRels}
                autoLockMinutes={10}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToSignAs();
        fireEvent.click(screen.getByText('Execute as proxy'));
        await flushMicrotasks();

        fireEvent.click(screen.getByLabelText('Select delegate'));
        const dialog = screen.getByRole('dialog', { name: 'Select delegate' });
        const rows = Array.from(dialog.querySelectorAll('[data-list-row="true"]'));
        expect(rows).toHaveLength(2);
        expect(rows[0].textContent).toContain('Alpha Delegate');
        expect(rows[0].classList.contains('is-disabled')).toBe(false);
        expect(rows[1].textContent).toContain('Zulu Delegate');
        expect(rows[1].classList.contains('is-disabled')).toBe(true);
    });

    it('renders legacy raw ProxyRelationship[] plan arrays via normalizeEligible', async () => {
        const proxyRels = [
            {
                id: 'rd1',
                kind: KIND.proxy,
                delegateAddress: ADDR_DELEGATE_ALPHA,
                realAddress: ADDR_REAL_SIGNER,
                proxyType: 'Any',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
            {
                id: 'rd2',
                kind: KIND.proxy,
                delegateAddress: ADDR_DELEGATE_ZULU,
                realAddress: ADDR_REAL_SIGNER,
                proxyType: 'Staking',
                delay: 0,
                createdAt: '',
                realPaysFee: false,
            },
        ] as ProxyRelationship[];

        const req = makeRealWithDelegatesRequest(proxyRels);
        if (req.proxyPlan?.kind === 'regular_proxy_options') {
            (
                req.proxyPlan as unknown as { executeViaDelegate: { allDelegates: ProxyRelationship[] } }
            ).executeViaDelegate.allDelegates = proxyRels;
        }

        render(
            <SignRequest
                request={req}
                accounts={realWithDelegatesAccounts as VaultAccountPublicInfo[]}
                proxyRelationships={proxyRels}
                autoLockMinutes={10}
                isLocked={false}
                networkName="Latent"
                blockTimeSeconds={12}
                genesisHash="0xabc"
                rpcEndpoint="ws://127.0.0.1:9944"
                onDone={onDoneMock}
            />,
        );

        await navigateToSignAs();
        fireEvent.click(screen.getByText('Execute as proxy'));
        await flushMicrotasks();

        fireEvent.click(screen.getByLabelText('Select delegate'));
        const dialog = screen.getByRole('dialog', { name: 'Select delegate' });
        const rows = dialog.querySelectorAll('[data-list-row="true"]');
        expect(rows.length).toBe(2);
        expect(dialog.querySelector('.sign-picker-row.is-disabled')).toBeNull();
    });
});
