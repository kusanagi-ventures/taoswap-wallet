/**
 * Path 2 device signing (same-signer MEV Shield) and retryWrapperSigning behaviour.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { startStake, retryWrapperSigning } from '../staking';

const VALID_HOTKEY = '5CoZxgtfhcJKX2HmkwnsN18KbaT9aih9eF3b6qVPTgAUbifj';
import { EARLIER_MAY_BE_DONE_ERROR, WRAPPER_RETRY_SESSION_EXPIRED } from '../../../shared/tx-messages';
import { RPC_METHODS } from '../../chain/consts';
import { INNER_ERA_PERIOD, ORDER_TIME_MS } from '../../../shared/constants';

const { mockChainHandle } = vi.hoisted(() => {
    const ch: any = {
        buildCall: vi.fn(() => new Uint8Array([5, 1])),
        buildBatchAll: vi.fn(() => new Uint8Array([26, 0])),
        flattenBatch: vi.fn(() => new Uint8Array([26, 1])),
        getSignerPayload: vi.fn(async () => ({ payload: { method: '0x0501' } })),
        getFeeEstimate: vi.fn(async () => 100000n),
        decodeCall: vi.fn(() => ({ palletName: 'SubtensorModule', methodName: 'add_stake_limit', args: {} })),
        getMetadataHex: vi.fn(() => '0x'),
        getNonce: vi.fn(async () => 5),
        request: vi.fn(async (method: string) =>
            method === 'state_getRuntimeVersion'
                ? { specVersion: 487, transactionVersion: 1 }
                : method === 'chain_getHeader'
                  ? { number: '0x65' }
                  : 'checkpoint',
        ),
        endpoint: 'wss://test.com',
    };
    return { mockChainHandle: ch };
});

vi.mock('../../chain', () => ({
    getChainHandle: vi.fn().mockResolvedValue(mockChainHandle),
    PALLETS: {
        Balances: 'Balances',
        SubtensorModule: 'SubtensorModule',
        Utility: 'Utility',
        Proxy: 'Proxy',
        MevShield: 'MevShield',
    },
    CALLS: {
        Balances: { transfer_keep_alive: 'transfer_keep_alive' },
        SubtensorModule: {
            add_stake: 'add_stake',
            add_stake_limit: 'add_stake_limit',
            remove_stake: 'remove_stake',
            remove_stake_limit: 'remove_stake_limit',
            remove_stake_full_limit: 'remove_stake_full_limit',
            swap_stake_limit: 'swap_stake_limit',
            move_stake: 'move_stake',
            move_stake_limit: 'move_stake_limit',
        },
        Proxy: { proxy: 'proxy', announce: 'announce' },
        MevShield: { submit_encrypted: 'submit_encrypted' },
    },
    STORAGE: {
        SubtensorModule: { SubtokenEnabled: 'SubtokenEnabled' },
    },
}));

vi.mock('../../signing/engine-papi', () => ({
    signAndSendExtrinsic: vi.fn().mockResolvedValue({ txHash: '0xdirect' }),
    signAndSubmitEncrypted: vi.fn().mockResolvedValue({
        txHash: '0xencrypted',
        blockHash: '0xblock',
        innerTxHash: '0xinner',
    }),
    signEncryptAndSubmitViaRelay: vi.fn().mockResolvedValue({
        innerTxHash: '0xsigned_inner',
        relayResult: { success: true, submissionId: 'relay-sub-1', blockHash: '0xrelayblock' },
    }),
    signAndSubmitWrapperOnly: vi.fn().mockResolvedValue({
        txHash: '0xwrap_retry',
        blockHash: '0xblock_retry',
        innerWindow: { fromBlock: 100, toBlock: 113 },
    }),
}));

vi.mock('../../signing', () => ({
    QrSignerAdapter: vi.fn(),
}));

vi.mock('../../mev-verify', () => ({
    verifyInnerTransaction: vi.fn().mockResolvedValue({ found: true, success: true }),
    followTransaction: vi.fn().mockResolvedValue({ found: true, success: true }),
}));

vi.mock('../../rpc', () => ({
    wsRpcCall: vi.fn(),
    closeConnection: vi.fn(),
}));

vi.mock('../tx-ops', () => ({
    buildProgressCallback: vi.fn().mockReturnValue(vi.fn()),
}));

vi.mock('../../balance', () => ({
    fetchAlphaPrices: vi.fn().mockResolvedValue({}),
    fetchBalances: vi.fn().mockImplementation(async (addresses: string[]) => {
        const result: Record<string, bigint> = {};
        for (const addr of addresses) result[addr] = 1_000_000_000n;
        return result;
    }),
}));

vi.mock('../../../shared/logger', () => ({
    debug: vi.fn(),
    errDetail: vi.fn().mockReturnValue(''),
}));

vi.mock('../../../shared/ledger-errors', () => ({
    toLedgerUserError: vi.fn((e) => e),
}));

const BASE_PAYLOAD = {
    genesisHash: '0xgenesis',
    fromAddress: '5Test',
    hotkey: VALID_HOTKEY,
    netuid: 1,
    amountRao: '1000000000',
    limitPrice: '1050000000',
    password: 'pass',
};

function makeMockCtx(overrides: Record<string, any> = {}) {
    const extraAccounts = overrides.extraAccounts ?? [];
    return {
        blockTimeSeconds: 12,
        requireInitialized: vi.fn(),
        vault: {
            requireUnlockedState: vi.fn().mockReturnValue({
                settings: {
                    network: { rpcEndpoint: 'wss://test.com', genesisHash: '0xgenesis', name: 'test', ss58Format: 42 },
                },
                accounts: [{ address: '5Test', label: 'Test', signer: { kind: 'software' } }, ...extraAccounts],
            }),
            touchActivity: vi.fn().mockResolvedValue(undefined),
        },
        resolveAccount: vi.fn().mockReturnValue({ address: '5Test', label: 'Test', signer: { kind: 'software' } }),
        verifyAuthForTransaction: vi.fn().mockResolvedValue(undefined),
        createAdapterFromUnlockedState: vi.fn().mockReturnValue({
            signerKind: 'software',
            isHardware: false,
            signingTimeoutMs: 60000,
        }),
        createTxOperation: vi.fn().mockResolvedValue({ operationId: 'op-exec' }),
        updateTxOperation: vi.fn().mockResolvedValue(undefined),
        getTxOperationStatus: vi.fn().mockResolvedValue(null),
        getWrapperRetryData: vi.fn(),
        clearWrapperRetryData: vi.fn(),
        saveWrapperRetryData: vi.fn(),
        createRelaySigningGate: vi.fn(),
        cancelRelaySigningGate: vi.fn(),
        registerQrSigningSession: vi.fn(),
        ...overrides,
    } as any;
}

describe('Path 2 same-signer MEV — device adapters', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockChainHandle.getNonce.mockResolvedValue(5);
    });

    it('passes onBeforeWrapperSign for QR signer (registers session with main adapter)', async () => {
        const qrAdapter = {
            signerKind: 'qr_signer' as const,
            isHardware: true,
            signingTimeoutMs: 300000,
        };
        const ctx = makeMockCtx();
        ctx.createAdapterFromUnlockedState = vi.fn().mockReturnValue(qrAdapter);
        ctx.registerQrSigningSession = vi.fn();

        await startStake(ctx, { ...BASE_PAYLOAD, mevShield: true, useRelay: false });

        const { signAndSubmitEncrypted } = await import('../../signing/engine-papi');
        await vi.waitFor(() => expect(signAndSubmitEncrypted).toHaveBeenCalled());
        const opts = (signAndSubmitEncrypted as ReturnType<typeof vi.fn>).mock.calls[0][5];
        expect(opts.waitForRelayReady).toBeUndefined();
        expect(opts.onBeforeWrapperSign).toBeDefined();
        expect(opts.onCiphertextReady).toEqual(expect.any(Function));
        await opts.onBeforeWrapperSign!();
        expect(ctx.registerQrSigningSession).toHaveBeenCalledWith('op-exec', qrAdapter);
    });

    it('passes waitForRelayReady from createRelaySigningGate for Ledger signer on Path 2', async () => {
        const ledgerAdapter = {
            signerKind: 'ledger' as const,
            isHardware: true,
            signingTimeoutMs: 120000,
        };
        const gate = Promise.resolve();
        const ctx = makeMockCtx();
        ctx.createAdapterFromUnlockedState = vi.fn().mockReturnValue(ledgerAdapter);
        ctx.createRelaySigningGate = vi.fn().mockReturnValue(gate);

        await startStake(ctx, { ...BASE_PAYLOAD, mevShield: true, useRelay: false });

        const { signAndSubmitEncrypted } = await import('../../signing/engine-papi');
        await vi.waitFor(() => expect(signAndSubmitEncrypted).toHaveBeenCalled());
        const opts = (signAndSubmitEncrypted as ReturnType<typeof vi.fn>).mock.calls[0][5];
        expect(opts.waitForRelayReady).toBe(gate);
        expect(opts.onBeforeWrapperSign).toBeUndefined();
        expect(opts.onCiphertextReady).toEqual(expect.any(Function));
        expect(ctx.createRelaySigningGate).toHaveBeenCalledWith('op-exec');
    });

    it('passes onCiphertextReady that forwards to saveWrapperRetryData', async () => {
        const ctx = makeMockCtx();
        await startStake(ctx, { ...BASE_PAYLOAD, mevShield: true, useRelay: false });

        const { signAndSubmitEncrypted } = await import('../../signing/engine-papi');
        await vi.waitFor(() => expect(signAndSubmitEncrypted).toHaveBeenCalled());
        const opts = (signAndSubmitEncrypted as ReturnType<typeof vi.fn>).mock.calls[0][5];
        const innerSigner = { signerKind: 'software' };
        opts.onCiphertextReady('0xcipher', {
            fromAddress: '5Main',
            wrapperAddress: '5Main',
            wrapperNonce: 2,
            innerSignedAt: 99,
            sourceNonce: 2,
            sourcePayload: { specVersion: '487', transactionVersion: '1', blockHash: 'checkpoint', blockNumber: '100' },
            innerOrder: { hash: '0xin' },
            innerSigner,
        });
        expect(ctx.saveWrapperRetryData).toHaveBeenCalledWith('op-exec', {
            ciphertextHex: '0xcipher',
            fromAddress: '5Main',
            wrapperAddress: '5Main',
            wrapperNonce: 2,
            innerSignedAt: 99,
            sourceNonce: 2,
            sourcePayload: { specVersion: '487', transactionVersion: '1', blockHash: 'checkpoint', blockNumber: '100' },
            innerOrder: { hash: '0xin' },
            verificationContext: { genesisHash: '0xgenesis', rpcEndpoint: 'wss://test.com' },
            innerSigner,
        });
    });

    it('resolve wrapper progress via main adapter on Path 2 and relay adapter on Path 3', async () => {
        const { buildProgressCallback } = await import('../tx-ops');

        const ledgerMain = {
            signerKind: 'ledger' as const,
            isHardware: true,
            signingTimeoutMs: 120000,
        };
        const ctxPath2 = makeMockCtx();
        ctxPath2.createAdapterFromUnlockedState = vi.fn().mockReturnValue(ledgerMain);

        await startStake(ctxPath2, { ...BASE_PAYLOAD, mevShield: true, useRelay: false });
        await vi.waitFor(() => expect(ctxPath2.createAdapterFromUnlockedState).toHaveBeenCalled());

        expect(buildProgressCallback).toHaveBeenCalledWith(
            expect.anything(),
            'op-exec',
            expect.anything(),
            'ledger',
            120000,
            'mevOnchain',
        );

        const ledgerRelay = {
            signerKind: 'ledger' as const,
            isHardware: true,
            signingTimeoutMs: 99_000,
        };
        const ctxPath3 = makeMockCtx({
            extraAccounts: [{ address: '5Relay', label: 'Relay', signer: { kind: 'ledger' } }],
        });
        ctxPath3.createAdapterFromUnlockedState = vi.fn().mockImplementation((_state, addr: string) => {
            if (addr === '5Relay') return ledgerRelay;
            return { signerKind: 'software', isHardware: false, signingTimeoutMs: 60000 };
        });

        await startStake(ctxPath3, {
            ...BASE_PAYLOAD,
            mevShield: true,
            useRelay: true,
            relayAddress: '5Relay',
            compensateRelayFee: true,
        });
        await vi.waitFor(() => expect(buildProgressCallback).toHaveBeenCalledTimes(2));
        expect(buildProgressCallback).toHaveBeenLastCalledWith(
            expect.anything(),
            'op-exec',
            expect.anything(),
            'ledger',
            120000,
            'mevOnchain',
        );
    });
});

describe('retryWrapperSigning', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockChainHandle.getNonce.mockResolvedValue(5);
    });

    const validRetryData = {
        ciphertextHex: '0xcipher',
        wrapperAddress: `0x${'11'.repeat(32)}`,
        wrapperNonce: 5,
        innerSignedAt: Date.now() - 2000,
        fromAddress: `0x${'11'.repeat(32)}`,
        sourceNonce: 5,
        sourcePayload: { specVersion: '487', transactionVersion: '1', blockHash: 'checkpoint', blockNumber: '100' },
        verificationContext: { genesisHash: '0xgenesis', rpcEndpoint: 'wss://test.com' },
        innerOrder: { hash: '0xinner' },
        innerSigner: { signerKind: 'software' },
    };

    it.each(['runtime', 'checkpoint', 'era'])('rejects reusable ciphertext after changed %s', async (change) => {
        const ctx = makeMockCtx();
        ctx.getWrapperRetryData.mockReturnValue(validRetryData);
        mockChainHandle.request
            .mockImplementationOnce(async () => ({
                specVersion: change === 'runtime' ? 488 : 487,
                transactionVersion: 1,
            }))
            .mockImplementationOnce(async () => ({ number: change === 'era' ? '0x74' : '0x65' }))
            .mockImplementationOnce(async () => (change === 'checkpoint' ? 'orphan' : 'checkpoint'));
        await expect(retryWrapperSigning(ctx, 'changed-source')).rejects.toThrow(WRAPPER_RETRY_SESSION_EXPIRED);
        const { signAndSubmitWrapperOnly } = await import('../../signing/engine-papi');
        expect(signAndSubmitWrapperOnly).not.toHaveBeenCalled();
        expect(ctx.createAdapterFromUnlockedState).not.toHaveBeenCalled();
        expect(mockChainHandle.request).toHaveBeenCalledWith(RPC_METHODS.chain_getBlockHash, ['100']);
    });

    it('reconciles an unknown delivery without signing or submitting again', async () => {
        const ctx = makeMockCtx();
        ctx.getWrapperRetryData.mockReturnValue(validRetryData);
        ctx.getTxOperationStatus.mockResolvedValue({ txHash: '0xsent', dispatchOutcome: 'unknown' });
        const { signAndSubmitWrapperOnly } = await import('../../signing/engine-papi');
        expect(await retryWrapperSigning(ctx, 'unknown')).toEqual({ ok: false });
        expect(ctx.getTxOperationStatus).toHaveBeenLastCalledWith({ operationId: 'unknown', refresh: true });
        expect(signAndSubmitWrapperOnly).not.toHaveBeenCalled();
        expect(ctx.createAdapterFromUnlockedState).not.toHaveBeenCalled();
    });

    it('allows a separate signer to retry still-valid ciphertext after a proven outer failure', async () => {
        const ctx = makeMockCtx();
        const data = {
            ...validRetryData,
            wrapperAddress: `0x${'22'.repeat(32)}`,
            innerSigner: { recheck: vi.fn().mockResolvedValue(undefined) },
        };
        ctx.getWrapperRetryData.mockReturnValue(data);
        ctx.getTxOperationStatus.mockResolvedValue({ txHash: '0xfailed', dispatchOutcome: 'failure' });
        mockChainHandle.getNonce.mockImplementation(async (address: string) =>
            address === data.wrapperAddress ? 6 : 5,
        );
        expect(await retryWrapperSigning(ctx, 'failed')).toEqual({ ok: true });
        expect(ctx.getTxOperationStatus).toHaveBeenCalledExactlyOnceWith({ operationId: 'failed' });
        const runsAgain = expect.objectContaining({ phase: 'signing', isSeen: false });
        expect(ctx.updateTxOperation).toHaveBeenCalledWith('failed', runsAgain);
        const { signAndSubmitWrapperOnly } = await import('../../signing/engine-papi');
        const args = vi.mocked(signAndSubmitWrapperOnly).mock.calls[0];
        expect(args[4]).toBe(6);
        const order = { isEnvelope: false };
        expect(mockChainHandle.getNonce.mock.calls[0], 'as any order takes it').toEqual([data.wrapperAddress, order]);
        expect(data.innerSigner.recheck).toHaveBeenCalledOnce();
        expect(args[6].innerSigner).toBe(data.innerSigner);
        await args[6].preSubmitCheck!();
        mockChainHandle.getNonce.mockResolvedValue(6);
        await expect(args[6].preSubmitCheck!()).rejects.toThrow(WRAPPER_RETRY_SESSION_EXPIRED);
    });

    it('signs no second envelope while its signer has something to hear of the first one', async () => {
        const ctx = makeMockCtx();
        ctx.getWrapperRetryData.mockReturnValue(validRetryData);
        ctx.getTxOperationStatus.mockResolvedValue({ txHash: '0xfailed', dispatchOutcome: 'failure' });
        const told = Object.assign(new Error('Told.'), { i18nKey: EARLIER_MAY_BE_DONE_ERROR });
        mockChainHandle.getNonce.mockImplementation(async (_address: string, order?: { isEnvelope?: boolean }) => {
            if (order?.isEnvelope) throw told;
            return 5;
        });
        await expect(retryWrapperSigning(ctx, 'failed')).rejects.toBe(told);
        expect(ctx.createAdapterFromUnlockedState).not.toHaveBeenCalled();
    });

    it('rejects same-signer ciphertext after its failed outer transaction consumed the nonce', async () => {
        const ctx = makeMockCtx();
        ctx.getWrapperRetryData.mockReturnValue(validRetryData);
        ctx.getTxOperationStatus.mockResolvedValue({ txHash: '0xfailed', dispatchOutcome: 'failure' });
        mockChainHandle.getNonce.mockResolvedValue(6);
        await expect(retryWrapperSigning(ctx, 'failed')).rejects.toThrow(WRAPPER_RETRY_SESSION_EXPIRED);
        const { signAndSubmitWrapperOnly } = await import('../../signing/engine-papi');
        expect(signAndSubmitWrapperOnly).not.toHaveBeenCalled();
    });

    it('rejects switched networks and changed inner authority before signing a retry', async () => {
        const ctx = makeMockCtx();
        ctx.getWrapperRetryData.mockReturnValue({
            ...validRetryData,
            verificationContext: { genesisHash: 'other', rpcEndpoint: 'wss://test.com' },
        });
        await expect(retryWrapperSigning(ctx, 'network')).rejects.toThrow(WRAPPER_RETRY_SESSION_EXPIRED);
        for (const lost of ['authority', 'wallet']) {
            const loses = (what: string) => {
                if (what === lost) throw new Error(`${what} changed`);
            };
            const innerSigner = { recheck: async () => loses('authority'), assertActive: () => loses('wallet') };
            ctx.getWrapperRetryData.mockReturnValue({ ...validRetryData, innerSigner });
            await expect(retryWrapperSigning(ctx, lost)).rejects.toThrow(`${lost} changed`);
        }
        expect(ctx.createAdapterFromUnlockedState).not.toHaveBeenCalled();
    });

    it('throws session expired when no retry data exists', async () => {
        const ctx = makeMockCtx();
        ctx.getWrapperRetryData = vi.fn().mockReturnValue(undefined);
        await expect(retryWrapperSigning(ctx, 'missing')).rejects.toThrow(WRAPPER_RETRY_SESSION_EXPIRED);
    });

    it('throws session expired when chain nonce no longer matches', async () => {
        const ctx = makeMockCtx();
        ctx.getWrapperRetryData = vi.fn().mockReturnValue(validRetryData);
        mockChainHandle.getNonce.mockResolvedValue(6);

        await expect(retryWrapperSigning(ctx, 'op-bad-nonce')).rejects.toThrow(WRAPPER_RETRY_SESSION_EXPIRED);
        expect(ctx.clearWrapperRetryData).toHaveBeenCalledWith('op-bad-nonce');
    });

    it('throws session expired when inner era window is mostly consumed', async () => {
        const ctx = makeMockCtx({ blockTimeSeconds: 12 });
        const innerEraMs = INNER_ERA_PERIOD * ctx.blockTimeSeconds * 1000;
        ctx.getWrapperRetryData = vi.fn().mockReturnValue({
            ...validRetryData,
            innerSignedAt: Date.now() - innerEraMs * 0.81,
        });

        await expect(retryWrapperSigning(ctx, 'op-stale-era')).rejects.toThrow(WRAPPER_RETRY_SESSION_EXPIRED);
        expect(ctx.clearWrapperRetryData).toHaveBeenCalledWith('op-stale-era');
    });

    it('gives the engine the time and the wallet of the press, however long its checks last', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        try {
            const ctx = makeMockCtx();
            const pressedAt = Date.now();
            ctx.getWrapperRetryData.mockReturnValue({ ...validRetryData, innerSignedAt: pressedAt });
            mockChainHandle.getNonce.mockImplementationOnce(async () => {
                vi.setSystemTime(pressedAt + ORDER_TIME_MS);
                return 5;
            });
            await retryWrapperSigning(ctx, 'slow');
            const { signAndSubmitWrapperOnly } = await import('../../signing/engine-papi');
            const { time } = vi.mocked(signAndSubmitWrapperOnly).mock.lastCall![6];
            expect(() => time.assertAwaited()).not.toThrow();
            vi.setSystemTime(pressedAt + ORDER_TIME_MS + 1);
            expect(() => time.assertAwaited()).toThrow('The order is no longer awaited.');
            vi.setSystemTime(pressedAt);
            ctx.vault.signingSessionRevision = 1;
            expect(() => time.assertAwaited()).toThrow('Signing session changed.');
        } finally {
            vi.useRealTimers();
        }
    });

    it('calls signAndSubmitWrapperOnly with expected args after validation (ledger)', async () => {
        const gate = Promise.resolve();
        const ledgerWrap = {
            signerKind: 'ledger' as const,
            signingTimeoutMs: 120000,
        };
        const ctx = makeMockCtx();
        ctx.getWrapperRetryData = vi.fn().mockReturnValue(validRetryData);
        ctx.createRelaySigningGate = vi.fn().mockReturnValue(gate);
        ctx.createAdapterFromUnlockedState = vi.fn().mockReturnValue(ledgerWrap);

        const outcome = await retryWrapperSigning(ctx, 'op-retry');
        expect(outcome.ok).toBe(true);

        const { signAndSubmitWrapperOnly } = await import('../../signing/engine-papi');
        expect(signAndSubmitWrapperOnly).toHaveBeenCalledWith(
            'wss://test.com',
            validRetryData.ciphertextHex,
            ledgerWrap,
            validRetryData.wrapperAddress,
            validRetryData.wrapperNonce,
            expect.objectContaining({ rpcEndpoint: 'wss://test.com' }),
            expect.objectContaining({
                waitForRelayReady: gate,
                onBeforeWrapperSign: undefined,
            }),
            expect.any(Function),
        );
    });

    it('calls signAndSubmitWrapperOnly with qr onBeforeWrapperSign and no relay gate', async () => {
        const qrWrap = {
            signerKind: 'qr_signer' as const,
            signingTimeoutMs: 300000,
            cancel: vi.fn(),
        };
        const ctx = makeMockCtx();
        ctx.getWrapperRetryData = vi.fn().mockReturnValue(validRetryData);
        ctx.createAdapterFromUnlockedState = vi.fn().mockReturnValue(qrWrap);

        await retryWrapperSigning(ctx, 'op-qr');

        expect(qrWrap.cancel).toHaveBeenCalled();
        expect(ctx.registerQrSigningSession).toHaveBeenCalledWith('op-qr', qrWrap);

        const { signAndSubmitWrapperOnly } = await import('../../signing/engine-papi');
        expect(signAndSubmitWrapperOnly).toHaveBeenCalled();
        const call = (signAndSubmitWrapperOnly as ReturnType<typeof vi.fn>).mock.calls[0];
        expect(call[6]).toMatchObject({
            waitForRelayReady: undefined,
            onBeforeWrapperSign: expect.any(Function),
        });
        await expect(call[6].onBeforeWrapperSign()).resolves.toBeUndefined();
    });

    it('retry buildProgressCallback uses standard Ledger countdown (not adapter timeout)', async () => {
        const ledgerWrap = {
            signerKind: 'ledger' as const,
            signingTimeoutMs: 99_000,
        };
        const ctx = makeMockCtx();
        ctx.getWrapperRetryData = vi.fn().mockReturnValue(validRetryData);
        ctx.createRelaySigningGate = vi.fn().mockReturnValue(Promise.resolve());
        ctx.createAdapterFromUnlockedState = vi.fn().mockReturnValue(ledgerWrap);

        await retryWrapperSigning(ctx, 'op-retry-timeout');

        const { buildProgressCallback } = await import('../tx-ops');
        expect(buildProgressCallback).toHaveBeenCalledWith(
            expect.anything(),
            'op-retry-timeout',
            expect.anything(),
            'ledger',
            120000,
            'wrapperRetry',
        );
    });

    it('follows what the envelope opens on after a successful submission', async () => {
        const ctx = makeMockCtx();
        ctx.getWrapperRetryData = vi.fn().mockReturnValue(validRetryData);
        ctx.createAdapterFromUnlockedState = vi.fn().mockReturnValue({
            signerKind: 'software',
            signingTimeoutMs: 60000,
        });

        await retryWrapperSigning(ctx, 'op-verify');

        const { followTransaction } = await import('../../mev-verify');
        const { getChainHandle } = await import('../../chain');

        const chain = await (getChainHandle as ReturnType<typeof vi.fn>).mock.results[0].value;
        expect(followTransaction).toHaveBeenCalledWith(chain, validRetryData.innerOrder.hash, {
            fromBlock: 100,
            toBlock: 113,
        });
        expect(ctx.clearWrapperRetryData).toHaveBeenCalledWith('op-verify');
    });
});
