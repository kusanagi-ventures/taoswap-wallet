/**
 * Tests for the 4 execution paths inside runStakingExecution
 * and the assignRelayFromPayload helper.
 *
 * Since runStakingExecution is private, we test through startStake.
 * Each path is verified by checking which signing function was called.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { startStake } from '../staking';

const GENESIS = `0x${'16'.repeat(32)}`;

const { TEST_RELAY } = vi.hoisted(() => ({
    TEST_RELAY: {
        submitUrl: 'https://relay.example.invalid/api/relay/submit',
        feeRecipient: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
        feeRao: '210000',
    },
}));
vi.mock('../../../shared/constants', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../shared/constants')>()),
    EXTERNAL_RELAY: TEST_RELAY,
}));

const VALID_HOTKEY = '5CoZxgtfhcJKX2HmkwnsN18KbaT9aih9eF3b6qVPTgAUbifj';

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
}));

vi.mock('../../signing', () => ({
    signAndSendExtrinsic: vi.fn(),
    QrSignerAdapter: vi.fn(),
}));

vi.mock('../../mev-verify', () => ({
    verifyInnerTransaction: vi.fn().mockResolvedValue({ found: true, success: true }),
    scanRecentBlocks: vi.fn().mockResolvedValue({ found: true, success: true }),
    waitAndVerifyInnerTransaction: vi.fn().mockResolvedValue({ found: true, success: true }),
}));

vi.mock('../../chain', () => ({
    getChainHandle: vi.fn().mockResolvedValue({
        buildCall: vi.fn(() => new Uint8Array([5, 1])),
        buildBatchAll: vi.fn(() => new Uint8Array([26, 0])),
        flattenBatch: vi.fn(() => new Uint8Array([26, 1])),
        getSignerPayload: vi.fn(async () => ({ payload: { method: '0x0501' } })),
        getFeeEstimate: vi.fn(async () => 100000n),
        decodeCall: vi.fn(() => ({ palletName: 'SubtensorModule', methodName: 'add_stake_limit', args: {} })),
        getMetadataHex: vi.fn(() => '0x'),
        getNonce: vi.fn(async () => 0),
        endpoint: 'wss://test.com',
    }),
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
        },
        Proxy: { proxy: 'proxy', announce: 'announce' },
        MevShield: { submit_encrypted: 'submit_encrypted' },
    },
    STORAGE: {
        SubtensorModule: { SubtokenEnabled: 'SubtokenEnabled' },
    },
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
    genesisHash: GENESIS,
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
        requireInitialized: vi.fn(),
        vault: {
            requireUnlockedState: vi.fn().mockReturnValue({
                settings: {
                    network: { rpcEndpoint: 'wss://test.com', genesisHash: GENESIS, name: 'test', ss58Format: 42 },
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
    } as any;
}

describe('runStakingExecution — 4 paths', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('Path 1 (direct): calls signAndSendExtrinsic when mevShield=false', async () => {
        const ctx = makeMockCtx();
        const result = await startStake(ctx, { ...BASE_PAYLOAD, mevShield: false });
        expect(result.operationId).toBe('op-exec');

        const { signAndSendExtrinsic, signAndSubmitEncrypted, signEncryptAndSubmitViaRelay } =
            await import('../../signing/engine-papi');

        await vi.waitFor(() => expect(signAndSendExtrinsic).toHaveBeenCalled());
        expect(signAndSubmitEncrypted).not.toHaveBeenCalled();
        expect(signEncryptAndSubmitViaRelay).not.toHaveBeenCalled();
        expect(ctx.updateTxOperation).toHaveBeenCalledWith('op-exec', expect.objectContaining({ phase: 'done' }));
    });

    it('Path 2 (on-chain MEV same-signer, software signer): ciphertext callback only (no relay gates)', async () => {
        const ctx = makeMockCtx();
        const result = await startStake(ctx, { ...BASE_PAYLOAD, mevShield: true, useRelay: false });
        expect(result.operationId).toBe('op-exec');

        const { signAndSubmitEncrypted, signAndSendExtrinsic } = await import('../../signing/engine-papi');

        await vi.waitFor(() => expect(signAndSubmitEncrypted).toHaveBeenCalled());
        const opts = (signAndSubmitEncrypted as ReturnType<typeof vi.fn>).mock.calls[0][5];
        expect(opts).toMatchObject({
            onBeforeWrapperSign: undefined,
            waitForRelayReady: undefined,
            onCiphertextReady: expect.any(Function),
        });
        expect(signAndSendExtrinsic).not.toHaveBeenCalled();
        expect(ctx.updateTxOperation).toHaveBeenCalledWith('op-exec', expect.objectContaining({ phase: 'done' }));
    });

    it('Path 3 (personal relay): calls signAndSubmitEncrypted with relayAdapter when relayAddress in payload', async () => {
        const ctx = makeMockCtx({
            extraAccounts: [{ address: '5Relay', label: 'Relay', signer: { kind: 'software' } }],
        });
        const result = await startStake(ctx, {
            ...BASE_PAYLOAD,
            mevShield: true,
            useRelay: true,
            relayAddress: '5Relay',
            compensateRelayFee: true,
        });
        expect(result.operationId).toBe('op-exec');

        const { signAndSubmitEncrypted, signAndSendExtrinsic, signEncryptAndSubmitViaRelay } =
            await import('../../signing/engine-papi');

        await vi.waitFor(() => expect(signAndSubmitEncrypted).toHaveBeenCalled());
        const opts = (signAndSubmitEncrypted as ReturnType<typeof vi.fn>).mock.calls[0][5];
        expect(opts).toHaveProperty('relayAdapter');
        expect(opts).toHaveProperty('relayAddress', '5Relay');
        expect(opts).toHaveProperty('feeBatchAddress', '5Relay');
        expect(signAndSendExtrinsic).not.toHaveBeenCalled();
        expect(signEncryptAndSubmitViaRelay).not.toHaveBeenCalled();
    });

    it('Path 3 (personal relay, compensateFee=false): feeBatchAddress is undefined', async () => {
        const ctx = makeMockCtx({
            extraAccounts: [{ address: '5Relay', label: 'Relay', signer: { kind: 'software' } }],
        });
        await startStake(ctx, {
            ...BASE_PAYLOAD,
            mevShield: true,
            useRelay: true,
            relayAddress: '5Relay',
            compensateRelayFee: false,
        });

        const { signAndSubmitEncrypted } = await import('../../signing/engine-papi');

        await vi.waitFor(() => expect(signAndSubmitEncrypted).toHaveBeenCalled());
        const opts = (signAndSubmitEncrypted as ReturnType<typeof vi.fn>).mock.calls[0][5];
        expect(opts.feeBatchAddress).toBeUndefined();
    });

    it('Path 4 (external relay): calls signEncryptAndSubmitViaRelay when useRelay=true without relayAddress', async () => {
        const ctx = makeMockCtx();
        const result = await startStake(ctx, { ...BASE_PAYLOAD, mevShield: true, useRelay: true });
        expect(result.operationId).toBe('op-exec');

        const { signEncryptAndSubmitViaRelay, signAndSendExtrinsic, signAndSubmitEncrypted } =
            await import('../../signing/engine-papi');

        await vi.waitFor(() => expect(signEncryptAndSubmitViaRelay).toHaveBeenCalled());
        expect(signAndSendExtrinsic).not.toHaveBeenCalled();
        expect(signAndSubmitEncrypted).not.toHaveBeenCalled();
        expect(ctx.updateTxOperation).toHaveBeenCalledWith(
            'op-exec',
            expect.objectContaining({ phase: 'done', txHash: 'relay-sub-1' }),
        );
    });

    it('Path 3 (nonce collision): throws when relayAddress === fromAddress', async () => {
        const ctx = makeMockCtx();
        await expect(
            startStake(ctx, {
                ...BASE_PAYLOAD,
                mevShield: true,
                useRelay: true,
                relayAddress: '5Test',
                compensateRelayFee: true,
            }),
        ).rejects.toThrow('nonce collision');
    });

    it('signs nothing once the network is another than the one reviewed', async () => {
        const ctx = makeMockCtx();
        ctx.verifyAuthForTransaction.mockImplementation(async () => {
            const state = ctx.vault.requireUnlockedState();
            ctx.vault.requireUnlockedState.mockReturnValue({
                ...state,
                settings: { network: { ...state.settings.network, genesisHash: '0xanother' } },
            });
        });
        await expect(startStake(ctx, BASE_PAYLOAD)).rejects.toThrow('accounts:messageAuthority.changed');
        expect(ctx.createAdapterFromUnlockedState).not.toHaveBeenCalled();
        expect(ctx.createTxOperation).not.toHaveBeenCalled();
    });

    it('does not call failed an included transaction whose outcome could not be read', async () => {
        const ctx = makeMockCtx();
        const { signAndSendExtrinsic } = await import('../../signing/engine-papi');
        vi.mocked(signAndSendExtrinsic).mockRejectedValueOnce(
            Object.assign(new Error('Transaction outcome could not be verified.'), {
                txHash: '0xtx',
                blockHash: '0xblock',
                blockNumber: '42',
                dispatchOutcome: 'unknown',
                i18nKey: 'accounts:messageAuthority.verificationUnknown',
            }),
        );
        await startStake(ctx, BASE_PAYLOAD);
        await vi.waitFor(() =>
            expect(ctx.updateTxOperation).toHaveBeenCalledWith(
                'op-exec',
                expect.objectContaining({
                    phase: 'error',
                    error: 'accounts:messageAuthority.verificationUnknown',
                    finalizationStatus: 'in_block',
                    txHash: '0xtx',
                    blockHash: '0xblock',
                    blockNumber: '42',
                }),
            ),
        );
    });

    it('Error path: signing failure sets phase=error', async () => {
        const { signAndSendExtrinsic } = await import('../../signing/engine-papi');
        (signAndSendExtrinsic as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('User cancelled'));

        const ctx = makeMockCtx();
        await startStake(ctx, { ...BASE_PAYLOAD, mevShield: false });

        await vi.waitFor(() =>
            expect(ctx.updateTxOperation).toHaveBeenCalledWith(
                'op-exec',
                expect.objectContaining({ phase: 'error', error: 'User cancelled' }),
            ),
        );
    });
});

describe('relay device signing', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('Path 3 (personal relay with ledger): passes relay signerKind to buildProgressCallback', async () => {
        const ctx = makeMockCtx({
            extraAccounts: [{ address: '5Relay', label: 'Relay', signer: { kind: 'ledger' } }],
        });
        ctx.createAdapterFromUnlockedState = vi.fn().mockImplementation((_state, addr) => {
            if (addr === '5Relay') {
                return { signerKind: 'ledger', isHardware: true, signingTimeoutMs: 120000 };
            }
            return { signerKind: 'software', isHardware: false, signingTimeoutMs: 60000 };
        });

        await startStake(ctx, {
            ...BASE_PAYLOAD,
            mevShield: true,
            useRelay: true,
            relayAddress: '5Relay',
            compensateRelayFee: true,
        });

        const { buildProgressCallback } = await import('../tx-ops');
        expect(buildProgressCallback).toHaveBeenCalledWith(
            expect.anything(),
            'op-exec',
            expect.anything(),
            'ledger',
            120000,
            'mevOnchain',
        );
    });

    it('Path 3 (personal relay with ledger): passes waitForRelayReady to signAndSubmitEncrypted', async () => {
        const gatePromise = Promise.resolve();
        const ctx = makeMockCtx({
            extraAccounts: [{ address: '5Relay', label: 'Relay', signer: { kind: 'ledger' } }],
        });
        ctx.createAdapterFromUnlockedState = vi.fn().mockImplementation((_state, addr) => {
            if (addr === '5Relay') {
                return { signerKind: 'ledger', isHardware: true, signingTimeoutMs: 120000 };
            }
            return { signerKind: 'software', isHardware: false, signingTimeoutMs: 60000 };
        });
        ctx.createRelaySigningGate = vi.fn().mockReturnValue(gatePromise);

        await startStake(ctx, {
            ...BASE_PAYLOAD,
            mevShield: true,
            useRelay: true,
            relayAddress: '5Relay',
            compensateRelayFee: true,
        });

        const { signAndSubmitEncrypted } = await import('../../signing/engine-papi');
        await vi.waitFor(() => expect(signAndSubmitEncrypted).toHaveBeenCalled());
        const opts = (signAndSubmitEncrypted as ReturnType<typeof vi.fn>).mock.calls[0][5];
        expect(opts.waitForRelayReady).toBe(gatePromise);
        expect(opts.onBeforeWrapperSign).toBeUndefined();
        expect(ctx.createRelaySigningGate).toHaveBeenCalledWith('op-exec');
    });

    it('Path 3 (personal relay with qr): does NOT pass waitForRelayReady', async () => {
        const ctx = makeMockCtx({
            extraAccounts: [{ address: '5Relay', label: 'Relay', signer: { kind: 'qr_signer' } }],
        });
        ctx.createAdapterFromUnlockedState = vi.fn().mockImplementation((_state, addr) => {
            if (addr === '5Relay') {
                return { signerKind: 'qr_signer', isHardware: true, signingTimeoutMs: 300000 };
            }
            return { signerKind: 'software', isHardware: false, signingTimeoutMs: 60000 };
        });
        ctx.registerQrSigningSession = vi.fn();

        await startStake(ctx, {
            ...BASE_PAYLOAD,
            mevShield: true,
            useRelay: true,
            relayAddress: '5Relay',
            compensateRelayFee: true,
        });

        const { signAndSubmitEncrypted } = await import('../../signing/engine-papi');
        await vi.waitFor(() => expect(signAndSubmitEncrypted).toHaveBeenCalled());
        const opts = (signAndSubmitEncrypted as ReturnType<typeof vi.fn>).mock.calls[0][5];
        expect(opts.waitForRelayReady).toBeUndefined();
        expect(opts.onBeforeWrapperSign).toBeDefined();
    });
});

describe('assignRelayFromPayload', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('assigns relay adapter when mevShield=true + useRelay=true + relayAddress in payload', async () => {
        const ctx = makeMockCtx({
            extraAccounts: [{ address: '5Relay', label: 'Relay', signer: { kind: 'software' } }],
        });
        await startStake(ctx, {
            ...BASE_PAYLOAD,
            mevShield: true,
            useRelay: true,
            relayAddress: '5Relay',
            compensateRelayFee: true,
        });

        const { signAndSubmitEncrypted } = await import('../../signing/engine-papi');
        await vi.waitFor(() => expect(signAndSubmitEncrypted).toHaveBeenCalled());
        expect(ctx.createAdapterFromUnlockedState).toHaveBeenCalledTimes(2);
    });

    it('does not assign relay adapter when mevShield=false', async () => {
        const ctx = makeMockCtx({
            extraAccounts: [{ address: '5Relay', label: 'Relay', signer: { kind: 'software' } }],
        });
        await startStake(ctx, {
            ...BASE_PAYLOAD,
            mevShield: false,
            useRelay: true,
            relayAddress: '5Relay',
        });

        const { signAndSendExtrinsic } = await import('../../signing/engine-papi');
        await vi.waitFor(() => expect(signAndSendExtrinsic).toHaveBeenCalled());
        expect(ctx.createAdapterFromUnlockedState).toHaveBeenCalledTimes(1);
    });

    it('does not assign relay adapter when useRelay=false', async () => {
        const ctx = makeMockCtx({
            extraAccounts: [{ address: '5Relay', label: 'Relay', signer: { kind: 'software' } }],
        });
        await startStake(ctx, {
            ...BASE_PAYLOAD,
            mevShield: true,
            useRelay: false,
            relayAddress: '5Relay',
        });

        const { signAndSubmitEncrypted } = await import('../../signing/engine-papi');
        await vi.waitFor(() => expect(signAndSubmitEncrypted).toHaveBeenCalled());
        const opts = (signAndSubmitEncrypted as ReturnType<typeof vi.fn>).mock.calls[0][5];
        expect(opts).toMatchObject({
            onBeforeWrapperSign: undefined,
            waitForRelayReady: undefined,
            onCiphertextReady: expect.any(Function),
        });
    });
});
