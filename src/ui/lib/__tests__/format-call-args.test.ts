import { describe, expect, it } from 'vitest';
import { formatCallArgs } from '../format';
import { resolveAmountUnit } from '../../../shared/call-labels';

describe('resolveAmountUnit', () => {
    const on = (netuid: string) => [{ name: 'netuid', value: netuid }];
    const between = (from: string, to: string) => [
        { name: 'originNetuid', value: from },
        { name: 'destinationNetuid', value: to },
    ];
    it.each([
        ['balances', 'transferKeepAlive', [], 'value', 'TAO'],
        ['subtensorModule', 'addStake', on('18'), 'amountStaked', 'TAO'],
        ['subtensorModule', 'addStakeAndLock', on('7'), 'amountStaked', 'TAO'],
        ['subtensorModule', 'addStakeBurn', on('5'), 'amount', 'TAO'],
        ['subtensorModule', 'addStakeBurn', on('5'), 'limit', 'TAO/Alpha'],
        ['subtensorModule', 'removeStake', on('18'), 'amountUnstaked', 'Alpha'],
        ['subtensorModule', 'removeStake', on('0'), 'amountUnstaked', 'TAO'],
        ['subtensorModule', 'removeStake', [], 'amountUnstaked', 'Alpha'],
        ['subtensorModule', 'recycleAlpha', on('3'), 'amount', 'Alpha'],
        ['subtensorModule', 'swapStake', between('7', '0'), 'alphaAmount', 'Alpha'],
        ['subtensorModule', 'swapStake', between('0', '7'), 'alphaAmount', 'TAO'],
        ['subtensorModule', 'transferGamma', on('7'), 'amount', 'Gamma'],
        ['subtensorModule', 'mintGamma', on('7'), 'amount', 'TAO'],
        ['subtensorModule', 'addStakeLimit', on('1'), 'limitPrice', 'TAO/Alpha'],
        ['subtensorModule', 'removeStakeFullLimit', on('1'), 'limitPrice', 'TAO/Alpha'],
        ['subtensorModule', 'swapStakeLimit', between('7', '9'), 'limitPrice', 'Alpha/Alpha'],
        ['subtensorModule', 'swapStakeLimit', between('0', '9'), 'limitPrice', 'Alpha/TAO'],
        ['subtensorModule', 'swapStakeLimit', between('7', '0'), 'limitPrice', 'TAO/Alpha'],
        ['subtensorModule', 'registerLimit', on('7'), 'limitPrice', 'TAO'],
    ] as const)('%s.%s %j: %s in %s', (section, method, args, name, unit) => {
        expect(resolveAmountUnit(section, method, args, name)).toBe(unit);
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
                { name: 'amountUnstaked', value: '1000000000' },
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
        expect(only('closeBuyLongV2', 'maxTaoIn', '1500000000')).toMatchObject({
            label: 'Your balance adds at most',
            value: '1.5 TAO',
        });
    });

    it('counts the shares of a basket that a sale takes, or says it takes them all', () => {
        const sale = (shares: string) =>
            formatCallArgs(
                [
                    { name: 'hotkey', value: '5abc' },
                    { name: 'shares', value: shares },
                    { name: 'minTaoOut', value: '1234000000' },
                ],
                undefined,
                { section: 'subtensorModule', method: 'redeemBasket' },
            ).map(({ label, value }) => [label, value]);
        expect(sale('2953337271')).toEqual([
            ['Hotkey', '5abc'],
            ['Shares', '2,953,337,271'],
            ['Sale brings at least', '1.234 TAO'],
        ]);
        expect(sale('')[1]).toEqual(['Shares', 'All']);
    });

    it('says in words a sale of the whole position and a trade without a price limit', () => {
        const only = (method: string, name: string, value: string) =>
            formatCallArgs([{ name, value }], undefined, { section: 'subtensorModule', method })[0].value;
        const all = '18446744073709551615';
        expect(only('removeStakeLimit', 'amountUnstaked', all)).toBe('All');
        expect(only('removeStakeLimit', 'limitPrice', '0')).toBe('No limit');
        expect(only('addStakeLimit', 'limitPrice', all)).toBe('No limit');
        expect(only('swapStakeLimit', 'limitPrice', '0')).toBe('No limit');
        expect(only('removeStakeFullLimit', 'limitPrice', '')).toBe('No limit');
        expect(only('addStakeAndLock', 'limitPrice', '')).toBe('No limit');
        expect(only('addStakeBurn', 'limit', '')).toBe('No limit');
        expect(only('addStakeBurn', 'limit', '12000000')).toBe('0.012 TAO/Alpha');
        expect(only('removeStake', 'amountUnstaked', '')).toBe('');
        // The chain caps no move at what is held, and a registration's limit is the most it may cost.
        expect(only('moveStake', 'alphaAmount', all)).toMatch(/^18/);
        expect(only('registerLimit', 'limitPrice', '0')).toMatch(/^0 /);
        expect(only('removeStakeLimit', 'limitPrice', '12000000')).toMatch(/^0\.012 /);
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

    // Dropped without a word, it left the approval of a long remark or identity looking complete.
    it('shows an argument however long it is, cut, with the whole of it to copy', () => {
        const value = 'x'.repeat(5_000);
        const [row] = formatCallArgs([{ name: 'data', value }]);
        expect(row).toMatchObject({ kind: 'plain', rawValue: value, value: 'xxxxxxxxxx...xxxxxxxx' });
    });

    it('gives each part of an argument that would be cut, and nothing more of one that is whole', () => {
        const children = [
            '50%: 5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
            '1%: 5DAAnrj7VHTznn2AWBemMuyBwZWs6F',
        ];
        const [cut, whole] = formatCallArgs([
            { name: 'children', value: children.join(', '), parts: children },
            { name: 'subnets', value: '1, 2, 3', parts: ['1, 2, 3'] },
        ]);
        expect(cut.lines).toEqual(children);
        expect(whole).toMatchObject({ value: '1, 2, 3' });
        expect(whole.lines).toBeUndefined();
    });

    it('leaves a nested call to its own row once it is decoded, and shows it when it is not', () => {
        const args = [
            { name: 'real', value: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY' },
            { name: 'call', value: 'Balances(transfer_keep_alive(...))' },
            { name: 'forceProxyType', value: '' },
        ];
        const wrapper = { section: 'proxy', method: 'proxy' };
        const labels = (innerCalls: unknown[]) =>
            formatCallArgs(args, undefined, { ...wrapper, innerCalls }).map(({ rawValue }) => rawValue);
        expect(labels([{}])).toEqual([args[0].value]);
        expect(labels([])).toEqual(args.map(({ value }) => value));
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
