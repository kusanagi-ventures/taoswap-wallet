import { describe, expect, it } from 'vitest';
import {
    isRaoField,
    isAddressField,
    lendingAmountName,
    getHumanLabel,
    formatCallLabel,
    summarizeCall,
    collectPreviewCalls,
    classifyStakingCall,
    limitOrdersIn,
    placesLimitOrder,
    withOrderFacts,
} from '../call-labels';
import { isPlausibleCallDataHex } from '../constants';
import type { DecodedCallInfo, LimitOrder } from '../messages';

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
        ['moveStakeLimit', 'move'],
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

describe('lendingAmountName', () => {
    it("knows the Lending pallet's amounts in its own calls only", () => {
        expect(lendingAmountName('lending', 'collateral')).toBe('collateral');
        expect(lendingAmountName('lending', 'minTaoOut')).toBe('min_tao_out');
        expect(lendingAmountName('lending', 'netuid')).toBeNull();
        expect(lendingAmountName('lending', 'collateralShares')).toBeNull();
        expect(lendingAmountName('subtensorModule', 'q')).toBeNull();
        expect(lendingAmountName(undefined, 'collateral')).toBeNull();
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

    it.each([
        ['subtensorModule', 'redeemBasket', 'Redeem basket shares'],
        ['subtensorModule', 'stakeIntoBasket', 'Buy basket shares'],
        ['lending', 'closeBuyLongV2', 'Close long'],
        ['multisig', 'asMultiSafe', 'Multisig approve'],
    ])('names %s.%s', (section, method, label) => {
        expect(getHumanLabel(section, method)).toBe(label);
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

describe('placesLimitOrder', () => {
    const call = (section: string, method: string, ...innerCalls: DecodedCallInfo[]): DecodedCallInfo => ({
        section,
        method,
        args: [],
        innerCalls,
    });
    const order = call('limitOrders', 'authorizeOrder');
    const payment = call('balances', 'transferKeepAlive');

    it('is so of an order approved by a transaction, at any depth', () => {
        expect(placesLimitOrder(order)).toBe(true);
        expect(placesLimitOrder(call('utility', 'batchAll', payment, order))).toBe(true);
        expect(placesLimitOrder(call('proxy', 'proxy', call('utility', 'ifElse', payment, order)))).toBe(true);
    });

    it('is not so of a cancelled order, nor of any other call', () => {
        for (const other of [
            call('limitOrders', 'cancelOrder'),
            payment,
            call('utility', 'batchAll', payment, payment),
        ])
            expect(placesLimitOrder(other)).toBe(false);
        expect(placesLimitOrder({ section: 'balances', method: 'transferAll', args: [] })).toBe(false);
    });
});

describe('withOrderFacts', () => {
    it('gives each order its own facts, however they are carried, and leaves the rest of the call', () => {
        const order = (netuid: number, ...innerCalls: DecodedCallInfo[]): DecodedCallInfo => ({
            section: 'limitOrders',
            method: 'authorizeOrder',
            args: [{ name: 'order', value: String(netuid) }],
            limitOrder: { netuid } as LimitOrder,
            ...(innerCalls.length > 0 ? { innerCalls } : {}),
        });
        const payment = { section: 'balances', method: 'transferAll', args: [] };
        const root = {
            section: 'utility',
            method: 'batchAll',
            args: [],
            innerCalls: [payment, { ...payment, innerCalls: [order(1, order(2)), order(3)] }, order(4)],
        };
        const facts = limitOrdersIn(root).map(({ netuid }) => ({
            subnetName: `Subnet ${netuid}`,
            sellsWholePosition: netuid === 3,
        }));
        expect(facts).toHaveLength(4);
        const told = withOrderFacts(root, facts);
        expect(limitOrdersIn(told)).toEqual(facts.map((fact, i) => ({ netuid: i + 1, ...fact })));
        const bare = (call: DecodedCallInfo): DecodedCallInfo => ({
            ...call,
            ...(call.limitOrder ? { limitOrder: { netuid: call.limitOrder.netuid } as LimitOrder } : {}),
            ...(call.innerCalls ? { innerCalls: call.innerCalls.map(bare) } : {}),
        });
        expect(bare(told)).toEqual(root);
    });
});

describe('summarizeCall', () => {
    it('names the validator a move goes to', () => {
        const args = [
            { name: 'origin_hotkey', value: '5Origin' },
            { name: 'destination_hotkey', value: '5Destination' },
            { name: 'origin_netuid', value: '1' },
            { name: 'destination_netuid', value: '2' },
            { name: 'alpha_amount', value: '1000000000' },
        ];
        expect(summarizeCall({ section: 'subtensorModule', method: 'moveStake', args })).toMatchObject({
            party: '5Destination',
            detail: '1 Alpha',
        });
    });

    it('says All for a sale of the whole position, as its own card does', () => {
        const args = [
            { name: 'hotkey', value: '5abc' },
            { name: 'netuid', value: '18' },
            { name: 'amount_unstaked', value: '18446744073709551615' },
        ];
        expect(summarizeCall({ section: 'subtensorModule', method: 'removeStake', args }).detail).toBe('All');
        const moved = args.map((arg) => (arg.name === 'amount_unstaked' ? { ...arg, name: 'alpha_amount' } : arg));
        expect(summarizeCall({ section: 'subtensorModule', method: 'moveStake', args: moved }).detail).toMatch(/^18/);
    });

    it('says how many basket shares a sale takes, never what it must bring as their amount', () => {
        const sale = (shares: string) =>
            summarizeCall({
                section: 'subtensorModule',
                method: 'redeemBasket',
                args: [
                    { name: 'hotkey', value: '5abc' },
                    { name: 'shares', value: shares },
                    { name: 'minTaoOut', value: '1234000000' },
                ],
            });
        expect(sale('2953337271')).toEqual({
            label: 'Redeem basket shares',
            detail: '2,953,337,271 shares',
            party: '5abc',
        });
        expect(sale('').detail).toBe('All');
    });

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
        expect(summarizeCall(call)).toEqual({ label: 'Stake', detail: '1 TAO', party: '5abc' });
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
        expect(summarizeCall(call)).toEqual({ label: 'Unstake', detail: '0.5 Alpha', party: '5abc' });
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
        expect(summarizeCall(call)).toEqual({ label: 'Batch all', detail: '3 calls', party: null });
    });

    it('returns batch label with singular for 1 call', () => {
        const call: DecodedCallInfo = {
            section: 'utility',
            method: 'batchAll',
            args: [],
            innerCalls: [{ section: 'subtensorModule', method: 'addStake', args: [] }],
        };
        expect(summarizeCall(call)).toEqual({ label: 'Batch all', detail: '1 call', party: null });
    });

    it('returns just label for proxy without amount', () => {
        const call: DecodedCallInfo = {
            section: 'proxy',
            method: 'proxy',
            args: [{ name: 'real', value: '5abc' }],
        };
        expect(summarizeCall(call)).toEqual({ label: 'Proxy call', detail: null, party: '5abc' });
    });

    it('says what it can of a call without a label', () => {
        const args = [
            { name: 'hotkey', value: '5hot' },
            { name: 'destinationColdkey', value: '5cold' },
            { name: 'alphaAmount', value: '3000000000' },
        ];
        expect(summarizeCall({ section: 'subtensorModule', method: 'transferStakeAndHotkey', args })).toEqual({
            label: 'subtensorModule.transferStakeAndHotkey',
            detail: '3 Alpha',
            party: '5cold',
        });
    });

    it.each(['transferKeepAlive', 'transferAllowDeath'])(
        'gives the amount and the recipient of balances.%s',
        (method) => {
            const args = [
                { name: 'dest', value: '5abc' },
                { name: 'value', value: '9000000000' },
            ];
            const paid = { label: 'Transfer TAO', detail: '9 TAO', party: '5abc' };
            expect(summarizeCall({ section: 'balances', method, args })).toEqual(paid);
        },
    );

    it('never takes a price for an amount', () => {
        const args = [
            { name: 'netuid', value: '7' },
            { name: 'limitPrice', value: '50000000' },
        ];
        expect(summarizeCall({ section: 'subtensorModule', method: 'removeStakeFullLimit', args }).detail).toBeNull();
    });

    it('returns just label when amount is non-numeric', () => {
        const call: DecodedCallInfo = {
            section: 'subtensorModule',
            method: 'addStake',
            args: [{ name: 'amountStaked', value: 'not-a-number' }],
        };
        expect(summarizeCall(call)).toEqual({ label: 'Stake', detail: null, party: null });
    });
});

describe('summarizeCall on lending calls', () => {
    it.each([
        [
            'openShort',
            'q',
            '5000000000',
            'collateral',
            '64192931325',
            { label: 'Open short', detail: '64.192931325 TAO', party: null },
        ],
        [
            'openBuyLong',
            'liftedTao',
            '1000000000',
            'collateralAlpha',
            '551594100000',
            { label: 'Open long', detail: '551.5941 Alpha', party: null },
        ],
    ])('previews %s by its collateral', (method, debt, owed, name, value, preview) => {
        const args = [
            { name: 'netuid', value: '66' },
            { name: debt, value: owed },
            { name, value },
        ];
        expect(summarizeCall({ section: 'lending', method, args })).toEqual(preview);
    });

    it('gives a close no amount: the one it carries is only its bound', () => {
        const args = [
            { name: 'netuid', value: '66' },
            { name: 'maxTaoIn', value: '21000000000' },
        ];
        expect(summarizeCall({ section: 'lending', method: 'closeShort', args })).toEqual({
            label: 'Close short',
            detail: null,
            party: null,
        });
    });

    it.each(['collateralShares', 'alphaAmount'])('gives no unit to %s, which it does not know', (name) => {
        const args = [{ name, value: '135000000000' }];
        expect(summarizeCall({ section: 'lending', method: 'openBuyLong', args })?.detail).toBeNull();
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
        expect(result[0]).toEqual({ label: 'Stake', detail: '1 TAO', party: null });
        expect(result[1]).toEqual({ label: 'Transfer TAO', detail: '2 TAO', party: null });
        expect(result[2]).toEqual({ label: 'Unstake', detail: null, party: null });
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
            { label: 'Proxy call', detail: null, party: '5abc' },
            { label: 'Stake', detail: null, party: null },
            { label: 'Transfer TAO', detail: null, party: null },
        ]);
    });

    it('names a call it has no label for', () => {
        const root: DecodedCallInfo = {
            section: 'utility',
            method: 'batchAll',
            args: [],
            innerCalls: [
                { section: 'evm', method: 'withdraw', args: [] },
                { section: 'balances', method: 'transferAll', args: [] },
            ],
        };
        expect(collectPreviewCalls(root)).toEqual([
            { label: 'evm.withdraw', detail: null, party: null },
            { label: 'Transfer all TAO', detail: null, party: null },
        ]);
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
