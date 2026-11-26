/**
 * Unit tests for multisig-service (src/background/__tests__/multisig-service.test.ts).
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import {
    calculateMultisigDeposit,
    getOtherSignatories,
    getPendingMultisigOps,
    verifyMultisigOnChain,
    isDepositor,
    isFinalApproval,
    hasSufficientMultisigFunding,
    buildApproveAsMultiExtrinsic,
    buildAsMultiExtrinsic,
} from '../multisig-service';

const trackCallStartMock = vi.fn();
const trackCallEndMock = vi.fn();
const fetchBalancesMock = vi.fn();
const getRawStorageKeysMock = vi.fn();
const batchDecodeStorageMock = vi.fn();

vi.mock('../chain/transport', () => ({
    papiRpcCall: vi.fn(),
    closeTransport: vi.fn(),
    trackCallStart: (...args: unknown[]) => trackCallStartMock(...args),
    trackCallEnd: (...args: unknown[]) => trackCallEndMock(...args),
}));

vi.mock('../chain', () => ({
    getChainHandle: vi.fn(async () => ({
        getRawStorageKeys: (...args: unknown[]) => getRawStorageKeysMock(...args),
        batchDecodeStorage: (...args: unknown[]) => batchDecodeStorageMock(...args),
    })),
    PALLETS: { Multisig: 'Multisig' },
    STORAGE: { Multisig: { Multisigs: 'Multisigs' } },
    CALLS: {
        Multisig: {
            as_multi: 'as_multi',
            as_multi_threshold1: 'as_multi_threshold_1',
            approve_as_multi: 'approve_as_multi',
        },
    },
    CONSTANTS: { Multisig: { DepositBase: 'DepositBase', DepositFactor: 'DepositFactor' } },
}));

vi.mock('../balance', () => ({
    fetchBalances: (...args: unknown[]) => fetchBalancesMock(...args),
}));

vi.mock('@polkadot/util-crypto', () => ({
    decodeAddress: vi.fn((addr: string) => {
        if (typeof addr === 'string' && addr.startsWith('0x')) {
            const hex = addr.slice(2);
            const bytes = new Uint8Array(hex.length / 2);
            for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
            return bytes;
        }
        return new Uint8Array(32).fill(addr.charCodeAt(0));
    }),
    encodeAddress: vi.fn((_bytes: Uint8Array, _prefix: number) => '5Encoded'),
    xxhashAsU8a: vi.fn((_data: unknown, bits: number) => new Uint8Array(bits / 8).fill(0x99)),
}));

describe('multisig-service helpers', () => {
    const alice = `0x${'11'.repeat(32)}`;
    const bob = `0x${'22'.repeat(32)}`;
    const charlie = `0x${'33'.repeat(32)}`;

    it('filters caller from signatories and keeps deterministic ordering', () => {
        const first = getOtherSignatories([charlie, alice, bob], alice);
        const second = getOtherSignatories([bob, alice, charlie], alice);
        expect(first).toHaveLength(2);
        expect(first).not.toContain(alice);
        expect(first).toEqual(second);
    });

    it('handles caller missing from signatories', () => {
        const result = getOtherSignatories([alice, bob], charlie);
        expect(result).toHaveLength(2);
        expect(result).toContain(alice);
        expect(result).toContain(bob);
    });

    it('detects final approval threshold transition', () => {
        expect(isFinalApproval([alice], 2)).toBe(true);
        expect(isFinalApproval([], 2)).toBe(false);
    });

    it('matches depositor address correctly', () => {
        expect(isDepositor(alice, alice)).toBe(true);
        expect(isDepositor(alice, bob)).toBe(false);
    });

    it('calculates deposit formula', () => {
        const base = 132_000_000n;
        const factor = 32_000_000n;
        expect(calculateMultisigDeposit(base, factor, 2)).toBe(196_000_000n);
    });

    it('requires the existential deposit after fee withdrawal, including the one-rao boundary', () => {
        const input = {
            free: 150n,
            reserved: 0n,
            frozen: 0n,
            existentialDeposit: 100n,
            estimatedFee: 50n,
            reserveAmount: 0n,
        };

        expect(hasSufficientMultisigFunding(input)).toBe(true);
        expect(hasSufficientMultisigFunding({ ...input, free: 149n })).toBe(false);
    });

    it('accounts for reserved balance when enforcing the frozen fee-withdrawal floor', () => {
        const input = {
            free: 160n,
            reserved: 40n,
            frozen: 100n,
            existentialDeposit: 10n,
            estimatedFee: 100n,
            reserveAmount: 0n,
        };

        expect(hasSufficientMultisigFunding(input)).toBe(true);
        expect(hasSufficientMultisigFunding({ ...input, free: 159n })).toBe(false);
    });

    it('allows a fee-only approval at the runtime fee-withdrawal boundary', () => {
        expect(
            hasSufficientMultisigFunding({
                free: 30n,
                reserved: 100n,
                frozen: 100n,
                existentialDeposit: 10n,
                estimatedFee: 20n,
                reserveAmount: 0n,
            }),
        ).toBe(true);
    });

    it('enforces the post-fee, post-reserve frozen floor at the one-rao boundary', () => {
        const input = {
            free: 150n,
            reserved: 0n,
            frozen: 100n,
            existentialDeposit: 10n,
            estimatedFee: 20n,
            reserveAmount: 30n,
        };

        expect(hasSufficientMultisigFunding(input)).toBe(true);
        expect(hasSufficientMultisigFunding({ ...input, free: 149n })).toBe(false);
    });

    it('uses frozen minus reserved for fees but the full frozen floor after reserving', () => {
        const input = {
            free: 150n,
            reserved: 40n,
            frozen: 100n,
            existentialDeposit: 10n,
            estimatedFee: 20n,
            reserveAmount: 30n,
        };

        expect(hasSufficientMultisigFunding({ ...input, reserveAmount: 0n, free: 80n })).toBe(true);
        expect(hasSufficientMultisigFunding(input)).toBe(true);
        expect(hasSufficientMultisigFunding({ ...input, free: 110n })).toBe(false);
        expect(hasSufficientMultisigFunding({ ...input, free: 149n })).toBe(false);
    });

    it('does not require an additional free existential deposit after reserving', () => {
        expect(
            hasSufficientMultisigFunding({
                free: 150n,
                reserved: 0n,
                frozen: 0n,
                existentialDeposit: 100n,
                estimatedFee: 50n,
                reserveAmount: 100n,
            }),
        ).toBe(true);
    });

    it('fails closed when any required runtime balance or estimate is unavailable', () => {
        expect(
            hasSufficientMultisigFunding({
                free: null,
                reserved: 0n,
                frozen: 0n,
                existentialDeposit: 10n,
                estimatedFee: 1n,
                reserveAmount: 0n,
            }),
        ).toBe(false);
    });

    it('requires the multisig deposit only for the first threshold-greater-than-one approval', () => {
        const reserveAmount = calculateMultisigDeposit(100n, 10n, 2);
        const input = {
            free: reserveAmount + 1n,
            reserved: 0n,
            frozen: 0n,
            existentialDeposit: 1n,
            estimatedFee: 0n,
        };

        expect(hasSufficientMultisigFunding({ ...input, reserveAmount })).toBe(true);
        expect(hasSufficientMultisigFunding({ ...input, free: 1n, reserveAmount: 0n })).toBe(true);
    });

    it('builds approve_as_multi call data through the shared service builder', () => {
        const callData = new Uint8Array([9, 9]);
        const buildCall = vi.fn(() => callData);
        const caller = `0x${'22'.repeat(32)}`;
        const other = `0x${'11'.repeat(32)}`;
        const timepoint = { height: 7, index: 2 };
        const callHash = `0x${'aa'.repeat(32)}`;

        expect(
            buildApproveAsMultiExtrinsic({ buildCall } as never, 2, [caller, other], caller, timepoint, callHash),
        ).toBe(callData);
        expect(buildCall).toHaveBeenCalledWith('Multisig', 'approve_as_multi', [
            2,
            [other],
            timepoint,
            callHash,
            { ref_time: 0n, proof_size: 0n },
        ]);
    });

    it('builds an opening as_multi with zero max_weight', () => {
        const callData = new Uint8Array([7, 7]);
        const innerCall = new Uint8Array([5, 0]);
        const buildCall = vi.fn(() => callData);
        const caller = `0x${'22'.repeat(32)}`;
        const other = `0x${'11'.repeat(32)}`;

        expect(buildAsMultiExtrinsic({ buildCall } as never, 2, [caller, other], caller, innerCall)).toBe(callData);
        expect(buildCall).toHaveBeenCalledWith('Multisig', 'as_multi', [
            2,
            [other],
            undefined,
            innerCall,
            { ref_time: 0n, proof_size: 0n },
        ]);
    });

    it('builds a final as_multi with the given timepoint and max_weight', () => {
        const innerCall = new Uint8Array([5, 0]);
        const buildCall = vi.fn(() => new Uint8Array([7, 7]));
        const caller = `0x${'22'.repeat(32)}`;
        const other = `0x${'11'.repeat(32)}`;
        const timepoint = { height: 7, index: 2 };

        buildAsMultiExtrinsic({ buildCall } as never, 2, [caller, other], caller, innerCall, {
            timepoint,
            maxWeight: { refTime: 12n, proofSize: 3n },
        });
        expect(buildCall).toHaveBeenCalledWith('Multisig', 'as_multi', [
            2,
            [other],
            timepoint,
            innerCall,
            { ref_time: 12n, proof_size: 3n },
        ]);
    });
});

describe('getPendingMultisigOps', () => {
    const callHashHex = 'cc'.repeat(32);

    function makeStorageKey(): string {
        return '0x' + 'aa'.repeat(56) + callHashHex;
    }

    beforeEach(() => {
        getRawStorageKeysMock.mockReset();
        batchDecodeStorageMock.mockReset();
    });

    it('parses entries and returns operations with null callData', async () => {
        const storageKey = makeStorageKey();
        getRawStorageKeysMock.mockResolvedValueOnce([storageKey]);
        batchDecodeStorageMock.mockResolvedValueOnce([
            {
                when: { height: 100, index: 2 },
                deposit: 1_000_000n,
                depositor: '5Depositor',
                approvals: ['5Approver'],
            },
        ]);

        const ops = await getPendingMultisigOps('wss://test:443', '5TestAddr');

        expect(ops).toHaveLength(1);
        expect(ops[0].callHash).toBe('0x' + callHashHex);
        expect(ops[0].when).toEqual({ height: 100, index: 2 });
        expect(ops[0].depositRao).toBe('1000000');
        expect(ops[0].depositor).toBe('5Depositor');
        expect(ops[0].callDataHex).toBeNull();
        expect(ops[0].decodedCall).toBeNull();
        expect(ops[0].approvals).toEqual(['5Approver']);
        expect(trackCallStartMock).toHaveBeenCalled();
        expect(trackCallEndMock).toHaveBeenCalled();
    });

    it('returns empty array when no keys found', async () => {
        getRawStorageKeysMock.mockResolvedValueOnce([]);
        const ops = await getPendingMultisigOps('wss://test:443', '5TestAddr');
        expect(ops).toEqual([]);
    });

    it('returns empty array when state_getKeysPaged returns null', async () => {
        getRawStorageKeysMock.mockResolvedValueOnce([]);
        const ops = await getPendingMultisigOps('wss://test:443', '5TestAddr');
        expect(ops).toEqual([]);
    });

    it('skips entries with null values (deleted between calls)', async () => {
        const storageKey = makeStorageKey();
        getRawStorageKeysMock.mockResolvedValueOnce([storageKey]);
        batchDecodeStorageMock.mockResolvedValueOnce([undefined]);

        const ops = await getPendingMultisigOps('wss://test:443', '5TestAddr');
        expect(ops).toEqual([]);
    });
});

describe('verifyMultisigOnChain', () => {
    beforeEach(() => {
        fetchBalancesMock.mockReset();
    });

    it('returns exists=true when balance > 0', async () => {
        fetchBalancesMock.mockResolvedValueOnce({ '5TestAddr': 1_000_000n });
        const result = await verifyMultisigOnChain('wss://test', '5TestAddr');
        expect(result.exists).toBe(true);
        expect(result.freeBalance).toBe(1_000_000n);
    });

    it('returns exists=false when balance is null', async () => {
        fetchBalancesMock.mockResolvedValueOnce({ '5TestAddr': null });
        const result = await verifyMultisigOnChain('wss://test', '5TestAddr');
        expect(result.exists).toBe(false);
        expect(result.freeBalance).toBe(0n);
    });

    it('returns exists=false when balance is zero', async () => {
        fetchBalancesMock.mockResolvedValueOnce({ '5TestAddr': 0n });
        const result = await verifyMultisigOnChain('wss://test', '5TestAddr');
        expect(result.exists).toBe(false);
        expect(result.freeBalance).toBe(0n);
    });
});
