import { describe, expect, it } from 'vitest';
import {
    isRaoField,
    isAddressField,
    getHumanLabel,
    formatCallLabel,
    summarizeCall,
    collectPreviewCalls,
    classifyStakingCall,
} from '../call-labels';
import { isPlausibleCallDataHex } from '../constants';
import type { DecodedCallInfo } from '../messages';

describe('classifyStakingCall', () => {
    it.each([
        ['addStake', 'stake'],
        ['addStakeBurn', 'stake'],
        ['addStakeLimit', 'stake'],
        ['removeStake', 'unstake'],
        ['removeStakeLimit', 'unstake'],
        ['removeStakeFullLimit', 'unstake'],
        ['swapStake', 'swap'],
        ['swapStakeLimit', 'swap'],
        ['moveStake', 'move'],
        ['transferStake', 'transfer'],
    ] as const)('classifies %s as %s', (callName, kind) => {
        expect(classifyStakingCall(callName)).toBe(kind);
    });

    it.each(['recycleAlpha', 'burnAlpha', 'unknownCall', null, undefined] as const)(
        'treats non-staking-movement call %s as other',
        (callName) => {
            expect(classifyStakingCall(callName)).toBe('other');
        },
    );
});

describe('isRaoField', () => {
    it('matches snake_case names from the set', () => {
        expect(isRaoField('value')).toBe(true);
        expect(isRaoField('amount_staked')).toBe(true);
    });

    it('normalizes camelCase to snake_case before lookup', () => {
        expect(isRaoField('amountStaked')).toBe(true);
        expect(isRaoField('alphaAmount')).toBe(true);
    });

    it('rejects non-rao fields', () => {
        expect(isRaoField('dest')).toBe(false);
        expect(isRaoField('netuid')).toBe(false);
    });
});

describe('isAddressField', () => {
    it('matches snake_case names from the set', () => {
        expect(isAddressField('dest')).toBe(true);
        expect(isAddressField('origin_hotkey')).toBe(true);
    });

    it('normalizes camelCase to snake_case before lookup', () => {
        expect(isAddressField('originHotkey')).toBe(true);
        expect(isAddressField('destinationHotkey')).toBe(true);
    });

    it('rejects non-address fields', () => {
        expect(isAddressField('value')).toBe(false);
        expect(isAddressField('netuid')).toBe(false);
    });
});

describe('getHumanLabel', () => {
    it('returns label for known call', () => {
        expect(getHumanLabel('subtensorModule', 'addStake')).toBe('Stake');
    });

    it('returns null for unknown call', () => {
        expect(getHumanLabel('foo', 'bar')).toBeNull();
    });

    it('is case-insensitive via lowercase key', () => {
        expect(getHumanLabel('balances', 'transferKeepAlive')).toBe('Transfer TAO');
    });
});

describe('formatCallLabel', () => {
    it('appends the human label for a known call key', () => {
        expect(formatCallLabel('balances.transferKeepAlive')).toBe('balances.transferKeepAlive (Transfer TAO)');
    });

    it('returns the raw key unchanged for an unknown call key', () => {
        expect(formatCallLabel('foo.bar')).toBe('foo.bar');
    });

    it('looks up the label case-insensitively while preserving the original key casing', () => {
        expect(formatCallLabel('proxy.proxy')).toBe('proxy.proxy (Proxy call)');
    });
});

describe('summarizeCall', () => {
    it('returns label with amount for stake', () => {
        const call: DecodedCallInfo = {
            section: 'subtensorModule',
            method: 'addStake',
            args: [
                { name: 'hotkey', value: '5abc' },
                { name: 'netuid', value: '18' },
                { name: 'amountStaked', value: '1000000000' },
            ],
        };
        expect(summarizeCall(call)).toEqual({ label: 'Stake', detail: '1 TAO' });
    });

    it('returns label with Alpha for unstake on non-root subnet', () => {
        const call: DecodedCallInfo = {
            section: 'subtensorModule',
            method: 'removeStake',
            args: [
                { name: 'hotkey', value: '5abc' },
                { name: 'netuid', value: '7' },
                { name: 'amountUnstaked', value: '500000000' },
            ],
        };
        expect(summarizeCall(call)).toEqual({ label: 'Unstake', detail: '0.5 Alpha' });
    });

    it('returns batch label with count (plural)', () => {
        const call: DecodedCallInfo = {
            section: 'utility',
            method: 'batchAll',
            args: [],
            innerCalls: [
                { section: 'subtensorModule', method: 'addStake', args: [] },
                { section: 'subtensorModule', method: 'addStake', args: [] },
                { section: 'subtensorModule', method: 'addStake', args: [] },
            ],
        };
        expect(summarizeCall(call)).toEqual({ label: 'Batch all', detail: '3 calls' });
    });

    it('returns batch label with singular for 1 call', () => {
        const call: DecodedCallInfo = {
            section: 'utility',
            method: 'batchAll',
            args: [],
            innerCalls: [{ section: 'subtensorModule', method: 'addStake', args: [] }],
        };
        expect(summarizeCall(call)).toEqual({ label: 'Batch all', detail: '1 call' });
    });

    it('returns just label for proxy without amount', () => {
        const call: DecodedCallInfo = {
            section: 'proxy',
            method: 'proxy',
            args: [{ name: 'real', value: '5abc' }],
        };
        expect(summarizeCall(call)).toEqual({ label: 'Proxy call', detail: null });
    });

    it('returns null for unknown call', () => {
        const call: DecodedCallInfo = {
            section: 'unknown',
            method: 'doSomething',
            args: [],
        };
        expect(summarizeCall(call)).toBeNull();
    });

    it('returns just label when amount is non-numeric', () => {
        const call: DecodedCallInfo = {
            section: 'subtensorModule',
            method: 'addStake',
            args: [{ name: 'amountStaked', value: 'not-a-number' }],
        };
        expect(summarizeCall(call)).toEqual({ label: 'Stake', detail: null });
    });
});

describe('collectPreviewCalls', () => {
    it('collects up to 3 summaries from flat batch', () => {
        const root: DecodedCallInfo = {
            section: 'utility',
            method: 'batchAll',
            args: [],
            innerCalls: [
                {
                    section: 'subtensorModule',
                    method: 'addStake',
                    args: [{ name: 'amountStaked', value: '1000000000' }],
                },
                { section: 'balances', method: 'transferKeepAlive', args: [{ name: 'value', value: '2000000000' }] },
                { section: 'subtensorModule', method: 'removeStake', args: [] },
                { section: 'subtensorModule', method: 'addStake', args: [] },
                { section: 'subtensorModule', method: 'addStake', args: [] },
            ],
        };
        const result = collectPreviewCalls(root);
        expect(result).toHaveLength(3);
        expect(result[0]).toEqual({ label: 'Stake', detail: '1 TAO' });
        expect(result[1]).toEqual({ label: 'Transfer TAO', detail: '2 TAO' });
        expect(result[2]).toEqual({ label: 'Unstake', detail: null });
    });

    it('traverses nested structure in DFS order', () => {
        const root: DecodedCallInfo = {
            section: 'utility',
            method: 'batchAll',
            args: [],
            innerCalls: [
                {
                    section: 'proxy',
                    method: 'proxy',
                    args: [{ name: 'real', value: '5abc' }],
                    innerCalls: [{ section: 'subtensorModule', method: 'addStake', args: [] }],
                },
                { section: 'balances', method: 'transferKeepAlive', args: [] },
            ],
        };
        const result = collectPreviewCalls(root);
        expect(result).toEqual([
            { label: 'Proxy call', detail: null },
            { label: 'Stake', detail: null },
            { label: 'Transfer TAO', detail: null },
        ]);
    });

    it('returns empty array when all calls are unknown', () => {
        const root: DecodedCallInfo = {
            section: 'utility',
            method: 'batchAll',
            args: [],
            innerCalls: [
                { section: 'unknown', method: 'foo', args: [] },
                { section: 'unknown', method: 'bar', args: [] },
            ],
        };
        expect(collectPreviewCalls(root)).toEqual([]);
    });

    it('returns empty array when root has no innerCalls', () => {
        const root: DecodedCallInfo = {
            section: 'subtensorModule',
            method: 'addStake',
            args: [],
        };
        expect(collectPreviewCalls(root)).toEqual([]);
    });
});

describe('isPlausibleCallDataHex', () => {
    it('accepts a minimal 2-byte call (pallet + variant)', () => {
        expect(isPlausibleCallDataHex('0xabcd')).toBe(true);
    });

    it('accepts a realistic transfer call hex', () => {
        expect(isPlausibleCallDataHex('0x0603' + 'ff'.repeat(32) + '0700e8764817')).toBe(true);
    });

    it('rejects missing 0x prefix', () => {
        expect(isPlausibleCallDataHex('abcdef')).toBe(false);
    });

    it('rejects too short hex (less than 2 bytes)', () => {
        expect(isPlausibleCallDataHex('0xab')).toBe(false);
    });

    it('rejects odd-length hex (incomplete byte)', () => {
        expect(isPlausibleCallDataHex('0xabcde')).toBe(false);
    });

    it('rejects empty string', () => {
        expect(isPlausibleCallDataHex('')).toBe(false);
    });

    it('rejects bare 0x prefix', () => {
        expect(isPlausibleCallDataHex('0x')).toBe(false);
    });
});
