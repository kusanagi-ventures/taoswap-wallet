// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { DecodedCallInfo } from '../../../../../shared/messages';
import { KIND, type TransactionDescription, type VaultAccountPublicInfo } from '../../../../../shared/types';
import { setupI18nForTests } from '../../../../../i18n/test-setup';
import { TransactionCard } from '../TransactionCard';

const { sendMessageMock } = vi.hoisted(() => ({ sendMessageMock: vi.fn() }));
vi.mock('../../../../lib/api', () => ({ sendMessage: (...args: unknown[]) => sendMessageMock(...args) }));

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

afterEach(() => {
    cleanup();
    sendMessageMock.mockReset();
});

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
        expect(text).toContain('A rising price eats into your collateral. You can lose all of it.');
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
        expect(text).toContain('A falling price eats into your collateral.');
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

    it('keeps every amount in the compact card of the last step', () => {
        const text = draw(SHORT, { compact: true });
        expect(text).toContain('Collateral you lock64.192931325 TAO');
        expect(text).toContain('Alpha borrowed3214.526339043 Alpha');
        expect(text).not.toContain('From');
    });
});

describe('TransactionCard batch', () => {
    const first: TransactionDescription = {
        transfer: { recipientAddress: HOTKEY_ADDRESS, amountTao: '0.001', amountRao: '1000000' },
        staking: null,
        lending: [],
        mevShield: false,
        batchLabel: 'Batch all',
    };
    const transfer = (value: string) => ({
        section: 'balances',
        method: 'transferKeepAlive',
        args: [{ name: 'value', value }],
    });
    const draw = (description: TransactionDescription, props: { compact?: boolean } = {}) =>
        render(
            <TransactionCard
                description={description}
                signingAddress={SIGNER_ADDRESS}
                accounts={accounts}
                isRaw={false}
                methodHex="0x0b0208"
                {...props}
            />,
        );
    const answer = (...innerCalls: DecodedCallInfo[]) =>
        sendMessageMock.mockResolvedValue({ section: 'utility', method: 'batchAll', args: [], innerCalls });

    it.each([false, true])('lists every call under the one it describes (last step: %s)', async (compact) => {
        answer(transfer('1000000'), transfer('1000000000000'));
        draw(first, { compact });
        expect(await screen.findByText('1000 TAO')).toBeTruthy();
        // The compact card writes its own amount as the list does.
        expect(screen.getAllByText('0.001 TAO')).toHaveLength(compact ? 2 : 1);
    });

    it('gives each lending call its own card and warning, wherever it sits', async () => {
        const open = { netuid: 66, amounts: [{ name: 'collateral' as const, rao: '64000000000' }] };
        answer(transfer('1000000'));
        const { container } = draw({
            ...first,
            lending: [
                { callName: 'closeShort', netuid: 9, amounts: [{ name: 'max_tao_in', rao: '21000000000' }] },
                { callName: 'openShort', ...open },
                { callName: 'openLong', ...open, netuid: 14 },
            ],
        });
        expect(await screen.findByText('Transfer TAO')).toBeTruthy();
        const text = container.textContent!;
        expect(text).toContain('You send0.001TAO');
        expect(text).toContain('Close shortSN9Buy-back costs at most21 TAO');
        expect(text).toContain('Collateral you lock64TAOTransactionOpen shortSN66');
        expect(text).toContain('Borrow TAOSN14');
        expect(text.match(/You can lose all of it/g)).toHaveLength(2);
        expect(screen.getAllByText('From')).toHaveLength(1);
    });

    it('keeps the batch and its signer when a lending call comes first', () => {
        answer();
        const { container } = draw({
            ...first,
            transfer: null,
            lending: [{ callName: 'closeLong', netuid: 14, amounts: [] }],
        });
        expect(container.textContent).toContain('TransactionBatch allFrom');
        expect(container.textContent).toContain('Repay TAOSN14');
    });

    it('asks for no list outside a batch', () => {
        draw({ ...first, batchLabel: null });
        expect(sendMessageMock).not.toHaveBeenCalled();
    });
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
