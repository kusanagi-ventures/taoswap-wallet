/**
 * Unit tests for multisig-critical (src/background/controller/__tests__/multisig-critical.test.ts).
 */
import { webcrypto } from 'node:crypto';
import { describe, expect, it, vi, beforeEach, beforeAll } from 'vitest';
import { blake2AsU8a } from '@polkadot/util-crypto';
import { hexToU8a, u8aToHex } from '@polkadot/util';
import { verifyDispatchOutcome } from '../../signing';
import type { InclusionEvent } from '../../chain';
import { WalletController } from '..';
import {
    buildInnerCallHex,
    cacheMultisigCallData,
    cacheCallData,
    getCachedCallData,
    getAllMultisigPendingOps,
    migrateMultisigCallCacheToVault,
    reconcileCallDataShadow,
    pruneCallDataShadow,
    extractProxyEventsFromResult,
    estimateInnerMaxWeight,
} from '../multisig';
import type { ControllerContext } from '../context';
import type { ChainHandle } from '../../chain';
import { decodeStakingCall, hexToBytes, initChainUtilsFromMetadata } from '../../chain-utils';
import { KIND, type VaultUnlockedState } from '../../../shared/types';
import { STORAGE_KEYS } from '../../../shared/constants';

if (!globalThis.crypto) {
    Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

let testSessionKey: CryptoKey;

beforeAll(async () => {
    testSessionKey = (await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
        'encrypt',
        'decrypt',
    ])) as CryptoKey;
    const palletIndices: Record<string, number> = {
        Balances: 0x05,
        SubtensorModule: 0x07,
        Utility: 0x0b,
        Proxy: 0x10,
        MevShield: 0x1e,
    };
    initChainUtilsFromMetadata({ getPalletIndex: (name: string) => palletIndices[name] ?? -1 } as never);
});

vi.mock('../../../platform/browser', () => ({
    webext: {
        storage: {
            local: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
            session: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
        },
        alarms: { create: vi.fn(), clear: vi.fn() },
        windows: { create: vi.fn() },
        runtime: { getURL: vi.fn(), onConnect: { addListener: vi.fn() } },
    },
}));

vi.mock('../../../platform/alarms', () => ({
    scheduleAlarm: vi.fn(async () => undefined),
    clearAlarm: vi.fn(async () => undefined),
}));

vi.mock('../../multisig-service', () => ({
    getOtherSignatories: vi.fn(() => []),
    getPendingMultisigOps: vi.fn(async () => []),
    getMultisigDepositInfo: vi.fn(async () => ({ depositBase: '0', depositFactor: '0' })),
    calculateMultisigDeposit: vi.fn(() => '0'),
    estimateMultisigFee: vi.fn(async () => ({ partialFeeRao: '0' })),
}));

// The opening block is read by its own module (multisig-block-call.test.ts): none read here.
vi.mock('../../multisig-block-call', () => ({
    findOperationCallInBlock: vi.fn(async () => null),
}));

vi.mock('../../chain', () => ({
    getChainHandle: vi.fn(async () => ({
        decodeCall: vi.fn(() => ({ palletName: 'unknown', methodName: 'unknown', args: {} })),
        buildCall: vi.fn(() => new Uint8Array([0])),
        buildBatchAll: vi.fn(() => new Uint8Array([0])),
        getConstant: vi.fn(() => 0n),
        getStorage: vi.fn(async () => ({ data: { free: 0n } })),
        getSignerPayload: vi.fn(async () => ({ payload: {} })),
        getFeeEstimate: vi.fn(async () => 0n),
    })),
}));

vi.mock('../../../platform/windows', () => ({
    openApprovalWindow: vi.fn(async () => 1),
    focusApprovalWindow: vi.fn(async () => true),
    closeApprovalWindow: vi.fn(async () => undefined),
}));

const storageMock: Record<string, unknown> = {};
vi.mock('../../../platform/storage', () => ({
    getLocalStorageValue: vi.fn(async (key: string) => storageMock[key] ?? null),
    setLocalStorageValue: vi.fn(async (key: string, value: unknown) => {
        storageMock[key] = value;
    }),
    removeLocalStorageValue: vi.fn(async (key: string) => {
        delete storageMock[key];
    }),
    getSessionStorageValue: vi.fn(async () => null),
    setSessionStorageValue: vi.fn(async () => undefined),
    setSessionStorageValues: vi.fn(async () => undefined),
    clearSessionStorage: vi.fn(async () => undefined),
}));

// ── estimateInnerMaxWeight ─────────────────────────────────────────

describe('estimateInnerMaxWeight', () => {
    const innerCallData = new Uint8Array([5, 0]);
    const blockHash = `0x${'33'.repeat(32)}`;

    function makeChain(overrides?: Partial<ChainHandle>): ChainHandle {
        return {
            specVersion: 486,
            transactionVersion: 1,
            request: vi.fn(async (method: string) =>
                method === 'chain_getBlockHash' ? blockHash : { specVersion: 486, transactionVersion: 1 },
            ),
            decodeCall: vi.fn(() => ({ palletName: 'Balances', methodName: 'transfer_keep_alive', args: {} })),
            buildCall: vi.fn(() => innerCallData),
            runtimeCall: vi.fn(async () => ({
                partial_fee: 124560n,
                class: { type: 'Normal' },
                weight: { ref_time: 793661000n, proof_size: 9753n },
            })),
            getSignerPayload: vi.fn(),
            ...overrides,
        } as unknown as ChainHandle;
    }

    it('returns the exact runtime call weight, without fee conversion or headroom', async () => {
        const chain = makeChain();
        expect(await estimateInnerMaxWeight(chain, innerCallData)).toEqual({ refTime: 793661000n, proofSize: 9753n });
        expect(chain.getSignerPayload).not.toHaveBeenCalled();
    });

    it('queries the complete inner call at the verified block', async () => {
        const chain = makeChain();
        await estimateInnerMaxWeight(chain, innerCallData);
        expect(chain.runtimeCall).toHaveBeenCalledWith(
            'TransactionPaymentCallApi',
            'query_call_info',
            [{ type: 'Balances', value: { type: 'transfer_keep_alive', value: {} } }, innerCallData.length],
            blockHash,
        );
    });

    it('stops when the runtime API is unavailable instead of guessing a fallback', async () => {
        const chain = makeChain({
            runtimeCall: vi.fn(async () => {
                throw new Error('API unavailable');
            }),
        });
        await expect(estimateInnerMaxWeight(chain, innerCallData)).rejects.toThrow('tx:weight.unavailable');
    });
});

// ── verifyDispatchOutcome ──────────────────────────────────────

describe('verifyDispatchOutcome', () => {
    const fakeChain = {
        decodeModuleError: vi.fn(),
    } as unknown as ChainHandle;

    function verify(events: InclusionEvent[] = []) {
        return verifyDispatchOutcome(
            events.map((event) => ({ ...event, phase: { isApplyExtrinsic: true, asApplyExtrinsic: 0 } })),
            0,
            {
                palletName: 'Multisig',
                methodName: 'as_multi',
                args: {},
                innerCalls: [{ palletName: 'Balances', methodName: 'transfer_keep_alive', args: {} }],
            },
            fakeChain,
        );
    }

    it('does not claim success when no events present', () => {
        expect(verify(undefined)).toEqual({ outcome: 'unknown' });
    });

    it('does not claim success when events list is empty', () => {
        expect(verify([])).toEqual({ outcome: 'unknown' });
    });

    it('does not claim success when MultisigExecuted result is Ok', () => {
        const events = [
            {
                event: {
                    section: 'multisig',
                    method: 'MultisigExecuted',
                    data: { result: { type: 'Ok' }, length: 1 },
                },
            },
        ];
        expect(verify(events)).toEqual({ outcome: 'unknown' });
    });

    it('returns decoded error when MultisigExecuted has module Err', () => {
        (fakeChain.decodeModuleError as ReturnType<typeof vi.fn>).mockReturnValueOnce(
            'SubtensorModule.NotEnoughBalanceToStake',
        );

        const events = [
            {
                event: {
                    section: 'multisig',
                    method: 'MultisigExecuted',
                    data: {
                        result: {
                            type: 'Err',
                            value: { type: 'Module', value: { index: 7, error: new Uint8Array([2, 0, 0, 0]) } },
                        },
                        length: 1,
                    },
                },
            },
        ];

        const result = verify(events);
        expect(result.outcome).toBe('failure');
        expect(result.error).toBe('SubtensorModule.NotEnoughBalanceToStake');
        expect(fakeChain.decodeModuleError).toHaveBeenCalledWith(2, 7);
    });

    it('resolves PAPI nested enum Module error without calling decodeModuleError', () => {
        (fakeChain.decodeModuleError as ReturnType<typeof vi.fn>).mockClear();

        const events = [
            {
                event: {
                    section: 'multisig',
                    method: 'MultisigExecuted',
                    data: {
                        result: {
                            type: 'Err',
                            value: {
                                type: 'Module',
                                value: { type: 'SubtensorModule', value: { type: 'NotEnoughStake' } },
                            },
                        },
                        length: 1,
                    },
                },
            },
        ];

        const result = verify(events);
        expect(result.outcome).toBe('failure');
        expect(result.error).toBe('SubtensorModule.NotEnoughStake');
        expect(fakeChain.decodeModuleError).not.toHaveBeenCalled();
    });

    it('returns fallback when decodeModuleError throws', () => {
        (fakeChain.decodeModuleError as ReturnType<typeof vi.fn>).mockImplementationOnce(() => {
            throw new Error('Unknown error index');
        });

        const events = [
            {
                event: {
                    section: 'multisig',
                    method: 'MultisigExecuted',
                    data: {
                        result: {
                            type: 'Err',
                            value: { type: 'Module', value: { index: 0, error: new Uint8Array([0]) } },
                        },
                        length: 1,
                    },
                },
            },
        ];

        expect(verify(events)).toEqual({
            outcome: 'failure',
            error: 'Inner call dispatch failed (unknown module error).',
        });
    });

    it('returns Token error for Token dispatch error', () => {
        const events = [
            {
                event: {
                    section: 'multisig',
                    method: 'MultisigExecuted',
                    data: {
                        result: {
                            type: 'Err',
                            value: { type: 'Token', value: { type: 'FundsUnavailable' } },
                        },
                        length: 1,
                    },
                },
            },
        ];

        expect(verify(events)).toEqual({
            outcome: 'failure',
            error: 'Token.FundsUnavailable: insufficient or locked funds.',
        });
    });

    it('returns BadOrigin error', () => {
        const events = [
            {
                event: {
                    section: 'multisig',
                    method: 'MultisigExecuted',
                    data: {
                        result: { type: 'Err', value: { type: 'BadOrigin' } },
                        length: 1,
                    },
                },
            },
        ];

        expect(verify(events)).toEqual({
            outcome: 'failure',
            error: 'BadOrigin: the call origin is not authorized for this operation.',
        });
    });

    it('returns Arithmetic error', () => {
        const events = [
            {
                event: {
                    section: 'multisig',
                    method: 'MultisigExecuted',
                    data: {
                        result: {
                            type: 'Err',
                            value: { type: 'Arithmetic', value: { type: 'Overflow' } },
                        },
                        length: 1,
                    },
                },
            },
        ];

        expect(verify(events)).toEqual({
            outcome: 'failure',
            error: 'Arithmetic.Overflow: numeric overflow or underflow.',
        });
    });

    it('uses type name for unknown error variant', () => {
        const events = [
            {
                event: {
                    section: 'multisig',
                    method: 'MultisigExecuted',
                    data: {
                        result: {
                            type: 'Err',
                            value: { type: 'Unavailable' },
                        },
                        length: 1,
                    },
                },
            },
        ];

        expect(verify(events)).toEqual({ outcome: 'failure', error: 'Inner call failed: Unavailable' });
    });

    it('requires multisig execution evidence despite unrelated successful events', () => {
        const events = [
            {
                event: {
                    section: 'system',
                    method: 'ExtrinsicSuccess',
                    data: { length: 0 },
                },
            },
            {
                event: {
                    section: 'balances',
                    method: 'Transfer',
                    data: { length: 3 },
                },
            },
        ];
        expect(verify(events)).toEqual({ outcome: 'unknown' });
    });

    it('reads result from last data field when .result is missing', () => {
        (fakeChain.decodeModuleError as ReturnType<typeof vi.fn>).mockReturnValueOnce('Balances.InsufficientBalance');

        const data = Object.assign(
            {
                0: 'who',
                1: 'timepoint',
                2: 'multisig',
                3: { type: 'Err', value: { type: 'Module', value: { index: 5, error: new Uint8Array([1, 0, 0, 0]) } } },
            },
            { length: 4 },
        );
        const events = [
            {
                event: { section: 'multisig', method: 'MultisigExecuted', data },
            },
        ];

        const result = verify(events);
        expect(result.outcome).toBe('failure');
        expect(result.error).toBe('Balances.InsufficientBalance');
    });
});

// ── Multisig call data cache ───────────────────────────────────────

describe('multisig call data cache', () => {
    const MULTISIG_ADDR = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
    const INNER_CALL_HEX = '0x0702d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d010000ca9a3b00000000';
    const GENESIS_HASH = '0x00';

    let mockCtx: ControllerContext;
    let inMemoryCache: Record<string, string>;

    function makeMockCtx(): ControllerContext {
        inMemoryCache = {};
        const mockVault: Record<string, unknown> = {
            networkData: {
                [GENESIS_HASH]: {
                    proxyRelationships: [],
                    pendingAnnouncements: [],
                    pendingOperations: [],
                    pureProxyMetas: [],
                    multisigCallDataCache: inMemoryCache,
                },
            },
            settings: { network: { genesisHash: GENESIS_HASH } },
        };
        return {
            vault: {
                unlockedState: {
                    multisigCallDataCache: inMemoryCache,
                    settings: { network: { genesisHash: GENESIS_HASH } },
                } as unknown as VaultUnlockedState,
                requireUnlockedState: () =>
                    ({
                        multisigCallDataCache: inMemoryCache,
                        settings: { network: { genesisHash: GENESIS_HASH } },
                    }) as unknown as VaultUnlockedState,
                requireUnlockSession: () => ({ key: testSessionKey, salt: new Uint8Array(16), iterations: 600_000 }),
                patchAndPersistVault: vi.fn(async (patchFn: (v: unknown) => { patched: unknown; result: unknown }) => {
                    const { patched } = await patchFn(mockVault);
                    const nd = (patched as Record<string, Record<string, Record<string, unknown>>>).networkData[
                        GENESIS_HASH
                    ];
                    if (nd?.multisigCallDataCache) {
                        Object.assign(inMemoryCache, nd.multisigCallDataCache as Record<string, string>);
                    }
                    Object.assign(mockVault, patched);
                    return undefined;
                }),
                buildUnlockedMemory: vi.fn(),
            },
        } as unknown as ControllerContext;
    }

    beforeEach(() => {
        for (const key of Object.keys(storageMock)) delete storageMock[key];
        mockCtx = makeMockCtx();
    });

    it('caches call data and retrieves it by address + hash', async () => {
        await cacheMultisigCallData(mockCtx, MULTISIG_ADDR, INNER_CALL_HEX);

        const callHash = u8aToHex(blake2AsU8a(hexToU8a(INNER_CALL_HEX), 256));
        const result = getCachedCallData(mockCtx, MULTISIG_ADDR, callHash);
        expect(result).toBe(INNER_CALL_HEX);
    });

    it('returns null for uncached hash', () => {
        const result = getCachedCallData(mockCtx, MULTISIG_ADDR, '0xdeadbeef');
        expect(result).toBeNull();
    });

    it('returns null for different multisig address', async () => {
        await cacheMultisigCallData(mockCtx, MULTISIG_ADDR, INNER_CALL_HEX);

        const callHash = u8aToHex(blake2AsU8a(hexToU8a(INNER_CALL_HEX), 256));
        const result = getCachedCallData(mockCtx, '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd', callHash);
        expect(result).toBeNull();
    });

    it('stores to the vault unlocked state', async () => {
        await cacheMultisigCallData(mockCtx, MULTISIG_ADDR, INNER_CALL_HEX);

        const callHash = u8aToHex(blake2AsU8a(hexToU8a(INNER_CALL_HEX), 256));
        expect(inMemoryCache[`${MULTISIG_ADDR}:${callHash}`]).toBe(INNER_CALL_HEX);
    });

    it('migrates data from local storage to vault', async () => {
        const callHash = u8aToHex(blake2AsU8a(hexToU8a(INNER_CALL_HEX), 256));
        storageMock[STORAGE_KEYS.multisigCallCache] = { [`${MULTISIG_ADDR}:${callHash}`]: INNER_CALL_HEX };

        await migrateMultisigCallCacheToVault(mockCtx);

        expect(storageMock[STORAGE_KEYS.multisigCallCache]).toBeUndefined();
        expect(mockCtx.vault.patchAndPersistVault).toHaveBeenCalledTimes(1);
        expect(inMemoryCache[`${MULTISIG_ADDR}:${callHash}`]).toBe(INNER_CALL_HEX);
    });

    it('migration is a noop when local storage is empty', async () => {
        await migrateMultisigCallCacheToVault(mockCtx);

        expect(mockCtx.vault.patchAndPersistVault).not.toHaveBeenCalled();
    });

    it('cacheMultisigCallData propagates patchAndPersistVault errors', async () => {
        const failCtx = makeMockCtx();
        vi.mocked(failCtx.vault.patchAndPersistVault).mockRejectedValueOnce(new Error('vault locked'));

        await expect(cacheMultisigCallData(failCtx, MULTISIG_ADDR, INNER_CALL_HEX)).rejects.toThrow('vault locked');
    });

    it('cacheMultisigCallData writes encrypted shadow before vault', async () => {
        await cacheMultisigCallData(mockCtx, MULTISIG_ADDR, INNER_CALL_HEX);

        const shadow = storageMock[STORAGE_KEYS.callDataShadow] as { iv: string; ciphertext: string } | undefined;
        expect(shadow).toBeDefined();
        expect(shadow!.iv).toEqual(expect.any(String));
        expect(shadow!.ciphertext).toEqual(expect.any(String));
    });

    it('reconcileCallDataShadow ignores legacy plaintext shadow (fallback removed)', async () => {
        const callHash = u8aToHex(blake2AsU8a(hexToU8a(INNER_CALL_HEX), 256));
        const shadowKey = `${GENESIS_HASH}:${MULTISIG_ADDR}:${callHash}`;
        storageMock[STORAGE_KEYS.callDataShadow] = { [shadowKey]: INNER_CALL_HEX };

        await reconcileCallDataShadow(mockCtx);

        expect(mockCtx.vault.patchAndPersistVault).not.toHaveBeenCalled();
    });

    it('reconcileCallDataShadow restores missing entries from encrypted shadow', async () => {
        await cacheMultisigCallData(mockCtx, MULTISIG_ADDR, INNER_CALL_HEX);

        const freshCtx = makeMockCtx();
        await reconcileCallDataShadow(freshCtx);

        expect(freshCtx.vault.patchAndPersistVault).toHaveBeenCalled();
    });

    it('reconcileCallDataShadow is noop when shadow is empty', async () => {
        await reconcileCallDataShadow(mockCtx);

        expect(mockCtx.vault.patchAndPersistVault).not.toHaveBeenCalled();
    });

    it('pruneCallDataShadow leaves legacy plaintext unchanged (fallback removed)', async () => {
        const callHash = u8aToHex(blake2AsU8a(hexToU8a(INNER_CALL_HEX), 256));
        const shadowKey = `${GENESIS_HASH}:${MULTISIG_ADDR}:${callHash}`;
        const legacyPlaintext = { [shadowKey]: INNER_CALL_HEX };
        storageMock[STORAGE_KEYS.callDataShadow] = legacyPlaintext;

        await pruneCallDataShadow({}, GENESIS_HASH, testSessionKey);

        expect(storageMock[STORAGE_KEYS.callDataShadow]).toEqual(legacyPlaintext);
    });

    it('pruneCallDataShadow removes stale entries for a chain-verified multisig', async () => {
        await cacheMultisigCallData(mockCtx, MULTISIG_ADDR, INNER_CALL_HEX);
        const callHash = u8aToHex(blake2AsU8a(hexToU8a(INNER_CALL_HEX), 256));

        // Address was successfully fetched (present in the map) with no matching active op.
        await pruneCallDataShadow({ [MULTISIG_ADDR]: [] }, GENESIS_HASH, testSessionKey);

        const freshCtx = makeMockCtx();
        await reconcileCallDataShadow(freshCtx);
        expect(getCachedCallData(freshCtx, MULTISIG_ADDR, callHash)).toBeNull();
    });

    it('pruneCallDataShadow preserves entries for multisigs not fetched this pass', async () => {
        await cacheMultisigCallData(mockCtx, MULTISIG_ADDR, INNER_CALL_HEX);
        const callHash = u8aToHex(blake2AsU8a(hexToU8a(INNER_CALL_HEX), 256));

        // Empty map: no multisig was verified (e.g. RPC failure), so nothing may be pruned.
        await pruneCallDataShadow({}, GENESIS_HASH, testSessionKey);

        const freshCtx = makeMockCtx();
        await reconcileCallDataShadow(freshCtx);
        expect(getCachedCallData(freshCtx, MULTISIG_ADDR, callHash)).toBe(INNER_CALL_HEX);
    });
});

// ── buildInnerCallHex — transferStake ──────────────────────────────

describe('buildInnerCallHex — transferStake', () => {
    it('builds transferStake call with correct params via ChainHandle', () => {
        const callData = new Uint8Array([0xde, 0xad, 0xbe, 0xef]);
        const mockChain = {
            buildCall: vi.fn(() => callData),
        } as unknown as ChainHandle;

        const result = buildInnerCallHex(mockChain, 'transferStake', {
            destColdkey: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
            hotkey: '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd',
            origNetuid: 1,
            destNetuid: 18,
            amountRao: '1000000000',
        });

        expect(result).toBe('0x' + Buffer.from(callData).toString('hex'));
        expect(mockChain.buildCall).toHaveBeenCalledWith('SubtensorModule', 'transfer_stake', [
            '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
            '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd',
            1,
            18,
            1000000000n,
        ]);
    });

    it('handles MAX_U64 for transfer-all', () => {
        const callData = new Uint8Array([0x00]);
        const mockChain = {
            buildCall: vi.fn(() => callData),
        } as unknown as ChainHandle;

        buildInnerCallHex(mockChain, 'transferStake', {
            destColdkey: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
            hotkey: '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd',
            origNetuid: 0,
            destNetuid: 0,
            amountRao: '18446744073709551615',
        });

        expect(mockChain.buildCall).toHaveBeenCalledWith('SubtensorModule', 'transfer_stake', [
            expect.any(String),
            expect.any(String),
            0,
            0,
            18446744073709551615n,
        ]);
    });
});

describe('buildInnerCallHex -- staking parity', () => {
    it('builds non-root stake with addStakeLimit safety params', () => {
        const stakeCallData = new Uint8Array([1, 2, 3]);
        const mockChain = {
            buildCall: vi.fn(() => stakeCallData),
        } as unknown as import('../../chain').ChainHandle;

        const result = buildInnerCallHex(mockChain, 'stake', {
            hotkey: '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd',
            netuid: 1,
            amountRao: '1000000000',
            limitPrice: '1050000000',
            allowPartial: false,
        });

        expect(result).toBe('0x' + Buffer.from(stakeCallData).toString('hex'));
    });

    it('builds non-root full unstake with removeStakeFullLimit', () => {
        const unstakeCallData = new Uint8Array([4, 5, 6]);
        const mockChain = {
            buildCall: vi.fn(() => unstakeCallData),
        } as unknown as import('../../chain').ChainHandle;

        const result = buildInnerCallHex(mockChain, 'unstake', {
            hotkey: '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd',
            netuid: 2,
            amountRao: '18446744073709551615',
            unstakeAll: true,
            limitPrice: '950000000',
        });

        expect(result).toBe('0x' + Buffer.from(unstakeCallData).toString('hex'));
    });

    it('builds same-hotkey cross-subnet swap with swapStakeLimit safety params', () => {
        const swapCallData = new Uint8Array([7, 8, 9]);
        const mockChain = {
            buildCall: vi.fn(() => swapCallData),
        } as unknown as import('../../chain').ChainHandle;

        const result = buildInnerCallHex(mockChain, 'swapStake', {
            hotkey: '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd',
            origNetuid: 1,
            destNetuid: 2,
            amountRao: '1000000000',
            limitPrice: '470000000',
            allowPartial: false,
        });

        expect(result).toBe('0x' + Buffer.from(swapCallData).toString('hex'));
    });

    it.each([
        [2, 'move_stake_limit', ['470000000', true]],
        [1, 'move_stake', []],
    ])('moves the stake to another validator of subnet %i through %s', (destNetuid, call, bounds) => {
        const moveCallData = new Uint8Array([10, 11, 12]);
        const buildCall = vi.fn(() => moveCallData);
        const [hotkey, destinationHotkey] = [
            '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd',
            '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
        ];

        const result = buildInnerCallHex({ buildCall } as unknown as ChainHandle, 'swapStake', {
            hotkey,
            destinationHotkey,
            origNetuid: 1,
            destNetuid,
            amountRao: '1000000000',
            limitPrice: '470000000',
            allowPartial: true,
        });

        expect(result).toBe('0x' + Buffer.from(moveCallData).toString('hex'));
        expect(buildCall).toHaveBeenCalledExactlyOnceWith('SubtensorModule', call, [
            hotkey,
            destinationHotkey,
            1,
            destNetuid,
            1_000_000_000n,
            ...bounds,
        ]);
    });
});

// ── decodeStakingCall — transferStake binary decode ────────────────

describe('decodeStakingCall — transferStake', () => {
    const BOB_RAW = '8eaf04151687736326c9fea17e25fc5287613693c912909cb226aa4794f26a48';
    const ALICE_RAW = 'd43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d';

    it('decodes transferStake hex with correct fields', () => {
        // 0x0756 [dest_coldkey=Bob 32] [hotkey=Alice 32] [orig_netuid=1 LE u16] [dest_netuid=18 LE u16] [amount=1e9 LE u64]
        const hex = `0x0756${BOB_RAW}${ALICE_RAW}0100120000ca9a3b00000000`;
        const result = decodeStakingCall(hex);

        expect(result).not.toBeNull();
        expect(result!.callName).toBe('transferStake');
        expect(result!.destinationColdkey).toEqual(hexToBytes(BOB_RAW));
        expect(result!.hotkey).toEqual(hexToBytes(ALICE_RAW));
        expect(result!.netuid).toBe(1);
        expect(result!.destinationNetuid).toBe(18);
        expect(result!.amountRao).toBe(1_000_000_000n);
    });

    it('decodes MAX_U64 amount for transfer-all', () => {
        const hex = `0x0756${BOB_RAW}${ALICE_RAW}01001200ffffffffffffffff`;
        const result = decodeStakingCall(hex);

        expect(result).not.toBeNull();
        expect(result!.callName).toBe('transferStake');
        expect(result!.amountRao).toBe(18446744073709551615n);
    });

    it('returns null for truncated transferStake payload', () => {
        const hex = `0x0756${BOB_RAW}${ALICE_RAW}0100`;
        expect(decodeStakingCall(hex)).toBeNull();
    });

    it('returns null for non-subtensor pallet', () => {
        const hex = `0x0856${BOB_RAW}${ALICE_RAW}0100120000ca9a3b00000000`;
        expect(decodeStakingCall(hex)).toBeNull();
    });
});

// ── cancelMultisigOperation validation ─────────────────────────────

describe('cancelMultisigOperation validation', () => {
    function makeUnlockedState(): VaultUnlockedState {
        return {
            version: 1,
            updatedAt: '2026-01-01T00:00:00.000Z',
            settings: {
                autoLockMinutes: 15,
                network: {
                    name: 'Local',
                    rpcEndpoint: 'ws://127.0.0.1:9944',
                    genesisHash: '0x00',
                    chainId: 'local',
                },
            },
            accounts: [
                {
                    id: 'acc_a',
                    label: 'Signer A',
                    address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software },
                },
                {
                    id: 'acc_b',
                    label: 'Signer B',
                    address: '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software },
                },
                {
                    id: 'acc_ms',
                    label: 'Multisig',
                    address: '5DfhGyQdFobKM8NsWvEeAKk5EhQhro3FPBCtvQvFj5UNwq3c',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: {
                        kind: KIND.multisig,
                        signatories: [
                            '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
                            '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd',
                        ],
                        threshold: 2,
                    },
                },
            ],
            permissions: {},
            proxyRelationships: [],
            pendingAnnouncements: [],
            pendingOperations: [],
            pureProxyMetas: [],
            multisigCallDataCache: {},
            announcementCallDataCache: {},
        };
    }

    function setupController(): WalletController {
        const controller = new WalletController();
        (controller as unknown as { initialized: boolean }).initialized = true;
        controller.vault.unlockedState = makeUnlockedState();
        controller.vault.encryptedVault = {
            version: 1,
            updatedAt: '2026-01-01T00:00:00.000Z',
            kdf: { algorithm: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt: 'AA==' },
            cipher: { algorithm: 'AES-GCM', iv: 'AA==' },
            ciphertext: 'AA==',
        };
        vi.spyOn(controller.vault, 'unlockWithPasswordAndLockout').mockResolvedValue({
            vault: {} as never,
            session: {} as never,
        });
        return controller;
    }

    it('rejects when multisig account not found', async () => {
        const controller = setupController();
        await expect(
            controller.cancelMultisigOperation({
                multisigAddress: '5FAKE_ADDRESS_NOT_IN_ACCOUNTS_1234567890123456',
                signatoryAddress: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
                callHash: '0x1234',
                timepoint: { height: 1, index: 0 },
                password: 'pass',
            }),
        ).rejects.toThrow('Multisig account not found');
    });

    it('rejects when signatory is not part of multisig', async () => {
        const controller = setupController();
        await expect(
            controller.cancelMultisigOperation({
                multisigAddress: '5DfhGyQdFobKM8NsWvEeAKk5EhQhro3FPBCtvQvFj5UNwq3c',
                signatoryAddress: '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjDyVXUeYum3PTXFy',
                callHash: '0x1234',
                timepoint: { height: 1, index: 0 },
                password: 'pass',
            }),
        ).rejects.toThrow('not a signatory');
    });

    it('rejects when signatory account is itself a multisig', async () => {
        const state = makeUnlockedState();
        (state.accounts[0] as { signer: { kind: string; signatories: string[]; threshold: number } }).signer = {
            kind: KIND.multisig,
            signatories: [
                '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
                '5DfhGyQdFobKM8NsWvEeAKk5EhQhro3FPBCtvQvFj5UNwq3c',
            ],
            threshold: 2,
        };
        const controller = setupController();
        controller.vault.unlockedState = state;

        await expect(
            controller.cancelMultisigOperation({
                multisigAddress: '5DfhGyQdFobKM8NsWvEeAKk5EhQhro3FPBCtvQvFj5UNwq3c',
                signatoryAddress: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
                callHash: '0x1234',
                timepoint: { height: 1, index: 0 },
                password: 'pass',
            }),
        ).rejects.toThrow('cannot be used as a multisig signatory');
    });
});

// ── buildInnerCallHex — kill_pure_proxy returns raw hex ────────────────

describe('buildInnerCallHex -- kill_pure_proxy', () => {
    it('returns raw killPure hex without proxy.proxy wrapping', () => {
        const callData = new Uint8Array([0xab, 0xcd]);
        const mockChain = {
            buildCall: vi.fn(() => callData),
        } as unknown as ChainHandle;

        const result = buildInnerCallHex(mockChain, 'kill_pure_proxy', {
            spawner: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
            proxyType: 'Any',
            spawnerIndex: 0,
            creationHeight: 100,
            creationExtrinsicIndex: 1,
        });

        expect(result).toBe('0x' + Buffer.from(callData).toString('hex'));
        expect(mockChain.buildCall).toHaveBeenCalledWith('Proxy', 'kill_pure', [
            '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
            'Any',
            0,
            100,
            1,
        ]);
    });
});

// ── buildInnerCallHex — transfer_pure_proxy_ownership ─────────────

describe('buildInnerCallHex -- transfer_pure_proxy_ownership', () => {
    const MULTISIG = '5Multisig';
    const held = [
        { delegate: MULTISIG, proxyType: 'Any', delay: 7_200 },
        { delegate: '5Kept', proxyType: 'Staking', delay: 0 },
        { delegate: MULTISIG, proxyType: 'Transfer', delay: 0 },
    ];
    const transfer = (definitions: typeof held) => {
        const calls: unknown[][] = [];
        const chain = {
            buildCall: (_pallet: string, method: string, args: unknown[]) => calls.push([method, ...args]) && args,
            buildBatchAll: () => new Uint8Array([5, 6, 7]),
        } as unknown as ChainHandle;
        const hex = buildInnerCallHex(chain, 'transfer_pure_proxy_ownership', {
            pureProxyAddress: '5Pure',
            newOwnerAddress: '5NewOwner',
            multisigAddress: MULTISIG,
            definitions,
        });
        return { hex, calls };
    };

    it("moves every grant of the multisig with its delay, and nobody else's", () => {
        const { hex, calls } = transfer(held);
        expect(hex).toBe('0x050607');
        expect(calls).toEqual([
            ['add_proxy', '5NewOwner', 'Any', 7_200],
            ['remove_proxy', MULTISIG, 'Any', 7_200],
            ['add_proxy', '5NewOwner', 'Transfer', 0],
            ['remove_proxy', MULTISIG, 'Transfer', 0],
        ]);
    });

    it('grants nothing twice, which the chain would refuse', () => {
        const { calls } = transfer([...held, { delegate: '5NewOwner', proxyType: 'Transfer', delay: 0 }]);
        expect(calls.filter(([method]) => method === 'add_proxy')).toEqual([['add_proxy', '5NewOwner', 'Any', 7_200]]);
    });

    it('refuses for a multisig that controls nothing', () => {
        expect(() => transfer(held.slice(1, 2))).toThrow('not a controller');
    });
});

// ── cacheCallData — hash verification ─────────────────────────────

describe('cacheCallData', () => {
    const MULTISIG_ADDR = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
    const CALL_DATA_HEX = '0x0702d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d010000ca9a3b00000000';
    const CORRECT_HASH = u8aToHex(blake2AsU8a(hexToU8a(CALL_DATA_HEX), 256));
    const GENESIS_HASH = '0x00';

    let inMemoryCache: Record<string, string>;

    function makeCacheCtx(): ControllerContext {
        inMemoryCache = {};
        const mockVault: Record<string, unknown> = {
            networkData: {
                [GENESIS_HASH]: {
                    proxyRelationships: [],
                    pendingAnnouncements: [],
                    pendingOperations: [],
                    pureProxyMetas: [],
                    multisigCallDataCache: inMemoryCache,
                },
            },
            settings: { network: { genesisHash: GENESIS_HASH, rpcEndpoint: 'ws://127.0.0.1:9944' } },
        };
        const accounts = [
            {
                id: 'acc_msig',
                label: 'TestMultisig',
                address: MULTISIG_ADDR,
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: KIND.multisig, signatories: ['5A', '5B'], threshold: 2 },
            },
        ];
        const unlockedState = {
            multisigCallDataCache: inMemoryCache,
            accounts,
            settings: { network: { rpcEndpoint: 'ws://127.0.0.1:9944', genesisHash: GENESIS_HASH } },
        } as unknown as VaultUnlockedState;
        return {
            requireInitialized: vi.fn(),
            vault: {
                unlockedState,
                requireUnlockedState: () => unlockedState,
                requireUnlockSession: () => ({ key: testSessionKey, salt: new Uint8Array(16), iterations: 600_000 }),
                patchAndPersistVault: vi.fn(async (patchFn: (v: unknown) => { patched: unknown; result: unknown }) => {
                    const { patched } = await patchFn(mockVault);
                    const nd = (patched as Record<string, Record<string, Record<string, unknown>>>).networkData[
                        GENESIS_HASH
                    ];
                    if (nd?.multisigCallDataCache) {
                        Object.assign(inMemoryCache, nd.multisigCallDataCache as Record<string, string>);
                    }
                    Object.assign(mockVault, patched);
                    return undefined;
                }),
                buildUnlockedMemory: vi.fn(),
            },
        } as unknown as ControllerContext;
    }

    it('caches valid call data when hash matches', async () => {
        const ctx = makeCacheCtx();
        const result = await cacheCallData(ctx, {
            multisigAddress: MULTISIG_ADDR,
            callHash: CORRECT_HASH,
            callDataHex: CALL_DATA_HEX,
        });
        expect(Array.isArray(result)).toBe(true);
        const cached = getCachedCallData(ctx, MULTISIG_ADDR, CORRECT_HASH);
        expect(cached).toBe(CALL_DATA_HEX);
    });

    it('throws when call data hash does not match', async () => {
        const ctx = makeCacheCtx();
        await expect(
            cacheCallData(ctx, {
                multisigAddress: MULTISIG_ADDR,
                callHash: '0x0000000000000000000000000000000000000000000000000000000000000000',
                callDataHex: CALL_DATA_HEX,
            }),
        ).rejects.toThrow('Call data does not match the operation hash.');
    });

    it('throws on invalid hex input', async () => {
        const ctx = makeCacheCtx();
        await expect(
            cacheCallData(ctx, {
                multisigAddress: MULTISIG_ADDR,
                callHash: CORRECT_HASH,
                callDataHex: 'not-a-hex-string',
            }),
        ).rejects.toThrow();
    });
});

// ── extractProxyEventsFromResult ──────────────────────────────────

describe('extractProxyEventsFromResult', () => {
    function makeEvent(section: string, method: string, data: Record<string, unknown>) {
        return { event: { section, method, data } };
    }

    it('returns empty arrays when no proxy events', () => {
        const events = [
            makeEvent('system', 'ExtrinsicSuccess', {}),
            makeEvent('balances', 'Transfer', { from: 'A', to: 'B', amount: 100 }),
        ];
        const { added, removed } = extractProxyEventsFromResult(events);
        expect(added).toHaveLength(0);
        expect(removed).toHaveLength(0);
    });

    it.each(['ProxyAdded', 'ProxyRemoved'])('extracts metadata %s enum values', (method) => {
        for (const proxyType of ['Any', 'Staking']) {
            for (const value of [proxyType, { type: proxyType }]) {
                const result = extractProxyEventsFromResult([
                    makeEvent('proxy', method, {
                        delegator: '5Alice',
                        delegatee: '5Bob',
                        proxy_type: value,
                        delay: 10,
                    }),
                ]);
                expect(result[method === 'ProxyAdded' ? 'added' : 'removed']).toEqual([
                    { delegator: '5Alice', delegatee: '5Bob', proxyType, delay: 10 },
                ]);
            }
        }
    });

    it.each([undefined, null, {}, { type: 42 }, 42, ''])('ignores malformed proxy type %j', (proxyType) => {
        const result = extractProxyEventsFromResult([
            makeEvent('proxy', 'ProxyAdded', {
                delegator: '5Alice',
                delegatee: '5Bob',
                proxy_type: proxyType,
                delay: 0,
            }),
            makeEvent('proxy', 'ProxyRemoved', {
                delegator: '5Alice',
                delegatee: '5Bob',
                proxy_type: proxyType,
                delay: 0,
            }),
        ]);
        expect(result).toEqual({ added: [], removed: [] });
    });

    it('extracts ProxyAdded events from named fields', () => {
        const events = [
            makeEvent('proxy', 'ProxyAdded', {
                delegator: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
                delegatee: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
                proxyType: 'Any',
                delay: 0,
            }),
        ];
        const { added, removed } = extractProxyEventsFromResult(events);
        expect(added).toHaveLength(1);
        expect(removed).toHaveLength(0);
        expect(added[0]).toEqual({
            delegator: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
            delegatee: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
            proxyType: 'Any',
            delay: 0,
        });
    });

    it('extracts ProxyRemoved events', () => {
        const events = [
            makeEvent('proxy', 'ProxyRemoved', {
                delegator: '5Alice',
                delegatee: '5Bob',
                proxyType: 'Staking',
                delay: 10,
            }),
        ];
        const { added, removed } = extractProxyEventsFromResult(events);
        expect(added).toHaveLength(0);
        expect(removed).toHaveLength(1);
        expect(removed[0]).toEqual({
            delegator: '5Alice',
            delegatee: '5Bob',
            proxyType: 'Staking',
            delay: 10,
        });
    });

    it('handles mixed events and ignores non-proxy events', () => {
        const events = [
            makeEvent('system', 'ExtrinsicSuccess', {}),
            makeEvent('proxy', 'ProxyAdded', {
                delegator: '5A',
                delegatee: '5B',
                proxyType: 'Any',
                delay: 0,
            }),
            makeEvent('balances', 'Withdraw', { who: '5A', amount: 100 }),
            makeEvent('proxy', 'ProxyRemoved', {
                delegator: '5C',
                delegatee: '5D',
                proxyType: 'Transfer',
                delay: 5,
            }),
            makeEvent('proxy', 'ProxyAdded', {
                delegator: '5E',
                delegatee: '5F',
                proxyType: 'Staking',
                delay: 0,
            }),
        ];
        const { added, removed } = extractProxyEventsFromResult(events);
        expect(added).toHaveLength(2);
        expect(removed).toHaveLength(1);
        expect(added[0].delegator).toBe('5A');
        expect(added[1].delegator).toBe('5E');
        expect(removed[0].delegator).toBe('5C');
    });

    it('falls back to positional data when named fields are absent', () => {
        const data = ['5Alice', '5Bob', 'Any', 0];
        Object.defineProperty(data, 'delegator', { value: undefined, enumerable: false });
        const events = [{ event: { section: 'proxy', method: 'ProxyAdded', data } }];
        const { added } = extractProxyEventsFromResult(events);
        expect(added).toHaveLength(1);
        expect(added[0].delegator).toBe('5Alice');
        expect(added[0].delegatee).toBe('5Bob');
        expect(added[0].proxyType).toBe('Any');
    });

    it('ignores proxy events with other methods like PureCreated', () => {
        const events = [
            makeEvent('proxy', 'PureCreated', { pure: '5X', who: '5Y', proxyType: 'Any', disambiguationIndex: 0 }),
        ];
        const { added, removed } = extractProxyEventsFromResult(events);
        expect(added).toHaveLength(0);
        expect(removed).toHaveLength(0);
    });
});

// ── getAllMultisigPendingOps — catch omits failed addresses ───────

describe('getAllMultisigPendingOps omits failed addresses', () => {
    const ADDR_OK = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
    const ADDR_FAIL = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
    const GENESIS = '0x00';

    function makeCtx(): ControllerContext {
        const accounts = [
            {
                id: 'ok',
                label: 'OK',
                address: ADDR_OK,
                createdAt: '',
                signer: { kind: KIND.multisig, signatories: ['5A'], threshold: 1 },
            },
            {
                id: 'fail',
                label: 'Fail',
                address: ADDR_FAIL,
                createdAt: '',
                signer: { kind: KIND.multisig, signatories: ['5B'], threshold: 1 },
            },
        ];
        const unlockedState = {
            accounts,
            multisigCallDataCache: {},
            settings: { network: { rpcEndpoint: 'ws://127.0.0.1:9944', genesisHash: GENESIS } },
        } as unknown as VaultUnlockedState;
        return {
            requireInitialized: vi.fn(),
            vault: {
                unlockedState,
                requireUnlockedState: () => unlockedState,
                requireUnlockSession: () => ({ key: testSessionKey, salt: new Uint8Array(16), iterations: 600_000 }),
                patchAndPersistVault: vi.fn(),
                buildUnlockedMemory: vi.fn(),
            },
        } as unknown as ControllerContext;
    }

    it('includes successful address and omits failed address from result', async () => {
        const { getPendingMultisigOps } = await import('../../multisig-service');
        const mockFn = vi.mocked(getPendingMultisigOps);
        mockFn.mockReset();
        mockFn.mockImplementation(async (_endpoint, addr) => {
            if (addr === ADDR_FAIL) throw new Error('connection closed');
            return [
                {
                    callHash: '0xaa',
                    when: { height: 1, index: 0 },
                    depositRao: '0',
                    depositor: '5A',
                    approvals: ['5A'],
                    callDataHex: null,
                    decodedCall: null,
                },
            ];
        });

        const result = await getAllMultisigPendingOps(makeCtx(), { multisigAddresses: [ADDR_OK, ADDR_FAIL] });

        expect(result[ADDR_OK]).toHaveLength(1);
        expect(result[ADDR_OK]![0].callHash).toBe('0xaa');
        expect(result[ADDR_FAIL]).toBeUndefined();
    });
});

// ── a call found in its opening block is kept under the network it was read for ──

describe('getAllMultisigPendingOps — a call found in the block that opened it', () => {
    const MULTISIG = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
    const GENESIS = '0xgenesis';
    const CALL = '0x0400';

    /** `genesisAtWrite`: the vault the write lands on; `genesisAfter`: the network shown after. */
    function makeCtx(genesisAtWrite: string, genesisAfter = GENESIS) {
        const unlockedState = {
            accounts: [
                {
                    id: 'ms',
                    label: 'MS',
                    address: MULTISIG,
                    createdAt: '',
                    signer: { kind: KIND.multisig, signatories: ['5A', '5B'], threshold: 2 },
                },
            ],
            multisigCallDataCache: {},
            settings: { network: { rpcEndpoint: 'ws://127.0.0.1:9944', genesisHash: GENESIS } },
        } as unknown as VaultUnlockedState;
        const persisted: unknown[] = [];
        const after = { settings: { network: { genesisHash: genesisAfter } } };
        const ctx = {
            requireInitialized: vi.fn(),
            vault: {
                get unlockedState() {
                    return persisted.length === 0 && genesisAfter !== GENESIS ? after : unlockedState;
                },
                requireUnlockedState: () => unlockedState,
                requireUnlockSession: () => ({ key: testSessionKey, salt: new Uint8Array(16), iterations: 600_000 }),
                patchAndPersistVault: vi.fn(),
                // The vault as it stands when the write lands: on `genesisAtWrite`'s network.
                patchAndPersistVaultWithSession: vi.fn(async (_session: unknown, patch: (vault: any) => any) => {
                    const vault = {
                        settings: { network: { genesisHash: genesisAtWrite } },
                        networkData: { [genesisAtWrite]: {} },
                    };
                    persisted.push(patch(vault).patched);
                }),
                buildUnlockedMemory: vi.fn(),
            },
        } as unknown as ControllerContext;
        return { ctx, persisted };
    }

    async function opWithout() {
        const { getPendingMultisigOps } = await import('../../multisig-service');
        vi.mocked(getPendingMultisigOps).mockReset();
        vi.mocked(getPendingMultisigOps).mockResolvedValue([
            {
                callHash: '0xaa',
                when: { height: 90, index: 2 },
                depositRao: '0',
                depositor: '5A',
                approvals: ['5A'],
                callDataHex: null,
                decodedCall: null,
            },
        ]);
        const { findOperationCallInBlock } = await import('../../multisig-block-call');
        vi.mocked(findOperationCallInBlock).mockReset();
        vi.mocked(findOperationCallInBlock).mockResolvedValue(CALL);
        return vi.mocked(findOperationCallInBlock);
    }

    it('shows the call and keeps it under the network it was read for', async () => {
        const find = await opWithout();
        const { ctx, persisted } = makeCtx(GENESIS);
        const result = await getAllMultisigPendingOps(ctx, { multisigAddresses: [MULTISIG] });
        expect(find).toHaveBeenCalledWith(expect.objectContaining({ genesisHash: GENESIS, multisigAddress: MULTISIG }));
        expect(result[MULTISIG]![0].callDataHex).toBe(CALL);
        expect(persisted).toHaveLength(1);
    });

    it('a network changed while it was looked for: neither shown nor kept', async () => {
        await opWithout();
        const { ctx, persisted } = makeCtx('0xanother', '0xanother');
        const result = await getAllMultisigPendingOps(ctx, { multisigAddresses: [MULTISIG] });
        expect(result[MULTISIG]![0].callDataHex).toBeNull();
        expect(persisted).toHaveLength(0);
    });

    it('a write that fails on the same network still shows the call: it is proven by its hash', async () => {
        await opWithout();
        const { ctx, persisted } = makeCtx('0xanother');
        const result = await getAllMultisigPendingOps(ctx, { multisigAddresses: [MULTISIG] });
        expect(result[MULTISIG]![0].callDataHex).toBe(CALL);
        expect(persisted).toHaveLength(0);
    });
});
