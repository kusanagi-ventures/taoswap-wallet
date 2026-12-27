// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { makePopupState } from '../../../test-helpers/popup-state';
import { initLanguage } from '../../../i18n';
import { TAB_UI_PATH } from '../../../shared/constants';
import type { PopupState } from '../../../shared/types';
import { push, screenStack, swap, type ScreenName } from '../../lib/navigate';
import { selectedAddress, showBalances, walletState } from '../../lib/store';

const { sendMessageMock } = vi.hoisted(() => ({ sendMessageMock: vi.fn() }));

vi.mock('../../lib/api', () => ({ sendMessage: sendMessageMock }));
vi.mock('../../../platform/browser', () => ({
    webext: {
        runtime: { getURL: (path: string) => `chrome-extension://test/${path}` },
        storage: { local: { get: async () => ({}) } },
    },
}));
vi.mock('../../lib/useActivityHeartbeat', () => ({ useActivityHeartbeat: () => undefined }));
vi.mock('../../lib/state-subscription', () => ({ subscribeToStateUpdates: () => () => undefined }));
vi.mock('../lib/pendingReturnRoute', () => ({
    consumePendingReturnRoute: () => null,
    subscribeToPendingReturnRoute: () => () => undefined,
}));
vi.mock('../../lib/passkey-offer', () => ({
    shouldOfferPasskey: async () => true,
    closePasskeyOffer: async () => undefined,
}));
vi.mock('../../components/ParticleNetwork', () => ({ ParticleNetwork: () => null }));
vi.mock('../../components/MatrixRainCanvas', () => ({ MatrixRainCanvas: () => null }));
vi.mock('../../tour/ProductTourHost', () => ({ ProductTourHost: () => null }));

import { App } from '../App';

const POSITIONS = {
    address: 'ADDR_A',
    positions: [{ netuid: 1, hotkey: 'HOTKEY', alphaAmount: 5, alphaRao: '5000000000', taoValue: 5 }],
    taoPriceInFiat: null,
    fiatCurrency: 'usd',
    fetchedAt: 0,
};

const ANSWERS: Record<string, Promise<unknown>> = {
    get_stake_positions: Promise.resolve(POSITIONS),
    get_subnet_metadata: Promise.resolve([]),
    get_stake_availability: Promise.resolve({}),
    get_validator_names: Promise.resolve({}),
};

/** The width of the window, against the one width the app asks about. */
function stubWidth(wide: boolean) {
    const listeners = new Set<() => void>();
    const query = {
        matches: wide,
        addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
        removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    };
    vi.stubGlobal('matchMedia', () => query);
    return (next: boolean) =>
        act(() => {
            query.matches = next;
            for (const listener of listeners) listener();
        });
}

const aside = (container: Element) => container.querySelector<HTMLElement>('.wallet-aside');
const pane = (container: Element) => container.querySelector<HTMLElement>('.screen-area')!;

describe('the wallet in a tab', () => {
    beforeAll(async () => {
        await initLanguage();
    });
    beforeEach(() => {
        vi.stubGlobal('chrome', { storage: { local: { get: async () => ({}), set: async () => undefined } } });
        window.history.replaceState(null, '', `/${TAB_UI_PATH}`);
        document.documentElement.dataset.uiMode = 'tab';
        sendMessageMock.mockReset().mockImplementation(() => new Promise(() => undefined));
        walletState.value = makePopupState();
        selectedAddress.value = 'ADDR_A';
        screenStack.value = ['home'];
    });
    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
        window.history.replaceState(null, '', '/');
        delete document.documentElement.dataset.uiMode;
        screenStack.value = ['loading'];
    });

    it('keeps the home beside the screen in use, and its positions where the home would be', async () => {
        stubWidth(true);
        const { container } = render(<App />);
        const home = aside(container)!;
        expect(within(home).getByText('Main')).toBeTruthy();
        expect(within(pane(container)).getByRole('heading', { name: 'Staked positions' })).toBeTruthy();
        expect(within(pane(container)).queryByLabelText('Go back')).toBeNull();

        fireEvent.click(within(home).getByText('Receive'));
        await waitFor(() => expect(within(pane(container)).getByRole('heading', { name: 'Receive' })).toBeTruthy());
        fireEvent.click(within(home).getByLabelText(/Network settings/));
        expect(screenStack.value).toEqual(['home', 'settings-network']);
        expect(aside(container)).toBe(home);
    });

    it('opens the same screen again with nothing of the former one', async () => {
        stubWidth(true);
        const { container } = render(<App />);
        const open = () => fireEvent.click(within(aside(container)!).getByText('Send'));
        const recipient = () => pane(container).querySelector<HTMLInputElement>('input[placeholder="5..."]');
        open();
        await waitFor(() => expect(recipient()).toBeTruthy());
        fireEvent.input(recipient()!, { target: { value: '5Typed' } });
        expect(recipient()!.value).toBe('5Typed');

        open();
        await waitFor(() => expect(recipient()?.value).toBe(''));
        expect(screenStack.value).toEqual(['home', 'send']);
    });

    it('opens a swap again as a swap, not as a purchase', async () => {
        stubWidth(true);
        const { container } = render(<App />);
        const open = () => fireEvent.click(within(aside(container)!).getByText('Swap'));
        const amount = () => pane(container).querySelector('input[name="amount"]');
        open();
        await waitFor(() => expect(amount()).toBeTruthy());
        const first = amount();
        const opened = pane(container).textContent;
        // A purchase is offered its maximum at once, a swap waits for the positions.
        expect(opened).not.toContain('Max');

        open();
        await waitFor(() => expect(amount()).not.toBe(first));
        expect(pane(container).textContent).toBe(opened);
    });

    it('opens a swap on a double click too', async () => {
        stubWidth(true);
        const { container } = render(<App />);
        const button = within(aside(container)!).getByText('Swap');
        button.click();
        // Drawn, but not yet mounted: the transition mounts it after a paint.
        await Promise.resolve();
        button.click();
        await waitFor(() => expect(pane(container).querySelector('input[name="amount"]')).toBeTruthy());
        await act(async () => undefined);
        expect(pane(container).textContent).not.toContain('Max');
    });

    it('reads the positions of the network that another window has switched to', async () => {
        stubWidth(true);
        render(<App />);
        const reads = () => sendMessageMock.mock.calls.filter(([action]) => action === 'get_stake_positions').length;
        await waitFor(() => expect(reads()).toBe(1));
        const { network } = walletState.value;
        walletState.value = makePopupState({ network: { ...network, rpcEndpoint: 'wss://other', genesisHash: '0xb' } });
        await waitFor(() => expect(reads()).toBe(2));
    });

    it('leads back from the positions of an account to the screen that opened them', async () => {
        stubWidth(true);
        const { container } = render(<App />);
        act(() => push('portfolio'));
        act(() => push('stakes'));
        fireEvent.click(await within(pane(container)).findByLabelText('Go back'));
        expect(screenStack.value).toEqual(['home', 'portfolio']);
    });

    it('comes back to the lock screen whatever a screen left behind opens late', async () => {
        stubWidth(true);
        screenStack.value = ['home', 'proxy-import'];
        const { container } = render(<App />);
        walletState.value = makePopupState({ isLocked: true });
        await waitFor(() => expect(screenStack.value).toEqual(['unlock']));
        act(() => swap('proxy-details'));
        await waitFor(() => expect(screenStack.value).toEqual(['unlock']));
        expect(container.querySelector('.app-shell')?.getAttribute('data-screen')).toBe('unlock');
    });

    it('hides its amounts with the other windows', () => {
        const toldBy = (value: string) => {
            localStorage.setItem('tao_wallet_show_balances', value);
            window.dispatchEvent(new StorageEvent('storage', { key: 'tao_wallet_show_balances' }));
        };
        toldBy('0');
        expect(showBalances.value).toBe(false);
        toldBy('1');
        expect(showBalances.value).toBe(true);
    });

    it('leaves a form with the account it was opened for', async () => {
        stubWidth(true);
        screenStack.value = ['home', 'send'];
        const { container } = render(<App />);
        fireEvent.click(within(aside(container)!).getByLabelText('Switch account'));
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Select Spare' }));
        expect(selectedAddress.value).toBe('ADDR_B');
        expect(screenStack.value).toEqual(['home']);
    });

    it.each(['watch-add', 'stakes'] as const)(
        'shows %s alone where two have no room, without losing what is typed',
        async (on) => {
            const resize = stubWidth(true);
            sendMessageMock.mockImplementation((action: string) => ANSWERS[action] ?? new Promise(() => undefined));
            screenStack.value = ['home', on];
            const { container } = render(<App />);
            const field = await waitFor(() => {
                const input = pane(container).querySelector('input');
                expect(input).toBeTruthy();
                return input!;
            });
            fireEvent.input(field, { target: { value: '5Typed' } });

            resize(false);
            expect(aside(container)).toBeNull();
            expect(container.querySelector('nav')).toBeNull();
            expect(pane(container).querySelector('input')).toBe(field);
            expect(field.value).toBe('5Typed');

            resize(true);
            expect(aside(container)).not.toBeNull();
            expect(pane(container).querySelector('input')).toBe(field);
        },
    );

    it.each<[string, Partial<PopupState>, ScreenName]>([
        ['locked', { isLocked: true }, 'unlock'],
        ['still to be created', { hasVault: false, accounts: [] }, 'welcome'],
        ['without an account', { accounts: [] }, 'home'],
        ['being restored', {}, 'restore-backup'],
    ])('shows nothing beside a wallet %s', async (_state, overrides, on) => {
        stubWidth(true);
        walletState.value = makePopupState(overrides);
        screenStack.value = [on];
        const { container } = render(<App />);
        await Promise.resolve();
        expect(container.querySelector('.app-shell')?.getAttribute('data-screen')).toBe(on);
        expect(aside(container)).toBeNull();
    });

    it('shows nothing beside the offer of a passkey, once the wallet is opened', async () => {
        stubWidth(true);
        walletState.value = makePopupState({ isLocked: true });
        screenStack.value = ['unlock'];
        sendMessageMock.mockImplementation(async (action: string) =>
            action === 'unlock' ? makePopupState() : new Promise(() => undefined),
        );
        const { container } = render(<App />);
        fireEvent.input(container.querySelector('input[type="password"]')!, { target: { value: 'typed' } });
        fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
        await screen.findByText('Unlock with passkey?');
        expect(aside(container)).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Later' }));
        await waitFor(() => expect(aside(container)).not.toBeNull());
    });

    it('closes the home beside when the wallet locks', async () => {
        stubWidth(true);
        const { container } = render(<App />);
        expect(aside(container)).not.toBeNull();
        walletState.value = makePopupState({ isLocked: true });
        await waitFor(() => expect(container.querySelector('.app-shell')?.getAttribute('data-screen')).toBe('unlock'));
        expect(aside(container)).toBeNull();
    });

    it('stays a single column in a popup and in a side panel, however wide', () => {
        stubWidth(true);
        window.history.replaceState(null, '', '/ui/sidepanel/index.html');
        const { container } = render(<App />);
        expect(aside(container)).toBeNull();
    });
});
