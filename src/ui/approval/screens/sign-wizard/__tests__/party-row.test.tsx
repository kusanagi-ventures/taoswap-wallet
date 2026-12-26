// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { setupI18nForTests } from '../../../../../i18n/test-setup';
import { RECOMMENDED_VALIDATOR, RECOMMENDED_VALIDATOR_LABEL } from '../../../../../shared/constants';
import {
    APPROVAL_KIND,
    KIND,
    type ApprovalRequestRecord,
    type TransactionDescription,
    type VaultAccountPublicInfo,
} from '../../../../../shared/types';
import { StepReview } from '../StepReview';
import { TransactionCard } from '../TransactionCard';

vi.stubGlobal('chrome', {
    storage: { local: { get: vi.fn().mockResolvedValue({}), set: vi.fn().mockResolvedValue(undefined) } },
    i18n: { getUILanguage: () => 'en' },
});

const { sendMessageMock } = vi.hoisted(() => ({ sendMessageMock: vi.fn() }));
vi.mock('../../../../lib/api', () => ({ sendMessage: (...args: unknown[]) => sendMessageMock(...args) }));

beforeAll(async () => {
    await setupI18nForTests();
});

afterEach(() => {
    cleanup();
    sendMessageMock.mockReset();
});

const SIGNER = '5GTZtWVdKjQjBhVfHCksMi3gHnbJNEvsNmR3JnDpkuX9NjnX';
const HOTKEY = '5DZmXqC4MQB9kgJi5mJMtNfHY2vJTDwXGLgAhUcT6dfYsFqp';
const OTHER_HOTKEY = '5FHwAwGuwEYqYtGEUbSbPTmS5Xe1cPe7QSsh6J6n2AvabuPV';
const SHOWN = { [SIGNER]: '5GTZtWVd...X9NjnX', [HOTKEY]: '5DZmXqC4...fYsFqp', [OTHER_HOTKEY]: '5FHwAwGu...vabuPV' };

const account = (label: string, address: string): VaultAccountPublicInfo => ({
    id: label,
    label,
    address,
    createdAt: '2024-01-01T00:00:00.000Z',
    signer: { kind: KIND.software },
});
const NONE: TransactionDescription = {
    transfer: null,
    staking: null,
    lending: [],
    mevShield: false,
    batchLabel: null,
};
const stake = (staking: Partial<NonNullable<TransactionDescription['staking']>> = {}): TransactionDescription => ({
    ...NONE,
    staking: {
        callName: 'addStake',
        label: 'Stake',
        amountTao: '1',
        amountRao: '1000000000',
        hotkeyAddress: HOTKEY,
        netuid: 18,
        ...staking,
    },
});

/** What each row prints of its account: a name and an address, or the address alone. */
const parties = () =>
    [...document.querySelectorAll('.sign-party-value .account-info-card__text')].map((text) =>
        [...text.children].map((line) => line.textContent),
    );
const draw = (description: TransactionDescription, accounts = [account('Signer', SIGNER)]) =>
    render(<TransactionCard description={description} signingAddress={SIGNER} accounts={accounts} isRaw={false} />);

describe('the accounts of a request', () => {
    it('names a validator as its owner did on chain, and keeps its address in sight', async () => {
        sendMessageMock.mockImplementation(async (_action, { hotkey }) => (hotkey === HOTKEY ? 'Alice' : 'Bob'));
        draw(stake({ callName: 'swapStakeLimit', destinationHotkeyAddress: OTHER_HOTKEY, destinationNetuid: 19 }));
        expect(parties()).toEqual([['Signer', SHOWN[SIGNER]], [SHOWN[HOTKEY]], [SHOWN[OTHER_HOTKEY]]]);
        await waitFor(() =>
            expect(parties()).toEqual([
                ['Signer', SHOWN[SIGNER]],
                ['Alice', SHOWN[HOTKEY]],
                ['Bob', SHOWN[OTHER_HOTKEY]],
            ]),
        );
    });

    it('names the validator of a lending call too', async () => {
        sendMessageMock.mockResolvedValue('Alice');
        const lending = [{ callName: 'openLong' as const, netuid: 14, amounts: [], hotkeyAddress: HOTKEY }];
        draw({ ...NONE, lending });
        await waitFor(() =>
            expect(parties()).toEqual([
                ['Signer', SHOWN[SIGNER]],
                ['Alice', SHOWN[HOTKEY]],
            ]),
        );
    });

    it.each([
        ['the wallet has no name for it', () => Promise.resolve('')],
        ['the network does not answer', () => Promise.reject(new Error('Connection lost'))],
    ])('prints an address once when %s', async (_, answer) => {
        sendMessageMock.mockImplementation(answer);
        draw(stake());
        await waitFor(() => expect(sendMessageMock).toHaveBeenCalledTimes(1));
        await Promise.resolve();
        expect(parties()).toEqual([['Signer', SHOWN[SIGNER]], [SHOWN[HOTKEY]]]);
    });

    it.each<[string, TransactionDescription, string[]]>([
        ['one that the wallet holds', stake(), ['Mine', SHOWN[HOTKEY]]],
        [
            'the one that the wallet recommends',
            stake({ hotkeyAddress: RECOMMENDED_VALIDATOR }),
            [RECOMMENDED_VALIDATOR_LABEL, '5CszMVts...1ggMUV'],
        ],
    ])('names %s at once, and asks for its name as for any other', async (_, description, shown) => {
        sendMessageMock.mockResolvedValue('Alice');
        draw(description, [account('Signer', SIGNER), account('Mine', HOTKEY)]);
        expect(parties()).toEqual([['Signer', SHOWN[SIGNER]], shown]);
        const hotkey = description.staking!.hotkeyAddress;
        await waitFor(() =>
            expect(sendMessageMock.mock.calls).toEqual([['get_order_validator_name', { hotkey, account: SIGNER }]]),
        );
        await Promise.resolve();
        expect(parties()[1]).toEqual(shown);
    });

    it.each<[string, TransactionDescription, string[]]>([
        [
            'a payment, whatever name the chain has for whom it goes to',
            { ...NONE, transfer: { recipientAddress: RECOMMENDED_VALIDATOR, amountTao: '1', amountRao: '1000000000' } },
            [],
        ],
        [
            'a stake that is given, of the validator alone',
            stake({ callName: 'transferStake', destinationColdkeyAddress: RECOMMENDED_VALIDATOR }),
            [HOTKEY],
        ],
    ])('for %s, asks no name of an account', async (_, description, asked) => {
        sendMessageMock.mockResolvedValue('Alice');
        draw(description);
        await waitFor(() => expect(sendMessageMock.mock.calls.map(([, { hotkey }]) => hotkey)).toEqual(asked));
        expect(parties().at(-1)).toEqual(['5CszMVts...1ggMUV']);
    });

    const LONG = { callName: 'openLong' as const, netuid: 14, amounts: [], hotkeyAddress: HOTKEY };
    it.each<[string, TransactionDescription, string]>([
        ['a stake', stake(), SIGNER],
        ['a stake through a proxy', { ...stake(), realAddress: OTHER_HOTKEY }, OTHER_HOTKEY],
        ['a long', { ...NONE, lending: [LONG] }, SIGNER],
        ['a long through a proxy', { ...NONE, lending: [{ ...LONG, realAddress: OTHER_HOTKEY }] }, OTHER_HOTKEY],
        ['a long of a batch', { ...NONE, batchLabel: 'Batch', lending: [LONG] }, SIGNER],
    ])('says which account %s acts for', async (_, description, acted) => {
        sendMessageMock.mockResolvedValue('');
        draw(description);
        await waitFor(() =>
            expect(sendMessageMock.mock.calls).toEqual([
                ['get_order_validator_name', { hotkey: HOTKEY, account: acted }],
            ]),
        );
    });

    it('draws who signs a message on a row like the others', () => {
        const request = {
            id: 'raw',
            kind: APPROVAL_KIND.sign_raw,
            data: { request: { address: SIGNER, data: '0x6f6b', type: 'bytes' } },
        } as unknown as ApprovalRequestRecord;
        render(
            <StepReview
                request={request}
                accounts={[account('Signer', SIGNER)]}
                proxyRelationships={[]}
                signingAddress={SIGNER}
                description={NONE}
                proxyPlan={null}
                isRaw
                rawData="0x6f6b"
                isBlocked={false}
                hasSignAsStep={false}
                onNext={vi.fn()}
                onReject={vi.fn()}
            />,
        );
        expect(parties()).toEqual([['Signer', SHOWN[SIGNER]]]);
        const [role, value] = document.querySelector('.sign-card-row')!.children;
        expect(role.textContent).toBe('Signing as');
        expect(value.firstElementChild?.getAttribute('aria-label')).toBe('Copy address');
    });

    it('copies the whole address, never the name', async () => {
        const writeText = vi.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
        sendMessageMock.mockResolvedValue('Alice');
        draw(stake());
        await screen.findByText('Alice');
        screen.getAllByRole('button', { name: 'Copy address' })[1].click();
        await waitFor(() => expect(writeText).toHaveBeenCalledWith(HOTKEY));
    });
});
