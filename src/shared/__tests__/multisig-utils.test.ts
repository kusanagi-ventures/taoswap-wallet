import { describe, it, expect } from 'vitest';
import {
    filterActionableOps,
    localSignatoryAddresses,
    getActionableMultisigs,
    countActionableOps,
} from '../multisig-utils';
import { KIND } from '../types';
import type { PendingMultisigOp, VaultAccountPublicInfo } from '../types';

function makeOp(overrides: Partial<PendingMultisigOp> = {}): PendingMultisigOp {
    return {
        callHash: '0xhash',
        when: { height: 1, index: 0 },
        depositRao: '0',
        depositor: '5Depositor',
        approvals: [],
        callDataHex: null,
        decodedCall: null,
        ...overrides,
    } as PendingMultisigOp;
}

function makeSoftware(address: string): VaultAccountPublicInfo {
    return {
        id: `id-${address}`,
        label: address,
        address,
        createdAt: '2026-01-01T00:00:00.000Z',
        signer: { kind: KIND.software },
    } as VaultAccountPublicInfo;
}

function makeMultisig(address: string, signatories: string[], threshold: number): VaultAccountPublicInfo {
    return {
        id: `id-${address}`,
        label: address,
        address,
        createdAt: '2026-01-01T00:00:00.000Z',
        signer: { kind: KIND.multisig, signatories, threshold },
    } as VaultAccountPublicInfo;
}

describe('localSignatoryAddresses', () => {
    it('returns locally-held, sign-capable signatories of the multisig', () => {
        const ms = makeMultisig('5Multisig', ['5A', '5B', '5External'], 2);
        const accounts = [ms, makeSoftware('5A'), makeSoftware('5B')];

        expect(localSignatoryAddresses(ms, accounts).sort()).toEqual(['5A', '5B']);
    });

    it('returns empty for a non-multisig account', () => {
        const sw = makeSoftware('5A');
        expect(localSignatoryAddresses(sw, [sw])).toEqual([]);
    });

    it('excludes signatories not present locally', () => {
        const ms = makeMultisig('5Multisig', ['5A', '5External'], 2);
        const accounts = [ms, makeSoftware('5A')];
        expect(localSignatoryAddresses(ms, accounts)).toEqual(['5A']);
    });
});

describe('getActionableMultisigs', () => {
    it('includes only multisigs with at least one local signatory', () => {
        const actionable = makeMultisig('5Actionable', ['5A', '5X'], 2);
        const foreign = makeMultisig('5Foreign', ['5Y', '5Z'], 2);
        const accounts = [actionable, foreign, makeSoftware('5A')];

        const result = getActionableMultisigs(accounts).map((a) => a.address);
        expect(result).toEqual(['5Actionable']);
    });

    it('returns empty when no multisigs are present', () => {
        expect(getActionableMultisigs([makeSoftware('5A')])).toEqual([]);
    });
});

describe('countActionableOps', () => {
    it('counts ops the local signatory can still approve', () => {
        const ms = makeMultisig('5Multisig', ['5A', '5B'], 2);
        const accounts = [ms, makeSoftware('5A')];
        const ops = [makeOp({ callHash: '0x1', approvals: ['5B'] }), makeOp({ callHash: '0x2', approvals: ['5A'] })];

        // 5A can still approve op1 (not yet approved), but op2 is already approved by 5A
        // and not yet at threshold, depositor 5Depositor not local -> only op1 actionable.
        expect(countActionableOps(ms, accounts, ops)).toBe(1);
    });

    it('returns 0 for a non-multisig account', () => {
        const sw = makeSoftware('5A');
        expect(countActionableOps(sw, [sw], [makeOp()])).toBe(0);
    });

    it('is consistent with filterActionableOps', () => {
        const ms = makeMultisig('5Multisig', ['5A', '5B'], 2);
        const accounts = [ms, makeSoftware('5A'), makeSoftware('5B')];
        const ops = [makeOp({ callHash: '0x1', approvals: ['5A', '5B'] })];

        expect(countActionableOps(ms, accounts, ops)).toBe(filterActionableOps(ops, ['5A', '5B'], 2).length);
    });
});
