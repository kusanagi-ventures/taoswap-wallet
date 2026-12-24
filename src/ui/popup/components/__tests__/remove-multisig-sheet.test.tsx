// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../../i18n';
import { KIND } from '../../../../shared/types';
import { walletState } from '../../../lib/store';
import { RemoveMultisigSheet } from '../RemoveMultisigSheet';

const sendMessage = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api', () => ({ sendMessage }));

const MULTISIG = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy';
const HOLDINGS = { address: MULTISIG, available: 0, reserved: 0, staked: 0, rewards: 0, lending: [] };
const before = walletState.value;

beforeAll(async () => {
    await initLanguage();
});
beforeEach(() => {
    sendMessage.mockReset();
    walletState.value = {
        ...before,
        proxyRelationships: [
            {
                id: 'delegate',
                kind: KIND.proxy,
                delegateAddress: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
                realAddress: MULTISIG,
                proxyType: 'Any',
                delay: 0,
                createdAt: '2024-01-01T00:00:00.000Z',
                realPaysFee: false,
            },
        ],
    };
});
afterEach(() => {
    cleanup();
    walletState.value = before;
});

const open = () =>
    render(
        <RemoveMultisigSheet
            address={MULTISIG}
            deleting={false}
            onRemove={() => {}}
            onTransferFunds={() => {}}
            onClose={() => {}}
        />,
    );

describe('RemoveMultisigSheet', () => {
    it('reads what a multisig holds, one with a proxy too, before it can be removed', async () => {
        let answer!: (value: unknown) => void;
        sendMessage.mockReturnValue(new Promise((resolve) => (answer = resolve)));
        open();
        expect(screen.getByRole('dialog').textContent).toContain('Checking balance...');
        expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Remove' }).disabled).toBe(true);

        answer({ ...HOLDINGS, available: 500 });
        await waitFor(() => screen.getByRole('button', { name: 'Remove Anyway' }));
        expect(sendMessage).toHaveBeenCalledExactlyOnceWith('get_portfolio', { address: MULTISIG });
        const text = screen.getByRole('dialog').textContent;
        expect(text).toContain('This multisig has a balance of 500.000000000 TAO.');
        expect(text).toContain('linked to 1 Proxy relationship(s)');
        expect(screen.getByRole('button', { name: 'Transfer Funds' })).toBeDefined();
    });

    it.each([
        ['the node does not answer', () => Promise.reject(new Error('unreachable'))],
        ['its free TAO is unread', () => Promise.resolve({ ...HOLDINGS, available: null })],
    ])('says so when %s, never that it holds nothing', async (_case, read) => {
        sendMessage.mockImplementation(read);
        open();
        await waitFor(() => screen.getByRole('button', { name: 'Remove Anyway' }));
        expect(screen.getByRole('dialog').textContent).toContain('Its balance could not be read in full');
    });

    it('removes an empty one without a warning about funds', async () => {
        sendMessage.mockResolvedValue(HOLDINGS);
        open();
        await waitFor(() =>
            expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Remove' }).disabled).toBe(false),
        );
        expect(screen.queryByRole('button', { name: 'Transfer Funds' })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    });
});
