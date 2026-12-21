import { describe, expect, it } from 'vitest';
import { formatCallArgs, MAX_ARG_VALUE_LENGTH } from '../format';
import { resolveAmountUnit } from '../../../shared/call-labels';

describe('resolveAmountUnit', () => {
    it('returns TAO for non-subtensorModule pallet', () => {
        expect(resolveAmountUnit('balances', 'transferKeepAlive', [])).toBe('TAO');
    });

    it('returns TAO for addStake (TAO-input method)', () => {
        expect(resolveAmountUnit('subtensorModule', 'addStake', [{ name: 'netuid', value: '18' }])).toBe('TAO');
    });

    it('returns TAO for addStakeBurn (TAO-input method)', () => {
        expect(resolveAmountUnit('subtensorModule', 'addStakeBurn', [{ name: 'netuid', value: '5' }])).toBe('TAO');
    });

    it('returns TAO for addStakeLimit (TAO-input method)', () => {
        expect(resolveAmountUnit('subtensorModule', 'addStakeLimit', [{ name: 'netuid', value: '1' }])).toBe('TAO');
    });

    it('returns Alpha for removeStake on non-root subnet', () => {
        expect(resolveAmountUnit('subtensorModule', 'removeStake', [{ name: 'netuid', value: '18' }])).toBe('Alpha');
    });

    it('returns Alpha for swapStake on non-root subnet', () => {
        expect(resolveAmountUnit('subtensorModule', 'swapStake', [{ name: 'netuid', value: '7' }])).toBe('Alpha');
    });

    it('returns Alpha for recycleAlpha', () => {
        expect(resolveAmountUnit('subtensorModule', 'recycleAlpha', [{ name: 'netuid', value: '3' }])).toBe('Alpha');
    });

    it('returns TAO for removeStake on root subnet (netuid 0)', () => {
        expect(resolveAmountUnit('subtensorModule', 'removeStake', [{ name: 'netuid', value: '0' }])).toBe('TAO');
    });

    it('returns Alpha for subtensorModule method without netuid arg', () => {
        expect(resolveAmountUnit('subtensorModule', 'removeStake', [])).toBe('Alpha');
    });

    it('handles camelCase netuid arg name', () => {
        expect(resolveAmountUnit('subtensorModule', 'removeStake', [{ name: 'netuid', value: '0' }])).toBe('TAO');
    });
});

describe('formatCallArgs', () => {
    it('returns empty array for empty args', () => {
        expect(formatCallArgs([])).toEqual([]);
    });

    it('formats address field with account resolution', () => {
        const result = formatCallArgs(
            [{ name: 'dest', value: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY' }],
            [{ address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', label: 'Alice' }],
        );
        expect(result).toHaveLength(1);
        expect(result[0].kind).toBe('address');
        expect(result[0].value).toBe('Alice');
        expect(result[0].rawValue).toBe('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY');
    });

    it('formats address field with truncation when no accounts', () => {
        const addr = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
        const result = formatCallArgs([{ name: 'dest', value: addr }]);
        expect(result[0].kind).toBe('address');
        expect(result[0].value).toContain('...');
        expect(result[0].rawValue).toBe(addr);
    });

    it('formats rao field as TAO amount without callContext', () => {
        const result = formatCallArgs([{ name: 'amountStaked', value: '1000000000' }]);
        expect(result).toHaveLength(1);
        expect(result[0].kind).toBe('amount');
        expect(result[0].value).toContain('TAO');
        expect(result[0].rawValue).toBe('1000000000');
    });

    it('shows TAO for addStake with callContext', () => {
        const result = formatCallArgs(
            [
                { name: 'amountStaked', value: '1000000000' },
                { name: 'netuid', value: '18' },
            ],
            undefined,
            { section: 'subtensorModule', method: 'addStake' },
        );
        const amount = result.find((a) => a.kind === 'amount');
        expect(amount!.value).toContain('TAO');
    });

    it('shows Alpha for removeStake with callContext', () => {
        const result = formatCallArgs(
            [
                { name: 'amountStaked', value: '1000000000' },
                { name: 'netuid', value: '18' },
            ],
            undefined,
            { section: 'subtensorModule', method: 'removeStake' },
        );
        const amount = result.find((a) => a.kind === 'amount');
        expect(amount!.value).toContain('Alpha');
        expect(amount!.value).not.toContain('TAO');
    });

    it('shows TAO for removeStake on root subnet (netuid 0)', () => {
        const result = formatCallArgs(
            [
                { name: 'amountStaked', value: '1000000000' },
                { name: 'netuid', value: '0' },
            ],
            undefined,
            { section: 'subtensorModule', method: 'removeStake' },
        );
        const amount = result.find((a) => a.kind === 'amount');
        expect(amount!.value).toContain('TAO');
    });

    it('shows TAO for non-subtensor pallet with callContext', () => {
        const result = formatCallArgs([{ name: 'value', value: '5000000000' }], undefined, {
            section: 'balances',
            method: 'transferKeepAlive',
        });
        const amount = result.find((a) => a.kind === 'amount');
        expect(amount!.value).toContain('TAO');
    });

    it('gives each amount of a lending call its own unit', () => {
        const result = formatCallArgs(
            [
                { name: 'netuid', value: '66' },
                { name: 'q', value: '3214526339043' },
                { name: 'collateral', value: '64192931325' },
                { name: 'minTaoOut', value: '19848000000' },
            ],
            undefined,
            { section: 'lending', method: 'openShort' },
        );
        expect(result.map(({ label, value }) => [label, value])).toEqual([
            ['Subnet', '66'],
            ['Alpha borrowed', '3214.526339043 Alpha'],
            ['Collateral you lock', '64.192931325 TAO'],
            ['Sale brings at least', '19.848 TAO'],
        ]);
    });

    it('gives no unit to an amount of a lending call it does not know', () => {
        const [amount] = formatCallArgs([{ name: 'alphaAmount', value: '135000000000' }], undefined, {
            section: 'lending',
            method: 'openBuyLong',
        });
        expect(amount).toMatchObject({ value: '135000000000', kind: 'plain' });
    });

    it('tells root stake from TAO, and a bound that binds nothing', () => {
        const only = (method: string, name: string, value: string) =>
            formatCallArgs([{ name, value }], undefined, { section: 'lending', method })[0];
        expect(only('openShortWithRootStake', 'collateral', '1000000000')).toMatchObject({
            label: 'Root stake you lock',
            value: '1 TAO',
        });
        expect(only('closeShort', 'maxTaoIn', '18446744073709551615')).toMatchObject({
            label: 'Buy-back costs at most',
            value: 'No limit',
            rawValue: '18446744073709551615',
        });
    });

    it('falls back to plain for rao field with non-numeric value', () => {
        const result = formatCallArgs([{ name: 'amountStaked', value: 'not-a-number' }]);
        expect(result).toHaveLength(1);
        expect(result[0].kind).toBe('plain');
    });

    it('formats plain field with truncation', () => {
        const longValue = 'a'.repeat(50);
        const result = formatCallArgs([{ name: 'netuid', value: longValue }]);
        expect(result).toHaveLength(1);
        expect(result[0].kind).toBe('plain');
        expect(result[0].value).toContain('...');
    });

    it('skips arg values longer than MAX_ARG_VALUE_LENGTH', () => {
        const result = formatCallArgs([{ name: 'data', value: 'x'.repeat(MAX_ARG_VALUE_LENGTH + 1) }]);
        expect(result).toEqual([]);
    });

    it('humanizes arg names', () => {
        const result = formatCallArgs([{ name: 'hotkey', value: '5abc' }]);
        expect(result[0].label).not.toBe('hotkey');
    });

    it('handles multiple args of different kinds', () => {
        const result = formatCallArgs([
            { name: 'dest', value: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY' },
            { name: 'amountStaked', value: '2000000000' },
            { name: 'netuid', value: '18' },
        ]);
        expect(result).toHaveLength(3);
        expect(result[0].kind).toBe('address');
        expect(result[1].kind).toBe('amount');
        expect(result[2].kind).toBe('plain');
    });
});
