import { beforeAll, describe, expect, it } from 'vitest';
import { i18n } from '../../../i18n';
import frApproval from '../../../i18n/locales/fr/approval.json';
import { setupI18nForTests } from '../../../i18n/test-setup';
import type { LimitOrder } from '../../../shared/messages';
import { formatCallArgs } from '../format';
import { formatLimitOrder, limitOrderNotes } from '../limit-order';

const SIGNER = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const VALIDATOR = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const PAID = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy';
const RELAYER = '5HGjWAeFDfFCWPsjFQdVV2Msvz2XtMktvgocEZcCj68kUMaw';
const PROVIDER = '0x45f717633d8208dcd278926284b5c50fd6d821733f39affb8efc4c8c51f9a774';
/** Two real orders, their accounts apart: a take-profit of the first version, and a stop of the second. */
const TAKE_PROFIT: LimitOrder = {
    type: 'TakeProfit',
    signer: SIGNER,
    netuid: 118,
    hotkey: VALIDATOR,
    amount: { rao: '2028355366532' },
    limitPriceRao: '2875800',
    worstPriceRao: '2861421',
    expiresAt: '1799759373865',
    feePpb: 0,
    feeRecipient: PAID,
    relayers: [RELAYER],
    allowsPartialFills: true,
    feedsLinkedOrder: false,
    nonce: '3',
    chainId: '964',
};
const STOP: LimitOrder = {
    ...TAKE_PROFIT,
    type: 'StopLoss',
    netuid: 74,
    amount: { ofOrder: PROVIDER, ppb: 999_999_000 },
    limitPriceRao: '5805901',
    worstPriceRao: '5515606',
    expiresAt: '1813694516675',
    feePpb: 3_000_000,
    allowsPartialFills: false,
};
const said = (order: LimitOrder) =>
    formatLimitOrder(order).map(({ label, value, lines }) => [label, lines ? lines.join(' + ') : value]);

beforeAll(setupI18nForTests);

describe('the terms of an order, one a line', () => {
    it('are said whole for a take-profit of the first version', () => {
        expect(said({ ...TAKE_PROFIT, subnetName: 'HODL', validatorName: 'Kusanagi' })).toEqual([
            ['Order', 'Take-profit: sells if the price rises to the limit'],
            ['Signer', SIGNER],
            ['Amount', '2028.355366532 Alpha'],
            ['Subnet', 'SN118 HODL'],
            ['Validator', `Kusanagi + ${VALIDATOR}`],
            ['Limit price', '0.0028758 TAO/Alpha'],
            ['Worst price', '0.002861421 TAO/Alpha'],
            ['Expires', expect.stringMatching(/^Jan \d+, 2027, /)],
            ['Fee', 'None'],
            ['Who can execute it', RELAYER],
            ['Partial fills', 'Yes'],
            ['Nonce', '3'],
            ['Chain ID', '964'],
        ]);
    });

    it('are said whole for a stop on what another order brings, before the node names anything', () => {
        expect(said(STOP)).toEqual([
            ['Order', 'Stop-loss: sells if the price falls to the limit'],
            ['Signer', SIGNER],
            ['Amount', `99.9999% of what order ${PROVIDER} brings`],
            ['Subnet', 'SN74'],
            ['Validator', VALIDATOR],
            ['Limit price', '0.005805901 TAO/Alpha'],
            ['Worst price', '0.005515606 TAO/Alpha'],
            ['Expires', expect.stringMatching(/^Jun \d+, 2027, /)],
            ['Fee', '0.3% of the TAO traded'],
            ['Fee goes to', PAID],
            ['Who can execute it', RELAYER],
            ['Partial fills', 'No'],
            ['Nonce', '3'],
            ['Chain ID', '964'],
        ]);
    });

    const row = (label: string, order: Partial<LimitOrder>) =>
        said({ ...TAKE_PROFIT, ...order }).find(([name]) => name === label)?.[1];

    it.each<[string, string, Partial<LimitOrder>, string]>([
        ['TAO for a purchase', 'Amount', { type: 'LimitBuy', amount: { rao: '10000000000' } }, '10 TAO'],
        ['a purchase', 'Order', { type: 'LimitBuy' }, 'Limit buy: buys if the price falls to the limit'],
        ['any price', 'Limit price', { type: 'LimitBuy', limitPriceRao: '18446744073709551615' }, 'No limit'],
        ['any price', 'Limit price', { limitPriceRao: '0' }, 'No limit'],
        [
            'a stop that always sells',
            'Limit price',
            { type: 'StopLoss', limitPriceRao: '18446744073709551615' },
            'No limit',
        ],
        ['a stop at nothing', 'Limit price', { type: 'StopLoss', limitPriceRao: '0' }, '0 TAO/Alpha'],
        ['a sale at any price', 'Worst price', { worstPriceRao: null }, 'No limit'],
        ['a sale for nothing', 'Worst price', { worstPriceRao: '0' }, 'No limit'],
        [
            'a purchase at any price',
            'Worst price',
            { type: 'LimitBuy', worstPriceRao: '18446744073709551615' },
            'No limit',
        ],
        ['a date that no calendar holds', 'Expires', { expiresAt: '18446744073709551615' }, 'Never'],
        ['the least fee there is', 'Fee', { feePpb: 1 }, '0.0000001% of the TAO traded'],
        ['a whole fee', 'Fee', { feePpb: 1_000_000_000 }, '100% of the TAO traded'],
        ['anyone', 'Who can execute it', { relayers: null }, 'Anyone'],
        ['nobody', 'Who can execute it', { relayers: [] }, 'No one'],
        ['several', 'Who can execute it', { relayers: [RELAYER, PAID] }, `${RELAYER} + ${PAID}`],
        [
            'a chain of orders',
            'Linked order',
            { feedsLinkedOrder: true },
            'Another order can spend what this one brings',
        ],
    ])('say %s', (_, label, order, expected) => {
        expect(row(label, order)).toBe(expected);
    });

    it('take the place of the argument, its nonce included', () => {
        const rows = formatCallArgs(
            [{ name: 'order', value: 'Authorized(…)', parts: ['Authorized', 'nonce: 3'] }],
            undefined,
            { section: 'limitOrders', method: 'authorizeOrder', limitOrder: STOP },
        );
        expect(rows).toEqual(formatLimitOrder(STOP));
        expect(rows).toContainEqual(expect.objectContaining({ label: 'Nonce', value: '3' }));
    });

    it('write the date in the language of the wallet', async () => {
        i18n.addResourceBundle('fr', 'approval', frApproval);
        await i18n.changeLanguage('fr');
        try {
            expect(row('Expire', {})).toMatch(/janv\. 2027/);
        } finally {
            await i18n.changeLanguage('en');
        }
    });
});

describe('what an order raises above its terms', () => {
    const UNREAD = 'Your position on SN118 could not be read: this order may sell all of it.';
    it.each<[string, Partial<LimitOrder>, string[]]>([
        ['a part of a position', { sellsWholePosition: false }, []],
        ['a position that is not read', {}, [UNREAD]],
        ['a purchase', { type: 'LimitBuy' }, []],
        ['a share of what another order brings', { amount: { ofOrder: PROVIDER, ppb: 1 } }, []],
        ['a fee', { sellsWholePosition: false, feePpb: 3_000_000 }, [`0.3% of the TAO traded goes to ${PAID}.`]],
        [
            'a whole position',
            { sellsWholePosition: true, subnetName: 'HODL' },
            ['This order can sell all, or nearly all, of your position on SN118 HODL.'],
        ],
    ])('%s', (_, order, notes) => {
        expect(limitOrderNotes({ ...TAKE_PROFIT, ...order })).toEqual(notes);
    });

    it('both, each on a line of its own', () => {
        expect(limitOrderNotes({ ...STOP, sellsWholePosition: true })).toHaveLength(2);
    });
});
