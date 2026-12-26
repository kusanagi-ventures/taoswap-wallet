// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { DecodedCallInfo, LimitOrder } from '../../../../../shared/messages';
import { KIND, type TransactionDescription, type VaultAccountPublicInfo } from '../../../../../shared/types';
import { setupI18nForTests } from '../../../../../i18n/test-setup';
import { TransactionCard } from '../TransactionCard';

vi.stubGlobal('chrome', {
    storage: { local: { get: vi.fn().mockResolvedValue({}), set: vi.fn().mockResolvedValue(undefined) } },
    i18n: { getUILanguage: () => 'en' },
});

beforeAll(async () => {
    await setupI18nForTests();
});

const SIGNER_ADDRESS = '5GTZtWVdKjQjBhVfHCksMi3gHnbJNEvsNmR3JnDpkuX9NjnX';
const HOTKEY_ADDRESS = '5DZmXqC4MQB9kgJi5mJMtNfHY2vJTDwXGLgAhUcT6dfYsFqp';
const DESTINATION_HOTKEY_ADDRESS = '5FHwAwGuwEYqYtGEUbSbPTmS5Xe1cPe7QSsh6J6n2AvabuPV';

const accounts: VaultAccountPublicInfo[] = [
    {
        id: 'signer',
        label: 'Signer',
        address: SIGNER_ADDRESS,
        createdAt: '2024-01-01T00:00:00.000Z',
        signer: { kind: KIND.software },
    },
    {
        id: 'validator-a',
        label: 'Validator A',
        address: HOTKEY_ADDRESS,
        createdAt: '2024-01-01T00:00:00.000Z',
        signer: { kind: KIND.watch_only },
    },
    {
        id: 'validator-b',
        label: 'Validator B',
        address: DESTINATION_HOTKEY_ADDRESS,
        createdAt: '2024-01-01T00:00:00.000Z',
        signer: { kind: KIND.watch_only },
    },
];

function stakingDescription(
    overrides: Partial<NonNullable<TransactionDescription['staking']>> = {},
): TransactionDescription {
    return {
        transfer: null,
        staking: {
            callName: 'addStakeLimit',
            label: 'Stake (Limit)',
            amountTao: '1',
            amountRao: '1000000000',
            hotkeyAddress: HOTKEY_ADDRESS,
            netuid: 18,
            ...overrides,
        },
        lending: [],
        mevShield: false,
        batchLabel: null,
    };
}

afterEach(cleanup);

describe('TransactionCard staking details', () => {
    it('renders the archive-style amount summary for a full staking review', () => {
        const { container } = render(
            <TransactionCard
                description={stakingDescription()}
                signingAddress={SIGNER_ADDRESS}
                accounts={accounts}
                isRaw={false}
                decodedCall={{ palletName: 'SubtensorModule', callName: 'addStakeLimit' }}
            />,
        );

        expect(container.textContent).toContain('Stake (Limit)');
        expect(container.textContent).toContain('1TAO');
        expect(container.textContent).toContain('SubtensorModule.addStakeLimit');
    });

    it('keeps staking subnet and validator visible in compact approval confirm', () => {
        const { container } = render(
            <TransactionCard
                description={stakingDescription()}
                signingAddress={SIGNER_ADDRESS}
                accounts={accounts}
                isRaw={false}
                compact
            />,
        );

        expect(screen.queryByText('From')).toBeNull();
        expect(screen.getByText('Hotkey')).toBeTruthy();
        expect(screen.getByText('Validator A')).toBeTruthy();
        expect(container.textContent).toContain('SN18');
    });

    it('keeps swap destination subnet and validator visible in compact approval confirm', () => {
        const { container } = render(
            <TransactionCard
                description={stakingDescription({
                    callName: 'swapStakeLimit',
                    label: 'Swap Stake (Limit)',
                    destinationHotkeyAddress: DESTINATION_HOTKEY_ADDRESS,
                    destinationNetuid: 19,
                })}
                signingAddress={SIGNER_ADDRESS}
                accounts={accounts}
                isRaw={false}
                compact
            />,
        );

        expect(screen.getByText('Validator A')).toBeTruthy();
        expect(screen.getByText('Validator B')).toBeTruthy();
        expect(container.textContent).toContain('SN18');
        expect(container.textContent).toContain('SN19');
    });

    it('shows an explicit unavailable amount instead of crashing when amountRao is malformed', () => {
        const { container } = render(
            <TransactionCard
                description={stakingDescription({ amountRao: 'not-a-number' })}
                signingAddress={SIGNER_ADDRESS}
                accounts={accounts}
                isRaw={false}
            />,
        );

        expect(container.textContent).toContain('Amount unavailable');
        expect(container.textContent).not.toContain('All');
    });
});

describe('TransactionCard amounts', () => {
    it.each([
        ['removeStakeFullLimit', '0', 'All'],
        ['removeStake', '0', '0Alpha'],
        ['addStake', '0', '0TAO'],
        ['removeStakeLimit', '1000000000', '1Alpha'],
        ['removeStakeLimit', '18446744073709551615', 'All'],
    ])('%s of %s rao: %s', (callName, amountRao, shown) => {
        const amountTao = String(Number(amountRao) / 1e9);
        const { container } = render(
            <TransactionCard
                description={stakingDescription({ callName, amountRao, amountTao })}
                signingAddress={SIGNER_ADDRESS}
                accounts={accounts}
                isRaw={false}
            />,
        );
        expect(container.querySelector('.sign-amount-card__figure')?.textContent).toBe(shown);
    });
});

describe('TransactionCard limit', () => {
    const limitOf = (staking: Partial<NonNullable<TransactionDescription['staking']>>) => {
        render(
            <TransactionCard
                description={stakingDescription(staking)}
                signingAddress={SIGNER_ADDRESS}
                accounts={accounts}
                isRaw={false}
                compact
            />,
        );
        return screen.queryByText('Limit Price')?.parentElement!.textContent;
    };

    it.each([
        ['a buy', { limitPriceRao: '12345678' }, 'Limit Price0.012345678 TAO/Alpha'],
        ['a sale', { callName: 'removeStakeLimit', limitPriceRao: '500000000' }, 'Limit Price0.5 TAO/Alpha'],
        [
            'a swap',
            { callName: 'swapStakeLimit', destinationNetuid: 19, limitPriceRao: '1500000000' },
            'Limit Price1.5 Alpha/Alpha',
        ],
        [
            'a swap to root',
            { callName: 'swapStakeLimit', destinationNetuid: 0, limitPriceRao: '1' },
            'Limit Price0.000000001 TAO/Alpha',
        ],
        ['a whole sale without one', { callName: 'removeStakeFullLimit', limitPriceRao: null }, 'Limit PriceNo limit'],
        ['a sale at any price', { callName: 'removeStakeLimit', limitPriceRao: '0' }, 'Limit PriceNo limit'],
        ['a buy at any price', { limitPriceRao: '18446744073709551615' }, 'Limit PriceNo limit'],
        ['a call that takes none', { callName: 'addStake' }, undefined],
    ])('of %s', (_, staking, shown) => {
        expect(limitOf(staking)).toBe(shown);
    });
});

describe('TransactionCard through a proxy', () => {
    const paid = { recipientAddress: DESTINATION_HOTKEY_ADDRESS, amountTao: '1', amountRao: '1000000000' };
    it.each([
        ['a payment', { ...stakingDescription(), staking: null, transfer: paid }],
        ['a stake', stakingDescription()],
        ['a batch', { ...stakingDescription(), staking: null, batchLabel: 'Batch all' }],
        ['another call', { ...stakingDescription(), staking: null }],
    ])('names the account %s moves the funds of, then the signer', (_, description) => {
        render(
            <TransactionCard
                description={{ ...description, realAddress: HOTKEY_ADDRESS }}
                signingAddress={SIGNER_ADDRESS}
                accounts={accounts}
                isRaw={false}
            />,
        );
        const row = (label: string) => screen.getByText(label).parentElement!.textContent;
        expect(row('From')).toContain('Validator A');
        expect(row('Signing as')).toContain('Signer');
    });
});

describe('TransactionCard party rows', () => {
    const NONE: TransactionDescription = { ...stakingDescription(), staking: null };
    const destination = { destinationNetuid: 19, destinationHotkeyAddress: DESTINATION_HOTKEY_ADDRESS };
    it.each<[string, TransactionDescription, string[]]>([
        [
            'a payment',
            { ...NONE, transfer: { recipientAddress: HOTKEY_ADDRESS, amountTao: '1', amountRao: '1000000000' } },
            ['From Signer', 'To Validator A'],
        ],
        [
            'a swap',
            stakingDescription({ callName: 'swapStakeLimit', ...destination }),
            ['From Signer', 'HotkeySN18 Validator A', 'ToSN19 Validator B'],
        ],
        [
            'a stake given away',
            stakingDescription({ callName: 'transferStake', destinationColdkeyAddress: DESTINATION_HOTKEY_ADDRESS }),
            ['From Signer', 'HotkeySN18 Validator A', 'To coldkey Validator B'],
        ],
        [
            'a short',
            {
                ...NONE,
                lending: [
                    { callName: 'openShortWithRootStake', netuid: 66, amounts: [], hotkeyAddress: HOTKEY_ADDRESS },
                ],
            },
            ['From Signer', 'Hotkey Validator A'],
        ],
    ])('ends each row of %s with the account, its copy button first', (_, description, shown) => {
        const { container } = render(
            <TransactionCard
                description={description}
                signingAddress={SIGNER_ADDRESS}
                accounts={accounts}
                isRaw={false}
            />,
        );
        const rows = [...container.querySelectorAll('.sign-card-row')].map((row) => {
            const [value, ...role] = [...row.children].reverse();
            expect(value.className).toBe('sign-party-value');
            expect(value.firstElementChild?.getAttribute('aria-label')).toBe('Copy address');
            expect(value.querySelectorAll('.copy-btn')).toHaveLength(1);
            const name = value.querySelector('.account-info-card__label')?.textContent;
            return `${role
                .reverse()
                .map((part) => part.textContent)
                .join('')} ${name}`;
        });
        expect(rows).toEqual(shown);
    });
});

describe('TransactionCard transfer details', () => {
    it('renders amount, sender, recipient, and decoded call as separate review cards', () => {
        const description: TransactionDescription = {
            transfer: { recipientAddress: HOTKEY_ADDRESS, amountTao: '12.50', amountRao: '12500000000' },
            staking: null,
            lending: [],
            mevShield: false,
            batchLabel: null,
        };
        const { container } = render(
            <TransactionCard
                description={description}
                signingAddress={SIGNER_ADDRESS}
                accounts={accounts}
                isRaw={false}
                decodedCall={{ palletName: 'Balances', callName: 'transferKeepAlive' }}
            />,
        );

        expect(container.textContent).toContain('You send12.50TAO');
        expect(screen.getByText('Signer')).toBeTruthy();
        expect(screen.getByText('Validator A')).toBeTruthy();
        expect(container.textContent).toContain('Balances.transferKeepAlive');
    });
});

describe('TransactionCard call row', () => {
    it('renders the call row as a button that opens details when onShowDetails is provided', () => {
        const onShowDetails = vi.fn();
        const { container } = render(
            <TransactionCard
                description={stakingDescription()}
                signingAddress={SIGNER_ADDRESS}
                accounts={accounts}
                isRaw={false}
                decodedCall={{ palletName: 'SubtensorModule', callName: 'addStakeLimit' }}
                onShowDetails={onShowDetails}
            />,
        );

        const button = container.querySelector('button.sign-call-row-button');
        expect(button).not.toBeNull();
        expect(button!.textContent).toContain('SubtensorModule.addStakeLimit');
        fireEvent.click(button!);
        expect(onShowDetails).toHaveBeenCalledTimes(1);
    });

    it('renders the call row as static text when onShowDetails is absent', () => {
        const { container } = render(
            <TransactionCard
                description={stakingDescription()}
                signingAddress={SIGNER_ADDRESS}
                accounts={accounts}
                isRaw={false}
                decodedCall={{ palletName: 'SubtensorModule', callName: 'addStakeLimit' }}
            />,
        );

        expect(container.querySelector('button.sign-call-row-button')).toBeNull();
        expect(container.textContent).toContain('SubtensorModule.addStakeLimit');
    });
});

describe('TransactionCard lending', () => {
    type Lending = TransactionDescription['lending'][number];
    const draw = (lending: Lending, props: { compact?: boolean } = {}) =>
        render(
            <TransactionCard
                description={{ transfer: null, staking: null, lending: [lending], mevShield: false, batchLabel: null }}
                signingAddress={SIGNER_ADDRESS}
                accounts={accounts}
                isRaw={false}
                decodedCall={{ palletName: 'lending', callName: lending.callName }}
                {...props}
            />,
        ).container.textContent;
    const SHORT: Lending = {
        callName: 'openShort',
        netuid: 66,
        amounts: [
            { name: 'collateral', rao: '64192931325' },
            { name: 'q', rao: '3214526339043' },
            { name: 'min_tao_out', rao: '19848000000' },
        ],
    };

    it('says what a short locks, borrows and can lose', () => {
        const text = draw(SHORT);
        expect(text).toContain('Collateral you lock64.192931325TAO');
        expect(text).toContain('Open shortSN66');
        expect(text).toContain('Alpha borrowed3214.526339043 Alpha');
        expect(text).toContain('Sale brings at least19.848 TAO');
        expect(text).toContain('If the price rises, you can lose this collateral.');
        expect(text).toContain('lending.openShort');
        expect(screen.getByText('Signer')).toBeTruthy();
    });

    it('tells a short on root stake from one paid in TAO', () => {
        const text = draw({ ...SHORT, callName: 'openShortWithRootStake', hotkeyAddress: HOTKEY_ADDRESS });
        expect(text).toContain('Root stake you lock64.192931325TAO');
        expect(screen.getByText('Validator A')).toBeTruthy();
    });

    it('names the account a proxy acts for beside the signer', () => {
        draw({ ...SHORT, realAddress: DESTINATION_HOTKEY_ADDRESS });
        const party = (label: string) => screen.getByText(label).closest('.sign-card-row')?.textContent;
        expect(party('From')).toContain('Signer');
        expect(party('On behalf of')).toContain('Validator B');
        cleanup();
        draw({ ...SHORT, realAddress: DESTINATION_HOTKEY_ADDRESS }, { compact: true });
        expect(party('On behalf of')).toContain('Validator B');
    });

    it('keeps alpha and TAO apart on a long', () => {
        const text = draw({
            callName: 'openBuyLong',
            netuid: 14,
            amounts: [
                { name: 'collateral_alpha', rao: '551594100000' },
                { name: 'lifted_tao', rao: '1000000000' },
                { name: 'min_alpha_out', rao: '236000000000' },
            ],
            hotkeyAddress: HOTKEY_ADDRESS,
        });
        expect(text).toContain('Collateral you lock551.5941Alpha');
        expect(text).toContain('TAO borrowed1 TAO');
        expect(text).toContain('Purchase brings at least236 Alpha');
        expect(text).toContain('If the price falls, you can lose this collateral.');
    });

    it.each([
        ['21000000000', 'Buy-back costs at most21 TAO'],
        ['18446744073709551615', 'Buy-back costs at mostNo limit'],
    ])('bounds a close by %s rao', (rao, bound) => {
        const text = draw({ callName: 'closeShort', netuid: 66, amounts: [{ name: 'max_tao_in', rao }] });
        expect(text).toContain('Close shortSN66');
        expect(text).toContain(bound);
        expect(text).not.toContain('collateral');
    });

    it('says what the balance adds to a long that no longer repays itself', () => {
        const amounts: Lending['amounts'] = [{ name: 'max_tao_in', rao: '1500000000' }];
        const text = draw({ callName: 'closeBuyLongV2', netuid: 14, amounts });
        expect(text).toContain('Close longSN14');
        expect(text).toContain('Your balance adds at most1.5 TAO');
        expect(text).not.toContain('Buy-back');
    });

    it('keeps every amount in the compact card of the last step', () => {
        const text = draw(SHORT, { compact: true });
        expect(text).toContain('Collateral you lock64.192931325 TAO');
        expect(text).toContain('Alpha borrowed3214.526339043 Alpha');
        expect(text).not.toContain('From');
    });
});

describe('TransactionCard batch', () => {
    const batch: TransactionDescription = {
        transfer: null,
        staking: null,
        lending: [],
        mevShield: false,
        batchLabel: 'Batch all',
    };
    const first: TransactionDescription = {
        ...batch,
        transfer: { recipientAddress: HOTKEY_ADDRESS, amountTao: '0.001', amountRao: '1000000' },
    };
    const transfer = (value: string, dest = HOTKEY_ADDRESS, method = 'transferKeepAlive') => ({
        section: 'balances',
        method,
        args: [
            { name: 'dest', value: dest },
            { name: 'value', value },
        ],
    });
    const draw = (
        description: TransactionDescription,
        data: DecodedCallInfo,
        props: Partial<Parameters<typeof TransactionCard>[0]> = {},
    ) =>
        render(
            <TransactionCard
                description={description}
                signingAddress={SIGNER_ADDRESS}
                accounts={accounts}
                isRaw={false}
                calls={{ data, loading: false, error: null, retry: () => {} }}
                {...props}
            />,
        );
    const calls = (...innerCalls: DecodedCallInfo[]): DecodedCallInfo => ({
        section: 'utility',
        method: 'batchAll',
        args: [],
        innerCalls,
    });

    it.each([false, true])('gives every payment its amount and recipient, none ahead (last step: %s)', (compact) => {
        const payments = calls(
            transfer('1000000'),
            transfer('9000000000', DESTINATION_HOTKEY_ADDRESS, 'transferAllowDeath'),
        );
        const { container } = draw(batch, payments, { compact });
        const rows = [...container.querySelectorAll('.nested-call')].map((row) => row.textContent);
        expect(rows).toEqual([
            'Transfer TAORecipientValidator AAmount0.001 TAO',
            'Transfer TAORecipientValidator BAmount9 TAO',
        ]);
        expect(container.textContent).not.toContain('You send');
    });

    it('gives the arguments of a call it has no card for', () => {
        const args = [{ name: 'delegate', value: DESTINATION_HOTKEY_ADDRESS }];
        const { container } = draw(
            { ...batch, batchLabel: null },
            { section: 'proxy', method: 'addProxy', args },
            { decodedCall: { palletName: 'proxy', callName: 'addProxy' } },
        );
        expect(screen.getByText('Delegate')).toBeTruthy();
        expect(container.textContent).toContain('Validator B');
    });

    it('gives each lending call its own card and warning, wherever it sits', () => {
        const open = { netuid: 66, amounts: [{ name: 'collateral' as const, rao: '64000000000' }] };
        const lending: TransactionDescription['lending'] = [
            { callName: 'closeShort', netuid: 9, amounts: [{ name: 'max_tao_in', rao: '21000000000' }] },
            { callName: 'openShort', ...open },
            { callName: 'openLong', ...open, netuid: 14 },
        ];
        const { container } = draw({ ...first, lending }, calls(transfer('1000000')));
        expect(screen.getByText('Transfer TAO')).toBeTruthy();
        const text = container.textContent!;
        expect(text).toContain('You send0.001TAO');
        expect(text).toContain('Close shortSN9Buy-back costs at most21 TAO');
        expect(text).toContain('Collateral you lock64TAOTransactionOpen shortSN66');
        expect(text).toContain('Borrow TAOSN14');
        expect(text.match(/you can lose this collateral/g)).toHaveLength(2);
        expect(screen.getAllByText('From')).toHaveLength(1);
    });

    it('keeps the batch and its signer when a lending call comes first', () => {
        const lending: TransactionDescription['lending'] = [{ callName: 'closeLong', netuid: 14, amounts: [] }];
        const { container } = draw({ ...first, transfer: null, lending }, calls());
        expect(container.textContent).toContain('TransactionBatch allFrom');
        expect(container.textContent).toContain('Repay TAOSN14');
    });

    it('lists nothing beside the card of a lone call', () => {
        const { container } = draw({ ...first, batchLabel: null }, calls(transfer('1000000')));
        expect(container.querySelector('.nested-call')).toBeNull();
    });

    it.each([false, true])(
        'raises what each order asks beyond a trade, whatever carries it (last step: %s)',
        (compact) => {
            const order = (more: Partial<LimitOrder>): DecodedCallInfo => ({
                section: 'limitOrders',
                method: 'authorizeOrder',
                args: [{ name: 'order', value: 'Authorized(…)' }],
                limitOrder: {
                    type: 'TakeProfit',
                    signer: SIGNER_ADDRESS,
                    netuid: 118,
                    hotkey: HOTKEY_ADDRESS,
                    amount: { rao: '1' },
                    limitPriceRao: '1',
                    worstPriceRao: '1',
                    expiresAt: '1799759373865',
                    feePpb: 0,
                    feeRecipient: DESTINATION_HOTKEY_ADDRESS,
                    relayers: null,
                    allowsPartialFills: false,
                    feedsLinkedOrder: false,
                    nonce: '3',
                    chainId: '964',
                    sellsWholePosition: false,
                    ...more,
                },
            });
            const { container } = draw(
                batch,
                calls(order({}), { ...calls(order({ feePpb: 3_000_000 })) }, order({ sellsWholePosition: true })),
                { compact },
            );
            expect([...container.querySelectorAll('.inline-warning')].map((line) => line.textContent)).toEqual([
                `0.3% of the TAO traded goes to ${DESTINATION_HOTKEY_ADDRESS}.`,
                'This order can sell all, or nearly all, of your position on SN118.',
            ]);
        },
    );
});

describe('TransactionCard raw message', () => {
    const emptyDescription: TransactionDescription = {
        transfer: null,
        staking: null,
        lending: [],
        mevShield: false,
        batchLabel: null,
    };

    it('shows decoded UTF-8 message before signing', () => {
        render(
            <TransactionCard
                description={emptyDescription}
                signingAddress={SIGNER_ADDRESS}
                accounts={accounts}
                isRaw
                rawData="0x5369676e20696e20746f2074616f73746174732e696f"
            />,
        );

        expect(screen.getByText('Message')).toBeTruthy();
        expect(screen.getByText('Sign in to taostats.io')).toBeTruthy();
    });

    it.each([
        ['0x20412020', ' A  ', true],
        ['0x41e280ae42', 'A\u202eB', true],
        ['0x41200a42', 'A \nB', false],
        ['0x3130x', '0x3130x', false],
        ['Sign in', 'Sign in', false],
        ['A\u202eB', 'A\u202eB', '0x41e280ae42'],
        ['A\u0000B', '0x410042', false],
    ])('shows %s as it is signed, and its bytes when some do not show', (rawData, text, bytes) => {
        const { container } = render(
            <TransactionCard
                description={emptyDescription}
                signingAddress={SIGNER_ADDRESS}
                accounts={accounts}
                isRaw
                rawData={rawData}
            />,
        );
        const shown = [...container.querySelectorAll('.raw-message-content')].map((el) => el.textContent);
        expect(shown).toEqual(bytes ? [text, bytes === true ? rawData : bytes] : [text]);
    });

    it('falls back to hex for non-text payloads', () => {
        render(
            <TransactionCard
                description={emptyDescription}
                signingAddress={SIGNER_ADDRESS}
                accounts={accounts}
                isRaw
                rawData="0xff00fe"
            />,
        );

        expect(screen.getByText('0xff00fe')).toBeTruthy();
    });
});
