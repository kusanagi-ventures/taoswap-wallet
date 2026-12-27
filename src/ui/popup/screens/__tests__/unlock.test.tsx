// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import type { PopupState } from '../../../../shared/types';

const mocks = vi.hoisted(() => ({ sendMessage: vi.fn(), replace: vi.fn(), offers: vi.fn(), setup: vi.fn() }));

vi.mock('../../../lib/api', () => ({ sendMessage: mocks.sendMessage }));
vi.mock('../../../lib/navigate', () => ({ replace: mocks.replace, push: vi.fn() }));
vi.mock('../../../lib/passkey-offer', () => ({ shouldOfferPasskey: mocks.offers, closePasskeyOffer: vi.fn() }));
vi.mock('../../../lib/passkey-setup', async () => ({
    ...(await vi.importActual<typeof import('../../../lib/passkey-setup')>('../../../lib/passkey-setup')),
    performPasskeySetup: mocks.setup,
}));
vi.mock('../../../components/ParticleNetwork', () => ({ ParticleNetwork: () => null }));
vi.mock('../../../components/AuthConfirm', () => ({
    AuthConfirm: ({ onAuth, autoStart, password, onPasswordChange }: any) => (
        <div data-testid="auth" data-auto-start={String(autoStart)}>
            <input aria-label="box" value={password} onInput={(e) => onPasswordChange(e.currentTarget.value)} />
            <button onClick={() => onAuth({ password })}>password</button>
            <button onClick={() => onAuth({ passkeyPrfOutput: 'finger' })}>finger</button>
        </div>
    ),
}));

import { initLanguage } from '../../../../i18n';
import { openedLocked, updateState, walletState } from '../../../lib/store';
import { Unlock } from '../Unlock';

const wallet = (isLocked: boolean) => ({ ...walletState.value, hasVault: true, isLocked }) as PopupState;

beforeAll(async () => {
    await initLanguage();
});

beforeEach(() => {
    vi.clearAllMocks();
    updateState(wallet(true));
    mocks.sendMessage.mockResolvedValue(wallet(false));
    mocks.offers.mockResolvedValue(true);
});

afterEach(cleanup);

const settled = () => new Promise((resolve) => setTimeout(resolve, 50));
const box = () => screen.getByLabelText('box') as HTMLInputElement;
const unlockWithPassword = () => {
    fireEvent.input(box(), { target: { value: 'typed' } });
    fireEvent.click(screen.getByText('password'));
};

describe('Unlock', () => {
    it('asks for the passkey by itself only on the first screen of a wallet opened locked', () => {
        openedLocked.value = true;
        const { unmount } = render(<Unlock />);
        expect(screen.getByTestId('auth').dataset.autoStart).toBe('true');
        unmount();
        render(<Unlock />);
        expect(screen.getByTestId('auth').dataset.autoStart).toBe('false');
    });

    it('has nothing left to ask once another window has opened the wallet', async () => {
        render(<Unlock />);
        await settled();
        expect(mocks.replace).not.toHaveBeenCalled();
        updateState(wallet(false));
        await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith('home'));
    });

    it('offers to do without the password that has just opened the wallet', async () => {
        mocks.setup.mockResolvedValue(wallet(false));
        render(<Unlock />);
        unlockWithPassword();
        await waitFor(() => expect(screen.getByText('Unlock with passkey?')).toBeTruthy());
        expect(mocks.replace).not.toHaveBeenCalled();
        fireEvent.click(screen.getByText('Enable'));
        await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith('home'));
        expect(mocks.sendMessage).toHaveBeenCalledWith('unlock', { password: 'typed' });
        expect(mocks.setup).toHaveBeenCalledWith(undefined, { deviceOnly: true });
    });

    it('goes home at once with a finger', async () => {
        render(<Unlock />);
        fireEvent.click(screen.getByText('finger'));
        await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith('home'));
        expect(mocks.offers).not.toHaveBeenCalled();
    });

    it('forgets the password when the wallet locks under the offer, or before it', async () => {
        render(<Unlock />);
        unlockWithPassword();
        await waitFor(() => expect(screen.getByText('Unlock with passkey?')).toBeTruthy());
        updateState(wallet(true));
        await waitFor(() => expect(screen.queryByText('Unlock with passkey?')).toBeNull());
        expect(box().value).toBe('');

        let answer!: (offers: boolean) => void;
        mocks.offers.mockReturnValue(new Promise((resolve) => (answer = resolve)));
        unlockWithPassword();
        await waitFor(() => expect(mocks.offers).toHaveBeenCalledTimes(2));
        updateState(wallet(true));
        await settled();
        answer(true);
        await settled();
        expect(screen.queryByText('Unlock with passkey?')).toBeNull();
        expect(box().value).toBe('');
        expect(mocks.replace).not.toHaveBeenCalled();
    });

    it('starts each offer afresh, without the failure of one that a lock ended', async () => {
        mocks.setup.mockRejectedValue(new Error('Wallet is locked.'));
        render(<Unlock />);
        unlockWithPassword();
        fireEvent.click(await screen.findByText('Enable'));
        await waitFor(() => expect(screen.getByText('Wallet is locked.')).toBeTruthy());
        updateState(wallet(true));
        await waitFor(() => expect(screen.queryByText('Unlock with passkey?')).toBeNull());
        unlockWithPassword();
        await waitFor(() => expect(screen.getByText('Unlock with passkey?')).toBeTruthy());
        expect(screen.queryByText('Wallet is locked.')).toBeNull();
    });
});
