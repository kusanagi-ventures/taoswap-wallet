// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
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
        mevShield: false,
        batchLabel: null,
    };
}

afterEach(() => cleanup());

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

describe('TransactionCard raw message', () => {
    const emptyDescription: TransactionDescription = {
        transfer: null,
        staking: null,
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
