/**
 * Unit tests for src/ui/popup/screens/regressions-uix (src/ui/popup/screens/regressions-ui.test.tsx).
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { ImportAccount } from './ImportAccount';
import { ImportSeed } from './ImportSeed';
import { Accounts } from './Accounts';
import { portfolio, selectedAddress, walletState } from '../../lib/store';
import { KIND, type PopupState } from '../../../shared/types';
import { makePopupState } from '../../../test-helpers/popup-state';
import { initLanguage } from '../../../i18n';
import { DERIVE_ADDRESS_DEBOUNCE_MS } from '../../../shared/constants';
import { clearOnboarding, setOnboardingPassword, startOnboarding } from '../lib/onboardingFlow';

const { sendMessageMock, popMock, pushMock, replaceMock, switchTabMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
    popMock: vi.fn(),
    pushMock: vi.fn(),
    replaceMock: vi.fn(),
    switchTabMock: vi.fn(),
}));

vi.mock('../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));
vi.mock('../../lib/useAvailableCryptoProfiles', async () => {
    const { CRYPTO_PROFILES } = await import('../../../domain/subtensor-crypto/types');
    const profiles = Object.keys(CRYPTO_PROFILES);
    return { useAvailableCryptoProfiles: () => profiles };
});

vi.mock('../../lib/navigate', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../lib/navigate')>();
    return {
        ...actual,
        pop: (...args: unknown[]) => popMock(...args),
        push: (...args: unknown[]) => pushMock(...args),
        replace: (...args: unknown[]) => replaceMock(...args),
        switchTab: (...args: unknown[]) => switchTabMock(...args),
    };
});

interface Deferred<T> {
    promise: Promise<T>;
    resolve: (value: T) => void;
    reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

const MNEMONIC_ONE = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu';
const MNEMONIC_TWO = 'able baker charlie delta eagle falcon giant harbor island joker kilo lemon';

async function flushMicrotasks(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
}

describe('UI regression coverage', () => {
    beforeAll(async () => {
        await initLanguage();
    });

    beforeEach(() => {
        clearOnboarding();
        vi.useFakeTimers();
        sendMessageMock.mockReset();
        popMock.mockReset();
        pushMock.mockReset();
        replaceMock.mockReset();
        switchTabMock.mockReset();
        walletState.value = makePopupState();
        selectedAddress.value = null;
        portfolio.value = null;
        Object.defineProperty(window.navigator, 'clipboard', {
            value: { writeText: vi.fn(async () => undefined) },
            configurable: true,
        });
    });

    afterEach(() => {
        cleanup();
        vi.runOnlyPendingTimers();
        vi.useRealTimers();
    });

    it('ignores stale derive response in ImportSeed and keeps latest address', async () => {
        startOnboarding('import');
        setOnboardingPassword('Abcd1234!');
        const deriveRequests: Array<{ mnemonic: string; deferred: Deferred<{ address: string }> }> = [];

        sendMessageMock.mockImplementation((action: string, payload: { mnemonic: string }) => {
            if (action === 'derive_address') {
                const deferred = createDeferred<{ address: string }>();
                deriveRequests.push({ mnemonic: payload.mnemonic, deferred });
                return deferred.promise;
            }
            throw new Error(`Unexpected action: ${action}`);
        });

        render(<ImportSeed />);

        const seedInput = screen.getByPlaceholderText(
            'Enter seed phrase (12–24 words) or hex secret (0x + 64 or 128 hex chars)',
        );
        fireEvent.input(seedInput, { target: { value: MNEMONIC_ONE } });
        vi.advanceTimersByTime(DERIVE_ADDRESS_DEBOUNCE_MS);
        await flushMicrotasks();

        fireEvent.input(seedInput, { target: { value: MNEMONIC_TWO } });
        vi.advanceTimersByTime(DERIVE_ADDRESS_DEBOUNCE_MS);
        await flushMicrotasks();

        expect(deriveRequests).toHaveLength(2);
        expect(deriveRequests[0].mnemonic).toBe(MNEMONIC_ONE);
        expect(deriveRequests[1].mnemonic).toBe(MNEMONIC_TWO);

        deriveRequests[1].deferred.resolve({ address: 'ADDR_SECOND' });
        await flushMicrotasks();
        expect(screen.getByText('ADDR_SECOND')).toBeTruthy();

        deriveRequests[0].deferred.resolve({ address: 'ADDR_FIRST' });
        await flushMicrotasks();
        expect(screen.queryByText('ADDR_FIRST')).toBeNull();
        expect(screen.getByText('ADDR_SECOND')).toBeTruthy();
    });

    it('ignores stale derive response in ImportAccount screen', async () => {
        const deriveRequests: Array<{ mnemonic: string; deferred: Deferred<{ address: string }> }> = [];

        sendMessageMock.mockImplementation((action: string, payload: { mnemonic: string }) => {
            if (action === 'derive_address') {
                const deferred = createDeferred<{ address: string }>();
                deriveRequests.push({ mnemonic: payload.mnemonic, deferred });
                return deferred.promise;
            }
            throw new Error(`Unexpected action: ${action}`);
        });

        render(<ImportAccount />);

        const seedInput = screen.getByPlaceholderText(
            'Enter seed phrase (12–24 words) or hex secret (0x + 64 or 128 hex chars)',
        );
        fireEvent.input(seedInput, { target: { value: MNEMONIC_ONE } });
        vi.advanceTimersByTime(DERIVE_ADDRESS_DEBOUNCE_MS);
        await flushMicrotasks();

        fireEvent.input(seedInput, { target: { value: MNEMONIC_TWO } });
        vi.advanceTimersByTime(DERIVE_ADDRESS_DEBOUNCE_MS);
        await flushMicrotasks();

        expect(deriveRequests).toHaveLength(2);
        deriveRequests[1].deferred.resolve({ address: 'ADDR_LATEST' });
        await flushMicrotasks();
        expect(screen.getByText('ADDR_LATEST')).toBeTruthy();

        deriveRequests[0].deferred.resolve({ address: 'ADDR_STALE' });
        await flushMicrotasks();
        expect(screen.queryByText('ADDR_STALE')).toBeNull();
        expect(screen.getByText('ADDR_LATEST')).toBeTruthy();
    });

    it('activates the imported account and routes home (no name)', async () => {
        const importedState = makePopupState({
            accounts: [
                {
                    id: 'acct_new',
                    label: 'Imported',
                    address: 'ADDR_DERIVE',
                    createdAt: '2024-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software },
                },
            ],
        });
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'add_account_import') return Promise.resolve(importedState);
            if (action === 'derive_address') return Promise.resolve({ address: 'ADDR_DERIVE' });
            throw new Error(`Unexpected action: ${action}`);
        });

        render(<ImportAccount />);
        fireEvent.input(
            screen.getByPlaceholderText('Enter seed phrase (12–24 words) or hex secret (0x + 64 or 128 hex chars)'),
            {
                target: { value: MNEMONIC_ONE },
            },
        );
        vi.advanceTimersByTime(DERIVE_ADDRESS_DEBOUNCE_MS);
        await flushMicrotasks();

        fireEvent.click(screen.getByRole('button', { name: 'Import Account' }));
        await flushMicrotasks();

        expect(popMock).not.toHaveBeenCalled();
        expect(switchTabMock).toHaveBeenCalledWith('home');
        expect(selectedAddress.value).toBe('ADDR_DERIVE');
    });

    it('activates the imported account and routes home (with name)', async () => {
        const importedState = makePopupState({
            accounts: [
                {
                    id: 'acct_new',
                    label: 'Treasury',
                    address: 'ADDR_DERIVE',
                    createdAt: '2024-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software },
                },
            ],
        });
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'add_account_import') return Promise.resolve(importedState);
            if (action === 'derive_address') return Promise.resolve({ address: 'ADDR_DERIVE' });
            throw new Error(`Unexpected action: ${action}`);
        });

        render(<ImportAccount />);
        fireEvent.input(
            screen.getByPlaceholderText('Enter seed phrase (12–24 words) or hex secret (0x + 64 or 128 hex chars)'),
            {
                target: { value: MNEMONIC_ONE },
            },
        );
        vi.advanceTimersByTime(DERIVE_ADDRESS_DEBOUNCE_MS);
        await flushMicrotasks();

        fireEvent.input(screen.getByPlaceholderText('e.g. Main, Trading, Cold...'), {
            target: { value: 'Treasury' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Import Account' }));
        await flushMicrotasks();

        expect(popMock).not.toHaveBeenCalled();
        expect(switchTabMock).toHaveBeenCalledWith('home');
        expect(selectedAddress.value).toBe('ADDR_DERIVE');
    });

    it('shows explicit loading label Removing... while account deletion is pending', async () => {
        const removeDeferred = createDeferred<PopupState>();
        walletState.value = makePopupState({
            accounts: [
                {
                    id: 'acct_a',
                    label: 'Main',
                    address: 'ADDR_A',
                    createdAt: '2024-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software },
                },
                {
                    id: 'acct_b',
                    label: 'Trader',
                    address: 'ADDR_B',
                    createdAt: '2024-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software },
                },
            ],
        });

        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'remove_account') return removeDeferred.promise;
            throw new Error(`Unexpected action: ${action}`);
        });

        render(<Accounts />);
        const menuTriggers = screen.getAllByLabelText('More actions');
        fireEvent.click(menuTriggers[1]);
        fireEvent.click(screen.getByText('Remove from wallet'));
        const confirmBtns = screen.getAllByText('Remove');
        fireEvent.click(confirmBtns[confirmBtns.length - 1]);

        expect(screen.getByText('Removing...')).toBeTruthy();
        expect(sendMessageMock).toHaveBeenCalledWith('remove_account', { address: 'ADDR_B' });
    });
});
