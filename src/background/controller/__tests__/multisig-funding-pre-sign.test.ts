import { webcrypto } from 'node:crypto';
import { hexToU8a } from '@polkadot/util';
import { encodeAddress, blake2AsHex } from '@polkadot/util-crypto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MULTISIG_FUNDING_ERROR_MESSAGES, TX_WEIGHT_ERROR_MESSAGES } from '../../../shared/tx-messages';
import { KIND, type VaultUnlockedState } from '../../../shared/types';
import { BITTENSOR_SS58_PREFIX } from '../../../shared/constants';
import { initChainUtilsFromMetadata } from '../../chain-utils';
import type { ControllerContext } from '../context';
import type { SignAndSendOptions } from '../../signing/engine-papi';
import { expectOwnClock } from '../../../test-helpers/order-clock';

if (!globalThis.crypto) {
    Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

const getChainHandleMock = vi.fn();
const signAndSendExtrinsicMock = vi.fn();
const getLocalStorageValueMock = vi.fn(async () => null);
const setLocalStorageValueMock = vi.fn(async () => undefined);
const debugMock = vi.fn();
const fetchBalancesMock = vi.fn();
const getProxyFilterDataMock = vi.fn();
const assertNothingLostMock = vi.fn();

vi.mock('../../../shared/logger', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return { ...actual, debug: (...args: unknown[]) => debugMock(...args) };
});

vi.mock('../../chain', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return { ...actual, getChainHandle: getChainHandleMock };
});

vi.mock('../../signing/engine-papi', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return { ...actual, signAndSendExtrinsic: signAndSendExtrinsicMock };
});

vi.mock('../../balance', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return { ...actual, fetchBalances: fetchBalancesMock };
});

vi.mock('../../proxy-chain', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return {
        ...actual,
        assertNothingLost: assertNothingLostMock,
    };
});

vi.mock('../../proxy-filter', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return { ...actual, getProxyFilterData: getProxyFilterDataMock };
});

vi.mock('../../../platform/storage', () => ({
    getLocalStorageValue: getLocalStorageValueMock,
    setLocalStorageValue: setLocalStorageValueMock,
    removeLocalStorageValue: vi.fn(async () => undefined),
}));

const SIGNATORY = `0x${'11'.repeat(32)}`;
const OTHER_SIGNATORY = `0x${'22'.repeat(32)}`;
const MULTISIG = `0x${'99'.repeat(32)}`;
const CALL_HASH = `0x${'aa'.repeat(32)}`;
const FINAL_CALL_HEX = '0x0500';
const FINAL_CALL_HASH = blake2AsHex(new Uint8Array([5, 0]), 256);
const FINAL_PAYLOAD = {
    address: SIGNATORY,
    blockHash: `0x${'33'.repeat(32)}`,
    blockNumber: '8',
    era: '0x00',
    genesisHash: `0x${'44'.repeat(32)}`,
    method: '0x1f00',
    nonce: '9',
    specVersion: '1',
    tip: '0',
    transactionVersion: '1',
    version: 4,
    signedExtensions: [],
};

let sessionKey: CryptoKey;

beforeAll(async () => {
    sessionKey = (await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
        'encrypt',
        'decrypt',
    ])) as CryptoKey;
});

function makeState(
    signerKind: 'software' | 'ledger' | 'qr_signer',
    threshold = 2,
    delayedProxy = false,
    duplicateAnnouncement = false,
): VaultUnlockedState {
    const proxyAddress = `0x${'77'.repeat(32)}`;
    const callHash = blake2AsHex(new Uint8Array([5, 0]), 256);
    return {
        version: 1,
        updatedAt: '2026-01-01T00:00:00.000Z',
        settings: {
            autoLockMinutes: 15,
            network: {
                name: 'Local',
                rpcEndpoint: 'ws://127.0.0.1:9944',
                genesisHash: FINAL_PAYLOAD.genesisHash,
                chainId: 'local',
            },
        },
        accounts: [
            {
                id: 'signatory',
                label: 'Signer',
                address: SIGNATORY,
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: signerKind } as never,
            },
            {
                id: 'multisig',
                label: 'Multisig',
                address: MULTISIG,
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: {
                    kind: KIND.multisig,
                    signatories: [SIGNATORY, OTHER_SIGNATORY],
                    threshold,
                },
            },
        ],
        permissions: {},
        proxyRelationships: delayedProxy
            ? [
                  {
                      id: 'proxy-1',
                      kind: KIND.proxy,
                      delegateAddress: MULTISIG,
                      realAddress: proxyAddress,
                      proxyType: 'Any',
                      delay: 10,
                      createdAt: '2026-01-01T00:00:00.000Z',
                      realPaysFee: false,
                  },
              ]
            : [],
        pendingAnnouncements: duplicateAnnouncement
            ? [
                  {
                      id: 'announcement-1',
                      callHash,
                      callDataHex: '0x0500',
                      description: 'duplicate',
                      announcedAtBlock: 1,
                      delay: 10,
                      realAddress: proxyAddress,
                      delegateAddress: MULTISIG,
                      proxyType: 'Any',
                      status: 'pending',
                      createdAt: '2026-01-01T00:00:00.000Z',
                  },
              ]
            : [],
        pendingOperations: [],
        pureProxyMetas: [],
        multisigCallDataCache: {},
        announcementCallDataCache: {},
    };
}

function makeContext(
    signerKind: 'software' | 'ledger' | 'qr_signer',
    threshold = 2,
    delayedProxy = false,
    duplicateAnnouncement = false,
) {
    const state = makeState(signerKind, threshold, delayedProxy, duplicateAnnouncement);
    let persistedVault = {
        ...state,
        networkData: {
            [FINAL_PAYLOAD.genesisHash]: {
                proxyRelationships: state.proxyRelationships,
                pendingAnnouncements: state.pendingAnnouncements,
                pendingOperations: state.pendingOperations,
                pureProxyMetas: state.pureProxyMetas,
                multisigCallDataCache: state.multisigCallDataCache,
                announcementCallDataCache: state.announcementCallDataCache,
            },
        },
    };
    const adapter = {
        isHardware: signerKind !== 'software',
        signerKind,
        signingTimeoutMs: 1_000,
        signPayload: vi.fn(),
        signRaw: vi.fn(),
    };
    const updateTxOperation = vi.fn(async () => undefined);
    const session = { key: sessionKey };
    const ctx = {
        requireInitialized: vi.fn(),
        vault: {
            requireUnlockedState: vi.fn(() => state),
            unlockSession: session,
            requireUnlockSession: vi.fn(() => session),
            patchAndPersistVault: vi.fn(async (mutate) => {
                const result = mutate(persistedVault);
                persistedVault = result.patched;
                return result.result;
            }),
        },
        verifyAuthForTransaction: vi.fn(async () => undefined),
        createAdapterFromUnlockedState: vi.fn(() => adapter),
        createTxOperation: vi.fn(async () => ({ operationId: 'operation-1' })),
        updateTxOperation,
        markMultisigOpRemoved: vi.fn(),
        permissionCoordinator: { mutate: vi.fn() },
        ensurePendingReconcileAlarm: vi.fn(),
        reconcileActivePending: vi.fn(async () => undefined),
    } as unknown as ControllerContext;
    return { adapter, ctx, updateTxOperation, state, getPersistedVault: () => persistedVault };
}

function makeChain(accountData: { free: bigint; reserved: bigint; frozen: bigint }) {
    const approveCallData = new Uint8Array([31, 3]);
    return {
        approveCallData,
        specVersion: 1,
        transactionVersion: 1,
        genesisHash: FINAL_PAYLOAD.genesisHash,
        request: vi.fn(async (method: string, args: unknown[]) => {
            if (method === 'chain_getBlockHash')
                return args[0] === 0 ? FINAL_PAYLOAD.genesisHash : FINAL_PAYLOAD.blockHash;
            if (method === 'chain_getFinalizedHead') return FINAL_PAYLOAD.blockHash;
            if (method === 'state_getRuntimeVersion') return { specVersion: 1, transactionVersion: 1 };
            return '0x0102';
        }),
        decodeCall: vi.fn(() => ({ palletName: 'Balances', methodName: 'transfer_keep_alive', args: {} })),
        runtimeCall: vi.fn(async () => ({ weight: { ref_time: 1n, proof_size: 1n }, class: { type: 'Normal' } })),
        decodeRuntimeCallResult: vi.fn(() => ({
            weight: { ref_time: 10n, proof_size: 10n },
            class: { type: 'Normal' },
        })),
        assembleSignedExtrinsic: vi.fn(async () => ({ signedTxBytes: new Uint8Array([8, 132]), txHash: '0xtx' })),
        // This funding fixture is an opaque non-transfer call; final approval still validates its hash/timepoint.
        decodeCallRecursive: vi.fn(() => ({ palletName: 'System', methodName: 'remark', args: {} })),
        buildCall: vi.fn((_pallet: string, method: string) =>
            method === 'approve_as_multi' ? approveCallData : new Uint8Array([5, 0]),
        ),
        getConstant: vi.fn((_pallet: string, name: string) => {
            if (name === 'BlockWeights')
                return { per_class: { normal: { max_extrinsic: { ref_time: 100n, proof_size: 100n } } } };
            if (name === 'BlockLength') return { normal: 1000 };
            if (name === 'ExistentialDeposit') return 10n;
            if (name === 'DepositBase') return 100n;
            if (name === 'DepositFactor') return 20n;
            if (name === 'AnnouncementDepositBase') return 40n;
            if (name === 'AnnouncementDepositFactor') return 10n;
            throw new Error(`Unexpected constant ${name}`);
        }),
        getStorage: vi.fn(async (pallet: string): Promise<unknown> =>
            pallet === 'Proxy'
                ? undefined
                : pallet === 'Multisig'
                  ? { when: { height: 7, index: 2 }, depositor: SIGNATORY, deposit: 0n }
                  : {
                        nonce: 3,
                        consumers: 0,
                        providers: 1,
                        sufficients: 0,
                        data: accountData,
                    },
        ),
        getFeeEstimate: vi.fn(async () => 5n),
        getSignerPayload: vi.fn(async () => ({ payload: FINAL_PAYLOAD })),
        getPaymentInfo: vi.fn(async () => ({ weight: { refTime: 1n, proofSize: 1n } })),
    };
}

async function runCapturedPreSign(chain: ReturnType<typeof makeChain>) {
    const args = signAndSendExtrinsicMock.mock.calls.at(-1)!;
    const options = args[6] as SignAndSendOptions | undefined;
    await options?.preSignCheck?.({
        chain: chain as never,
        payload: FINAL_PAYLOAD,
        request: { id: 1, ...FINAL_PAYLOAD },
    });
}

describe('multisig funding pre-sign enforcement', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        getLocalStorageValueMock.mockResolvedValue(null);
        fetchBalancesMock.mockResolvedValue({ [MULTISIG]: 0n });
        getProxyFilterDataMock.mockResolvedValue({ specVersion: 1, types: [], filters: [] });
    });

    it.each(['software', 'ledger', 'qr_signer'] as const)(
        'preserves the funding error for the %s signer path',
        async (signerKind) => {
            const { startMultisigOperation } = await import('../multisig');
            const chain = makeChain({ free: 114n, reserved: 0n, frozen: 0n });
            getChainHandleMock.mockResolvedValue(chain);
            signAndSendExtrinsicMock.mockImplementation(async () => {
                await runCapturedPreSign(chain);
                return { txHash: '0xtx' };
            });
            const { ctx, updateTxOperation } = makeContext(signerKind);

            await startMultisigOperation(ctx, {
                multisigAddress: MULTISIG,
                signatoryAddress: SIGNATORY,
                operationType: 'raw',
                params: { callDataHex: '0x0500' },
                password: signerKind === 'software' ? 'StrongPass123!' : undefined,
            });

            await vi.waitFor(() => {
                expect(updateTxOperation).toHaveBeenCalledWith(
                    'operation-1',
                    expect.objectContaining({
                        phase: 'error',
                        error: MULTISIG_FUNDING_ERROR_MESSAGES.insufficientFeeAndDeposit,
                    }),
                );
            });
            expect(chain.getFeeEstimate).toHaveBeenCalledWith(FINAL_PAYLOAD);
            expect(chain.getStorage).toHaveBeenCalledWith('System', 'Account', [SIGNATORY]);
        },
    );

    it('uses fee only for non-final approve and shares call bytes with fee estimation', async () => {
        const { approveMultisigOperation, estimateMultisigActionFee } = await import('../multisig');
        const chain = makeChain({ free: 15n, reserved: 0n, frozen: 0n });
        getChainHandleMock.mockResolvedValue(chain);
        signAndSendExtrinsicMock.mockImplementation(async () => {
            await runCapturedPreSign(chain);
            return { txHash: '0xtx' };
        });
        const { ctx, updateTxOperation } = makeContext('software');

        await estimateMultisigActionFee(ctx, {
            multisigAddress: MULTISIG,
            signatoryAddress: SIGNATORY,
            kind: 'approve',
            callHash: CALL_HASH,
            timepoint: { height: 7, index: 2 },
        });
        await approveMultisigOperation(ctx, {
            multisigAddress: MULTISIG,
            signatoryAddress: SIGNATORY,
            callHash: CALL_HASH,
            timepoint: { height: 7, index: 2 },
            isFinalApproval: false,
            password: 'StrongPass123!',
        });

        await vi.waitFor(() =>
            expect(updateTxOperation).toHaveBeenCalledWith('operation-1', expect.objectContaining({ phase: 'done' })),
        );
        expect(signAndSendExtrinsicMock.mock.calls.at(-1)![2]).toBe(chain.approveCallData);
        expect(chain.getFeeEstimate).toHaveBeenCalledWith(FINAL_PAYLOAD);
    });

    it('estimates final execution with the operation timepoint and the estimated inner weight', async () => {
        const { estimateMultisigActionFee } = await import('../multisig');
        const chain = makeChain({ free: 15n, reserved: 0n, frozen: 0n });
        getChainHandleMock.mockResolvedValue(chain);
        const { ctx } = makeContext('software');

        await estimateMultisigActionFee(ctx, {
            multisigAddress: MULTISIG,
            signatoryAddress: SIGNATORY,
            kind: 'execute',
            callHash: FINAL_CALL_HASH,
            timepoint: { height: 7, index: 2 },
            innerCallHex: '0x0500',
        });

        expect(chain.buildCall).toHaveBeenCalledWith('Multisig', 'as_multi', [
            2,
            [OTHER_SIGNATORY],
            { height: 7, index: 2 },
            new Uint8Array([5, 0]),
            { ref_time: 1n, proof_size: 1n },
        ]);
    });

    it('returns the fee-only funding key for a non-final approval', async () => {
        const { approveMultisigOperation } = await import('../multisig');
        const chain = makeChain({ free: 14n, reserved: 0n, frozen: 0n });
        getChainHandleMock.mockResolvedValue(chain);
        signAndSendExtrinsicMock.mockImplementation(async () => {
            await runCapturedPreSign(chain);
            return { txHash: '0xtx' };
        });
        const { ctx, updateTxOperation } = makeContext('software');

        await approveMultisigOperation(ctx, {
            multisigAddress: MULTISIG,
            signatoryAddress: SIGNATORY,
            callHash: CALL_HASH,
            timepoint: { height: 7, index: 2 },
            isFinalApproval: false,
            password: 'StrongPass123!',
        });

        await vi.waitFor(() =>
            expect(updateTxOperation).toHaveBeenCalledWith(
                'operation-1',
                expect.objectContaining({
                    phase: 'error',
                    error: MULTISIG_FUNDING_ERROR_MESSAGES.insufficientFee,
                }),
            ),
        );
    });

    it('returns the balance-unavailable key and logs before rethrowing a funding error', async () => {
        const { startMultisigOperation } = await import('../multisig');
        const chain = makeChain({ free: 115n, reserved: 0n, frozen: 0n });
        chain.getStorage.mockResolvedValue(undefined as never);
        getChainHandleMock.mockResolvedValue(chain);
        signAndSendExtrinsicMock.mockImplementation(async () => {
            await runCapturedPreSign(chain);
            return { txHash: '0xtx' };
        });
        const { ctx, updateTxOperation } = makeContext('software');

        await startMultisigOperation(ctx, {
            multisigAddress: MULTISIG,
            signatoryAddress: SIGNATORY,
            operationType: 'raw',
            params: { callDataHex: '0x0500' },
            password: 'StrongPass123!',
        });

        await vi.waitFor(() =>
            expect(updateTxOperation).toHaveBeenCalledWith(
                'operation-1',
                expect.objectContaining({
                    phase: 'error',
                    error: MULTISIG_FUNDING_ERROR_MESSAGES.balanceUnavailable,
                }),
            ),
        );
        expect(debugMock).toHaveBeenCalledWith(
            '[multisig]',
            'multisig funding pre-sign check failed',
            expect.anything(),
        );
    });

    it('does not install the funding hook for threshold-one execution', async () => {
        const { startMultisigOperation } = await import('../multisig');
        const chain = makeChain({ free: 0n, reserved: 0n, frozen: 0n });
        getChainHandleMock.mockResolvedValue(chain);
        signAndSendExtrinsicMock.mockResolvedValue({ txHash: '0xtx' });
        const { ctx } = makeContext('software', 1);

        await startMultisigOperation(ctx, {
            multisigAddress: MULTISIG,
            signatoryAddress: SIGNATORY,
            operationType: 'raw',
            params: { callDataHex: '0x0500' },
            password: 'StrongPass123!',
        });

        await vi.waitFor(() => expect(signAndSendExtrinsicMock).toHaveBeenCalled());
        expect(signAndSendExtrinsicMock.mock.calls.at(-1)![6]).toEqual({ time: expect.anything() });
    });

    it('rejects final execution call data that does not match the operation hash before signing', async () => {
        const { approveMultisigOperation } = await import('../multisig');
        getChainHandleMock.mockResolvedValue(makeChain({ free: 15n, reserved: 0n, frozen: 0n }));
        const { ctx } = makeContext('software');

        await expect(
            approveMultisigOperation(ctx, {
                multisigAddress: MULTISIG,
                signatoryAddress: SIGNATORY,
                callHash: CALL_HASH,
                timepoint: { height: 7, index: 2 },
                isFinalApproval: true,
                innerCallHex: FINAL_CALL_HEX,
                password: 'StrongPass123!',
            }),
        ).rejects.toThrow('Call data does not match the operation hash.');
        expect(ctx.createTxOperation).not.toHaveBeenCalled();
        expect(signAndSendExtrinsicMock).not.toHaveBeenCalled();
    });

    describe('a call that would destroy a pure proxy still holding something', () => {
        const givenUp = [{ address: SIGNATORY, taoRao: '7', stakes: [], lendingPositions: 0 }];
        const approval = {
            multisigAddress: MULTISIG,
            signatoryAddress: SIGNATORY,
            callHash: FINAL_CALL_HASH,
            timepoint: { height: 7, index: 2 },
            isFinalApproval: true,
            innerCallHex: FINAL_CALL_HEX,
            password: 'StrongPass123!',
        };
        const proposal = {
            multisigAddress: MULTISIG,
            signatoryAddress: SIGNATORY,
            operationType: 'raw' as const,
            params: { callDataHex: FINAL_CALL_HEX },
            password: 'StrongPass123!',
        };

        const PURE = `0x${'88'.repeat(32)}`;
        const destruction = {
            ...proposal,
            operationType: 'kill_pure_proxy' as const,
            params: {
                pureAddress: PURE,
                spawner: MULTISIG,
                proxyType: 'Any',
                spawnerIndex: 0,
                creationHeight: 5,
                creationExtrinsicIndex: 1,
            },
        };

        function makeOwnerContext() {
            const made = makeContext('software');
            made.state.proxyRelationships.push({
                id: 'pure-1',
                kind: KIND.pure_proxy,
                delegateAddress: MULTISIG,
                realAddress: PURE,
                proxyType: 'Any',
                delay: 0,
                createdAt: '2026-01-01T00:00:00.000Z',
                realPaysFee: false,
            });
            return made;
        }

        it.each(['proposal', 'destruction', 'final approval'])('signs no %s', async (step) => {
            const { approveMultisigOperation, startMultisigOperation } = await import('../multisig');
            getChainHandleMock.mockResolvedValue(makeChain({ free: 500n, reserved: 0n, frozen: 0n }));
            assertNothingLostMock.mockRejectedValue(new Error('has funds'));
            const { ctx } = makeOwnerContext();

            const signing =
                step === 'final approval'
                    ? approveMultisigOperation(ctx, approval)
                    : startMultisigOperation(ctx, step === 'proposal' ? proposal : destruction);
            await expect(signing).rejects.toThrow('has funds');
            expect(ctx.createTxOperation).not.toHaveBeenCalled();
            expect(signAndSendExtrinsicMock).not.toHaveBeenCalled();
        });

        it('hands the guard what the signer gave up', async () => {
            const { approveMultisigOperation, startMultisigOperation } = await import('../multisig');
            getChainHandleMock.mockResolvedValue(makeChain({ free: 500n, reserved: 0n, frozen: 0n }));
            assertNothingLostMock.mockResolvedValue(undefined);
            const { ctx } = makeOwnerContext();

            await startMultisigOperation(ctx, { ...proposal, givenUp });
            await startMultisigOperation(ctx, { ...destruction, givenUp });
            await approveMultisigOperation(ctx, { ...approval, givenUp });
            expect(assertNothingLostMock.mock.calls).toEqual(
                Array(3).fill(['ws://127.0.0.1:9944', FINAL_CALL_HEX, givenUp]),
            );
            // Their sending goes on by itself: it ends here, not in the next test.
            await vi.waitFor(() => expect(signAndSendExtrinsicMock).toHaveBeenCalledTimes(3));
        });
    });

    it('awaits a final approval no longer than another order', async () => {
        const { approveMultisigOperation } = await import('../multisig');
        getChainHandleMock.mockResolvedValue(makeChain({ free: 15n, reserved: 0n, frozen: 0n }));
        const { ctx } = makeContext('software');
        const press = () =>
            approveMultisigOperation(ctx, {
                multisigAddress: MULTISIG,
                signatoryAddress: SIGNATORY,
                callHash: FINAL_CALL_HASH,
                timepoint: { height: 7, index: 2 },
                isFinalApproval: true,
                innerCallHex: FINAL_CALL_HEX,
                password: 'StrongPass123!',
            });
        await expectOwnClock(
            ctx,
            signAndSendExtrinsicMock,
            press,
            `Execute operation · system.remark · ${FINAL_CALL_HASH}`,
        );
    });

    it('blocks final execution when free balance cannot cover the fee', async () => {
        const { approveMultisigOperation } = await import('../multisig');
        const chain = makeChain({ free: 14n, reserved: 0n, frozen: 0n });
        getChainHandleMock.mockResolvedValue(chain);
        signAndSendExtrinsicMock.mockImplementation(async () => {
            await runCapturedPreSign(chain);
            return { txHash: '0xtx' };
        });
        const { ctx, updateTxOperation } = makeContext('software');

        await approveMultisigOperation(ctx, {
            multisigAddress: MULTISIG,
            signatoryAddress: SIGNATORY,
            callHash: FINAL_CALL_HASH,
            timepoint: { height: 7, index: 2 },
            isFinalApproval: true,
            innerCallHex: FINAL_CALL_HEX,
            password: 'StrongPass123!',
        });

        await vi.waitFor(() =>
            expect(updateTxOperation).toHaveBeenCalledWith(
                'operation-1',
                expect.objectContaining({
                    phase: 'error',
                    error: MULTISIG_FUNDING_ERROR_MESSAGES.insufficientFee,
                }),
            ),
        );
        expect(chain.getFeeEstimate).toHaveBeenCalledWith(FINAL_PAYLOAD);
    });

    it('lets final execution proceed when free balance covers the fee without a deposit', async () => {
        const { approveMultisigOperation } = await import('../multisig');
        const chain = makeChain({ free: 15n, reserved: 0n, frozen: 0n });
        getChainHandleMock.mockResolvedValue(chain);
        signAndSendExtrinsicMock.mockImplementation(async () => {
            await runCapturedPreSign(chain);
            return { txHash: '0xtx' };
        });
        const { ctx, updateTxOperation } = makeContext('software');

        await approveMultisigOperation(ctx, {
            multisigAddress: MULTISIG,
            signatoryAddress: SIGNATORY,
            callHash: FINAL_CALL_HASH,
            timepoint: { height: 7, index: 2 },
            isFinalApproval: true,
            innerCallHex: FINAL_CALL_HEX,
            password: 'StrongPass123!',
        });

        await vi.waitFor(() =>
            expect(updateTxOperation).toHaveBeenCalledWith('operation-1', expect.objectContaining({ phase: 'done' })),
        );
        expect(signAndSendExtrinsicMock.mock.calls.at(-1)![6]).toEqual({
            time: expect.anything(),
            preSignCheck: expect.any(Function),
            preSubmitCheck: expect.any(Function),
        });
        expect(updateTxOperation).not.toHaveBeenCalledWith('operation-1', expect.objectContaining({ phase: 'error' }));
    });

    it.each(['software', 'ledger', 'qr_signer'] as const)(
        'preserves the resource-limit error before signing with %s',
        async (signerKind) => {
            const { approveMultisigOperation } = await import('../multisig');
            const chain = makeChain({ free: 1000n, reserved: 0n, frozen: 0n });
            chain.decodeRuntimeCallResult
                .mockReturnValueOnce({
                    weight: { ref_time: 10n, proof_size: 10n },
                    class: { type: 'Normal' },
                })
                .mockReturnValue({
                    weight: { ref_time: 101n, proof_size: 10n },
                    class: { type: 'Normal' },
                });
            getChainHandleMock.mockResolvedValue(chain);
            signAndSendExtrinsicMock.mockImplementation(async () => {
                await runCapturedPreSign(chain);
                return { txHash: '0xtx' };
            });
            const { ctx, updateTxOperation } = makeContext(signerKind);
            await approveMultisigOperation(ctx, {
                multisigAddress: MULTISIG,
                signatoryAddress: SIGNATORY,
                callHash: FINAL_CALL_HASH,
                timepoint: { height: 7, index: 2 },
                isFinalApproval: true,
                innerCallHex: FINAL_CALL_HEX,
                password: 'StrongPass123!',
            });
            await vi.waitFor(() =>
                expect(updateTxOperation).toHaveBeenCalledWith(
                    'operation-1',
                    expect.objectContaining({
                        phase: 'error',
                        error: TX_WEIGHT_ERROR_MESSAGES.exceedsLimit,
                    }),
                ),
            );
            expect(updateTxOperation).not.toHaveBeenCalledWith(
                'operation-1',
                expect.objectContaining({ phase: 'done' }),
            );
        },
    );

    it('stops before the signing engine when the call-weight API fails', async () => {
        const { approveMultisigOperation } = await import('../multisig');
        const chain = makeChain({ free: 1000n, reserved: 0n, frozen: 0n });
        chain.runtimeCall.mockRejectedValue(new Error('RPC unavailable'));
        getChainHandleMock.mockResolvedValue(chain);
        const { ctx } = makeContext('ledger');
        await expect(
            approveMultisigOperation(ctx, {
                multisigAddress: MULTISIG,
                signatoryAddress: SIGNATORY,
                callHash: FINAL_CALL_HASH,
                timepoint: { height: 7, index: 2 },
                isFinalApproval: true,
                innerCallHex: FINAL_CALL_HEX,
            }),
        ).rejects.toThrow(TX_WEIGHT_ERROR_MESSAGES.unavailable);
        expect(ctx.createTxOperation).not.toHaveBeenCalled();
        expect(signAndSendExtrinsicMock).not.toHaveBeenCalled();
    });

    it('checks actual signed bytes against the length cap without changing the pending call', async () => {
        const { approveMultisigOperation } = await import('../multisig');
        const chain = makeChain({ free: 1000n, reserved: 0n, frozen: 0n });
        getChainHandleMock.mockResolvedValue(chain);
        const signedTxBytes = new Uint8Array(1001);
        signAndSendExtrinsicMock.mockImplementation(async () => {
            await runCapturedPreSign(chain);
            const options = signAndSendExtrinsicMock.mock.calls.at(-1)![6] as SignAndSendOptions;
            await options.preSubmitCheck!({
                chain: chain as never,
                payload: FINAL_PAYLOAD,
                request: { id: 1, ...FINAL_PAYLOAD },
                signedTxBytes,
            });
            return { txHash: '0xtx' };
        });
        const { ctx, updateTxOperation } = makeContext('qr_signer');
        await approveMultisigOperation(ctx, {
            multisigAddress: MULTISIG,
            signatoryAddress: SIGNATORY,
            callHash: FINAL_CALL_HASH,
            timepoint: { height: 7, index: 2 },
            isFinalApproval: true,
            innerCallHex: FINAL_CALL_HEX,
        });
        await vi.waitFor(() =>
            expect(updateTxOperation).toHaveBeenCalledWith(
                'operation-1',
                expect.objectContaining({
                    phase: 'error',
                    error: TX_WEIGHT_ERROR_MESSAGES.exceedsLimit,
                }),
            ),
        );
        expect(chain.assembleSignedExtrinsic).toHaveBeenCalledTimes(2); // Quote and pre-sign previews; post-sign uses the actual bytes.
        expect(chain.buildCall).toHaveBeenCalledWith('Multisig', 'as_multi', [
            2,
            [OTHER_SIGNATORY],
            { height: 7, index: 2 },
            new Uint8Array([5, 0]),
            { ref_time: 1n, proof_size: 1n },
        ]);
        expect(signedTxBytes).toEqual(new Uint8Array(1001));
        expect(ctx.markMultisigOpRemoved).not.toHaveBeenCalled();
    });

    it.each(['runtime', 'required weight'] as const)('rejects a changed %s after device signing', async (change) => {
        const { approveMultisigOperation } = await import('../multisig');
        const chain = makeChain({ free: 1000n, reserved: 0n, frozen: 0n });
        getChainHandleMock.mockResolvedValue(chain);
        signAndSendExtrinsicMock.mockImplementation(async () => {
            await runCapturedPreSign(chain);
            if (change === 'runtime') {
                chain.request.mockImplementation(async (method) =>
                    method === 'chain_getBlockHash'
                        ? FINAL_PAYLOAD.blockHash
                        : { specVersion: 2, transactionVersion: 1 },
                );
            } else {
                chain.runtimeCall.mockResolvedValue({
                    weight: { ref_time: 2n, proof_size: 1n },
                    class: { type: 'Normal' },
                });
            }
            const options = signAndSendExtrinsicMock.mock.calls.at(-1)![6] as SignAndSendOptions;
            await options.preSubmitCheck!({
                chain: chain as never,
                payload: FINAL_PAYLOAD,
                request: { id: 1, ...FINAL_PAYLOAD },
                signedTxBytes: new Uint8Array([8, 132]),
            });
            return { txHash: '0xtx' };
        });
        const { ctx, updateTxOperation } = makeContext('qr_signer');
        await approveMultisigOperation(ctx, {
            multisigAddress: MULTISIG,
            signatoryAddress: SIGNATORY,
            callHash: FINAL_CALL_HASH,
            timepoint: { height: 7, index: 2 },
            isFinalApproval: true,
            innerCallHex: FINAL_CALL_HEX,
        });
        await vi.waitFor(() =>
            expect(updateTxOperation).toHaveBeenCalledWith(
                'operation-1',
                expect.objectContaining({
                    phase: 'error',
                    error: TX_WEIGHT_ERROR_MESSAGES.changed,
                }),
            ),
        );
        expect(updateTxOperation).not.toHaveBeenCalledWith('operation-1', expect.objectContaining({ phase: 'done' }));
    });

    it('does not block a threshold-greater-than-one preliminary approval on a future announcement deposit', async () => {
        const { startMultisigOperation } = await import('../multisig');
        const chain = makeChain({ free: 1_000n, reserved: 0n, frozen: 0n });
        getChainHandleMock.mockResolvedValue(chain);
        signAndSendExtrinsicMock.mockResolvedValue({ txHash: '0xtx' });
        const { ctx, updateTxOperation } = makeContext('software', 2, true);

        await startMultisigOperation(ctx, {
            multisigAddress: MULTISIG,
            signatoryAddress: SIGNATORY,
            operationType: 'raw',
            params: { callDataHex: '0x0500' },
            viaPureProxy: `0x${'77'.repeat(32)}`,
            password: 'StrongPass123!',
        });

        await vi.waitFor(() =>
            expect(updateTxOperation).toHaveBeenCalledWith('operation-1', expect.objectContaining({ phase: 'done' })),
        );
        expect(fetchBalancesMock).not.toHaveBeenCalled();
    });

    it('preserves the delayed-proxy balance gate for threshold-one execution', async () => {
        const { startMultisigOperation } = await import('../multisig');
        const chain = makeChain({ free: 1_000n, reserved: 0n, frozen: 0n });
        getChainHandleMock.mockResolvedValue(chain);
        const { ctx } = makeContext('software', 1, true);

        await expect(
            startMultisigOperation(ctx, {
                multisigAddress: MULTISIG,
                signatoryAddress: SIGNATORY,
                operationType: 'raw',
                params: { callDataHex: '0x0500' },
                viaPureProxy: `0x${'77'.repeat(32)}`,
                password: 'StrongPass123!',
            }),
        ).rejects.toThrow('insufficient free balance for the announcement deposit');
    });

    it('asks a second announcement only for what it adds to the deposit', async () => {
        const { startMultisigOperation } = await import('../multisig');
        const chain = makeChain({ free: 1_000n, reserved: 0n, frozen: 0n });
        const read = chain.getStorage.getMockImplementation()!;
        chain.getStorage.mockImplementation(async (pallet: string) =>
            pallet === 'Proxy' ? [[{ real: 'x', call_hash: '0x1', height: 1 }], 50n] : read(pallet),
        );
        getChainHandleMock.mockResolvedValue(chain);
        signAndSendExtrinsicMock.mockResolvedValue({ txHash: '0xtx' });
        const operation = {
            multisigAddress: MULTISIG,
            signatoryAddress: SIGNATORY,
            operationType: 'raw' as const,
            params: { callDataHex: '0x0500' },
            viaPureProxy: `0x${'77'.repeat(32)}`,
            password: 'StrongPass123!',
        };

        fetchBalancesMock.mockResolvedValue({ [MULTISIG]: 9n });
        await expect(startMultisigOperation(makeContext('software', 1, true).ctx, operation)).rejects.toThrow(
            'announcement deposit',
        );
        fetchBalancesMock.mockResolvedValue({ [MULTISIG]: 10n });
        await expect(startMultisigOperation(makeContext('software', 1, true).ctx, operation)).resolves.toEqual({
            operationId: 'operation-1',
        });
    });

    describe('of its relations for one account, acts through one the chain accepts', () => {
        const REAL = `0x${'77'.repeat(32)}`;
        const relation = (proxyType: string, delay: number) => ({
            id: `${proxyType}:${delay}`,
            kind: KIND.pure_proxy,
            delegateAddress: MULTISIG,
            realAddress: REAL,
            proxyType,
            delay,
            createdAt: '2026-01-01T00:00:00.000Z',
            realPaysFee: false,
        });
        const run = async (
            relations: ReturnType<typeof relation>[],
            operationType: 'raw' | 'kill_pure_proxy' | 'add_proxy_type',
            params: Record<string, unknown>,
        ) => {
            const { startMultisigOperation } = await import('../multisig');
            const chain = makeChain({ free: 1_000n, reserved: 0n, frozen: 0n });
            chain.decodeCallRecursive.mockReturnValue({
                palletName: 'SubtensorModule',
                methodName: 'add_stake_limit',
                args: {},
            } as never);
            getChainHandleMock.mockResolvedValue(chain);
            signAndSendExtrinsicMock.mockResolvedValue({ txHash: '0xtx' });
            const { ctx } = makeContext('software');
            ctx.vault.requireUnlockedState().proxyRelationships = relations as never;
            await startMultisigOperation(ctx, {
                multisigAddress: MULTISIG,
                signatoryAddress: SIGNATORY,
                operationType,
                params,
                viaPureProxy: REAL,
                password: 'StrongPass123!',
            });
            await vi.waitFor(() => expect(signAndSendExtrinsicMock).toHaveBeenCalled());
            const wrapper = chain.buildCall.mock.calls.find(
                ([, method]) => method === 'proxy' || method === 'announce',
            );
            return wrapper as unknown as [string, string, unknown[]];
        };

        beforeEach(() => {
            getProxyFilterDataMock.mockResolvedValue({
                specVersion: 1,
                types: [],
                filters: [
                    {
                        proxyType: 'Staking',
                        mode: 'Allow',
                        calls: [{ palletName: 'subtensorModule', callName: 'addStakeLimit' }],
                    },
                    { proxyType: 'Transfer', mode: 'Allow', calls: [{ palletName: 'balances', callName: '*' }] },
                ],
            });
        });

        it('announces a destruction through its delayed Any, never through an immediate narrower type', async () => {
            const kill = { pureAddress: REAL, spawner: SIGNATORY, proxyType: 'Any' };
            const [, method] = await run([relation('Staking', 0), relation('Any', 100)], 'kill_pure_proxy', {
                ...kill,
                spawnerIndex: 0,
                creationHeight: 1,
                creationExtrinsicIndex: 1,
            });
            expect(method).toBe('announce');
        });

        it('stakes at once through the type that may stake', async () => {
            const relations = [relation('Any', 100), relation('Transfer', 0), relation('Staking', 0)];
            const [, method, args] = await run(relations, 'raw', { callDataHex: '0x0500' });
            expect(method).toBe('proxy');
            expect(args[1]).toBe('Staking');
        });

        it('signs nothing the chain would refuse once every signatory approved', async () => {
            await expect(run([relation('Transfer', 0)], 'raw', { callDataHex: '0x0500' })).rejects.toThrow(
                'Proxy type "Transfer" is not allowed',
            );
            const type = { delegateAddress: SIGNATORY, proxyType: 'Staking', delay: 0 };
            await expect(run([relation('Staking', 0)], 'add_proxy_type', type)).rejects.toThrow('"Staking"');
            expect(signAndSendExtrinsicMock).not.toHaveBeenCalled();
        });
    });

    it('preserves delayed-proxy relationship validation', async () => {
        const { startMultisigOperation } = await import('../multisig');
        const { ctx } = makeContext('software');

        await expect(
            startMultisigOperation(ctx, {
                multisigAddress: MULTISIG,
                signatoryAddress: SIGNATORY,
                operationType: 'raw',
                params: { callDataHex: '0x0500' },
                viaPureProxy: `0x${'77'.repeat(32)}`,
                password: 'StrongPass123!',
            }),
        ).rejects.toThrow('Proxy relationship not found');
    });

    it('preserves delayed-proxy duplicate-announcement validation', async () => {
        const { startMultisigOperation } = await import('../multisig');
        const chain = makeChain({ free: 1_000n, reserved: 0n, frozen: 0n });
        getChainHandleMock.mockResolvedValue(chain);
        const { ctx } = makeContext('software', 2, true, true);

        await expect(
            startMultisigOperation(ctx, {
                multisigAddress: MULTISIG,
                signatoryAddress: SIGNATORY,
                operationType: 'raw',
                params: { callDataHex: '0x0500' },
                viaPureProxy: `0x${'77'.repeat(32)}`,
                password: 'StrongPass123!',
            }),
        ).rejects.toThrow('An identical pending announcement already exists');
    });
});

describe('multisig metadata proxy event cache sync', () => {
    beforeEach(() => vi.clearAllMocks());

    it.each(['Any', 'Staking'])('adds and removes the %s relationship through final approval', async (proxyType) => {
        const { approveMultisigOperation } = await import('../multisig');
        const chain = makeChain({ free: 1000n, reserved: 0n, frozen: 0n });
        getChainHandleMock.mockResolvedValue(chain);
        const { ctx, updateTxOperation, getPersistedVault } = makeContext('software');
        const payload = {
            multisigAddress: MULTISIG,
            signatoryAddress: SIGNATORY,
            callHash: FINAL_CALL_HASH,
            timepoint: { height: 7, index: 2 },
            isFinalApproval: true,
            innerCallHex: FINAL_CALL_HEX,
            password: 'StrongPass123!',
        };
        for (const method of ['ProxyAdded', 'ProxyRemoved']) {
            updateTxOperation.mockClear();
            signAndSendExtrinsicMock.mockResolvedValue({
                txHash: '0xtx',
                events: [
                    { event: { section: 'balances', method: 'Transfer', data: {} } },
                    {
                        event: {
                            section: 'proxy',
                            method,
                            data: {
                                delegator: encodeAddress(hexToU8a(MULTISIG), BITTENSOR_SS58_PREFIX),
                                delegatee: SIGNATORY,
                                proxy_type: { type: proxyType },
                                delay: 10,
                            },
                        },
                    },
                ],
            });
            await approveMultisigOperation(ctx, payload);
            await vi.waitFor(() =>
                expect(updateTxOperation).toHaveBeenCalledWith(
                    'operation-1',
                    expect.objectContaining({ phase: 'done' }),
                ),
            );
            const relationships = getPersistedVault().networkData[FINAL_PAYLOAD.genesisHash].proxyRelationships;
            if (method === 'ProxyAdded') {
                expect(relationships).toEqual([
                    expect.objectContaining({
                        realAddress: encodeAddress(hexToU8a(MULTISIG), BITTENSOR_SS58_PREFIX),
                        delegateAddress: SIGNATORY,
                        proxyType,
                        delay: 10,
                    }),
                ]);
            } else {
                expect(relationships).toEqual([]);
            }
        }
    });
});

describe('multisig delayed announcement recovery', () => {
    const pureBytes = new Uint8Array(32).fill(0x77);
    const pureAddress = encodeAddress(pureBytes, BITTENSOR_SS58_PREFIX);
    const announceHex = `0x100600${Buffer.from(pureBytes).toString('hex')}${FINAL_CALL_HASH.slice(2)}`;
    const announceHash = blake2AsHex(hexToU8a(announceHex), 256);

    beforeEach(() => {
        vi.clearAllMocks();
        initChainUtilsFromMetadata({ getPalletIndex: (name: string) => (name === 'Proxy' ? 0x10 : -1) } as never);
    });

    function recoveryContext() {
        const context = makeContext('software', 2, true);
        context.state.proxyRelationships[0].realAddress = pureAddress;
        context.state.accounts.push({
            id: 'pure',
            label: 'Pure',
            address: pureAddress,
            createdAt: '',
            signer: { kind: KIND.pure_proxy },
        });
        context.state.multisigCallDataCache[`${MULTISIG}:${FINAL_CALL_HASH}`] = FINAL_CALL_HEX;
        return context;
    }

    async function approveRecovered(ctx: ControllerContext, isFinalApproval = true) {
        const { approveMultisigOperation, startMultisigOperation } = await import('../multisig');
        if (!isFinalApproval) {
            await startMultisigOperation(ctx, {
                multisigAddress: MULTISIG,
                signatoryAddress: SIGNATORY,
                operationType: 'raw',
                params: { callDataHex: announceHex },
                password: 'StrongPass123!',
            });
            return;
        }
        await approveMultisigOperation(ctx, {
            multisigAddress: MULTISIG,
            signatoryAddress: SIGNATORY,
            callHash: announceHash,
            timepoint: { height: 7, index: 2 },
            isFinalApproval,
            innerCallHex: announceHex,
            password: 'StrongPass123!',
        });
    }

    it('keeps an announced call, and the account that it is to destroy until it does', async () => {
        const chain = makeChain({ free: 1000n, reserved: 0n, frozen: 0n });
        chain.buildCall.mockImplementation((_pallet, method) =>
            method === 'announce' ? new Uint8Array(hexToU8a(announceHex)) : new Uint8Array([5, 0]),
        );
        chain.decodeCall.mockImplementation((hex?: string) => ({
            palletName: 'Proxy',
            methodName: hex === announceHex ? 'announce' : 'kill_pure',
            args: {},
        }));
        getChainHandleMock.mockResolvedValue(chain);
        signAndSendExtrinsicMock.mockResolvedValue({ txHash: '0xtx', events: [] });
        const { ctx, updateTxOperation, getPersistedVault } = recoveryContext();
        await approveRecovered(ctx);
        await vi.waitFor(() =>
            expect(updateTxOperation).toHaveBeenCalledWith('operation-1', expect.objectContaining({ phase: 'done' })),
        );
        const announcements = getPersistedVault().networkData[FINAL_PAYLOAD.genesisHash].pendingAnnouncements;
        expect(announcements).toHaveLength(1);
        expect(announcements[0]).toMatchObject({ realAddress: pureAddress, callDataHex: FINAL_CALL_HEX });
        expect(ctx.permissionCoordinator!.mutate).not.toHaveBeenCalled();
        expect(getPersistedVault().accounts.some((account) => account.address === pureAddress)).toBe(true);
    });

    it.each([false, true])(
        'does not remove the account when final approval is %s and dispatch fails or stays pending',
        async (isFinalApproval) => {
            const chain = makeChain({ free: 1000n, reserved: 0n, frozen: 0n });
            chain.decodeCall.mockReturnValue({ palletName: 'Proxy', methodName: 'announce', args: {} });
            chain.buildCall.mockImplementation((_pallet, method) =>
                method === 'announce' ? new Uint8Array(hexToU8a(announceHex)) : new Uint8Array([5, 0]),
            );
            getChainHandleMock.mockResolvedValue(chain);
            if (isFinalApproval) signAndSendExtrinsicMock.mockRejectedValue(new Error('execution rejected'));
            else signAndSendExtrinsicMock.mockResolvedValue({ txHash: '0xtx', events: [] });
            const { ctx, updateTxOperation, getPersistedVault } = recoveryContext();
            await approveRecovered(ctx, isFinalApproval);
            await vi.waitFor(() =>
                expect(updateTxOperation).toHaveBeenCalledWith(
                    'operation-1',
                    expect.objectContaining({ phase: isFinalApproval ? 'error' : 'done' }),
                ),
            );
            expect(signAndSendExtrinsicMock).toHaveBeenCalledTimes(1);
            expect(getPersistedVault().networkData[FINAL_PAYLOAD.genesisHash].pendingAnnouncements).toEqual([]);
            expect(ctx.permissionCoordinator!.mutate).not.toHaveBeenCalled();
            expect(getPersistedVault().accounts.some((account) => account.address === pureAddress)).toBe(true);
        },
    );
});
