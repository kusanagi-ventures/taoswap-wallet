// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupI18nForTests } from '../../../i18n/test-setup';
import { DEFAULT_AUTO_LOCK_MINUTES, DEFAULT_BLOCK_TIME_SECONDS, DEFAULT_NETWORK } from '../../../shared/constants';
import { DEFAULT_STAKING_PREFERENCES } from '../../../shared/staking-preferences';
import { KIND, type PopupState, type VaultAccountPublicInfo } from '../../../shared/types';
import { replace } from '../../lib/navigate';
import { selectedAddress, showPendingTab, walletState } from '../../lib/store';
import { DISCOVER_TOUR, HOME_FIRST_ACCOUNT_TOUR } from '../tourRegistry';
import { productTourReplayRequest, requestProductTourReplay } from '../tourReplay';
import { productTourPendingStorageKey, productTourStorageKey } from '../tourStorage';
import { productTourSuppressed } from '../tourSuppression';
import { TOUR_TARGETS } from '../tourTargets';
import { markHomeFirstAccountTourPendingIfNeeded } from '../tourTriggers';
import { ProductTourHost } from '../ProductTourHost';

vi.mock('../ProductTourOverlay', () => ({
    ProductTourOverlay: (props: {
        title: string;
        body: string;
        currentIndex: number;
        totalSteps: number;
        skipLabel: string;
        nextLabel: string;
        doneLabel: string;
        startLabel: string;
        isIntro: boolean;
        onSkip: () => void;
        onNext: () => void;
        onMissingTarget: () => void;
        onIntroDone: () => void;
    }) => (
        <div role="dialog" aria-label={props.title}>
            <div>{props.title}</div>
            <div>{props.body}</div>
            <div class="product-tour__actions">
                <button type="button" class="btn--secondary" onClick={props.onSkip}>
                    {props.skipLabel}
                </button>
                {props.isIntro ? (
                    <button type="button" onClick={props.onIntroDone}>
                        {props.startLabel}
                    </button>
                ) : (
                    <button type="button" onClick={props.onNext}>
                        {props.currentIndex === props.totalSteps - 1 ? props.doneLabel : props.nextLabel}
                    </button>
                )}
                <button type="button" onClick={props.onMissingTarget}>
                    Missing target
                </button>
            </div>
        </div>
    ),
}));

const SOFTWARE_ACCOUNT: VaultAccountPublicInfo = {
    id: 'software-account',
    label: 'Main',
    address: '5GTZtWVdKjQjBhVfHCksMi3gHnbJNEvsNmR3JnDpkuX9NjnX',
    createdAt: '2024-01-01T00:00:00.000Z',
    signer: { kind: KIND.software },
};

const LEDGER_ACCOUNT: VaultAccountPublicInfo = {
    id: 'ledger-account',
    label: 'Ledger 0',
    address: '5H7Cq9Jy8iZxfyz',
    createdAt: '2024-01-01T00:00:00.000Z',
    signer: {
        kind: KIND.ledger,
        publicKeyHex: '0x01',
        derivationPath: "m/44'/354'/0'/0'/0'",
        ledgerAccountIndex: 0,
        ledgerAddressOffset: 0,
        ledgerDeviceName: 'Ledger Nano X',
    },
};

function makeState(accounts: VaultAccountPublicInfo[], overrides: Partial<PopupState> = {}): PopupState {
    return {
        hasVault: true,
        isLocked: false,
        network: { ...DEFAULT_NETWORK },
        autoLockMinutes: DEFAULT_AUTO_LOCK_MINUTES,
        blockTimeSeconds: DEFAULT_BLOCK_TIME_SECONDS,
        permissions: [],
        pendingRequests: [],
        developerMode: false,
        devModeAutoDisableHours: 4,
        devModeEnabledAt: null,
        devModeExpiredNotice: false,
        verboseLogging: false,
        showTxCountdown: false,
        passkeyEnabled: false,
        pendingPureProxySetup: null,
        enabledDevAccounts: [],
        proxyRelationships: [],
        pendingAnnouncements: [],
        pureProxyMetas: [],
        pureProxyChainStatuses: {},
        taoPriceInFiat: null,
        fiatCurrency: 'usd',
        stakingPreferences: DEFAULT_STAKING_PREFERENCES,
        minStakeRao: null,
        ...overrides,
        accounts,
    };
}

function appendTourTarget(targetId: string): void {
    const target = document.createElement('div');
    target.dataset.tourId = targetId;
    target.getBoundingClientRect = vi.fn(
        () =>
            ({
                top: 120,
                left: 40,
                width: 300,
                height: 50,
                right: 340,
                bottom: 170,
                x: 40,
                y: 120,
                toJSON: () => undefined,
            }) as DOMRect,
    );
    document.body.append(target);
}

beforeAll(async () => {
    vi.stubGlobal('chrome', {
        runtime: { getURL: (path: string) => `/mock/${path}` },
        storage: { local: { get: vi.fn().mockResolvedValue({}), set: vi.fn().mockResolvedValue(undefined) } },
        i18n: { getUILanguage: () => 'en' },
    });
    await setupI18nForTests();
});

beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '';
    productTourSuppressed.value = false;
    productTourReplayRequest.value = null;
    walletState.value = makeState([SOFTWARE_ACCOUNT]);
    selectedAddress.value = SOFTWARE_ACCOUNT.address;
    showPendingTab.value = false;
    replace('home');
});

afterEach(() => {
    cleanup();
    document.body.innerHTML = '';
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('ProductTourHost', () => {
    it('renders the first launch tour from the app-level host', async () => {
        replace('welcome');
        render(<ProductTourHost />);

        await waitFor(() => {
            expect(document.body.textContent).toContain('Welcome to Taoswap Wallet');
        });
    });

    it('does not show the home tour to existing users without a pending trigger', () => {
        appendTourTarget(TOUR_TARGETS.homeFirstAccount.accountControls);

        render(<ProductTourHost />);

        expect(document.body.textContent).not.toContain('Your wallet controls');
    });

    it('shows software account copy without Account details after the first account trigger', async () => {
        appendTourTarget(TOUR_TARGETS.homeFirstAccount.accountControls);
        markHomeFirstAccountTourPendingIfNeeded(0, [SOFTWARE_ACCOUNT]);

        render(<ProductTourHost />);

        await waitFor(() => {
            expect(document.body.textContent).toContain('Your wallet controls');
        });
        expect(document.body.textContent).toContain('active account');
        expect(document.body.textContent).not.toContain('Account details');
    });

    it('shows Ledger badge copy for a Ledger account', async () => {
        walletState.value = makeState([LEDGER_ACCOUNT]);
        selectedAddress.value = LEDGER_ACCOUNT.address;
        appendTourTarget(TOUR_TARGETS.homeFirstAccount.accountControls);
        markHomeFirstAccountTourPendingIfNeeded(0, [LEDGER_ACCOUNT]);

        render(<ProductTourHost />);

        await waitFor(() => {
            expect(document.body.textContent).toContain('Ledger badge');
        });
        expect(document.body.textContent).toContain('account details');
    });

    it('clears the home pending flag when the home tour is skipped', async () => {
        appendTourTarget(TOUR_TARGETS.homeFirstAccount.accountControls);
        markHomeFirstAccountTourPendingIfNeeded(0, [SOFTWARE_ACCOUNT]);
        render(<ProductTourHost />);

        await waitFor(() => {
            expect(document.body.textContent).toContain('Your wallet controls');
        });
        fireEvent.click(document.querySelector('.product-tour__actions .btn--secondary') as HTMLButtonElement);
        cleanup();

        render(<ProductTourHost />);

        expect(document.body.textContent).not.toContain('Your wallet controls');
    });

    it.each([
        ['discover', 'Discover subnets'],
        ['settings', 'Wallet settings'],
    ] as const)('selects the %s root tour from registry metadata', async (rootScreen, title) => {
        replace(rootScreen);

        render(<ProductTourHost />);

        await waitFor(() => expect(screen.getByRole('dialog', { name: title })).toBeTruthy());
    });

    it('does not start Pending while announcements remains current but unavailable, then starts when available', async () => {
        replace('announcements');
        const { container } = render(<ProductTourHost />);

        expect(container.textContent).not.toContain('Review pending activity');

        act(() => {
            showPendingTab.value = true;
            walletState.value = makeState([SOFTWARE_ACCOUNT], { pendingVerified: true, pendingCount: 1 });
        });

        await waitFor(() => expect(container.textContent).toContain('Review pending activity'));
    });

    it('keeps an active Pending tour visible after Pending becomes unavailable', async () => {
        showPendingTab.value = true;
        walletState.value = makeState([SOFTWARE_ACCOUNT], { pendingVerified: true, pendingCount: 1 });
        replace('announcements');
        const { container } = render(<ProductTourHost />);
        await waitFor(() => expect(container.textContent).toContain('Review pending activity'));

        act(() => {
            walletState.value = makeState([SOFTWARE_ACCOUNT], { pendingVerified: true, pendingCount: 0 });
        });

        expect(container.textContent).toContain('Review pending activity');
    });

    it('keeps a manual request pending behind the global notice and starts it after dismissal', async () => {
        walletState.value = makeState([SOFTWARE_ACCOUNT], { devModeExpiredNotice: true });
        replace('settings');
        requestProductTourReplay('settings');
        const request = productTourReplayRequest.value;
        const { container } = render(<ProductTourHost />);

        expect(container.textContent).not.toContain('Wallet settings');
        expect(productTourReplayRequest.value).toBe(request);

        act(() => {
            walletState.value = makeState([SOFTWARE_ACCOUNT]);
        });

        await waitFor(() => expect(container.textContent).toContain('Wallet settings'));
        expect(productTourReplayRequest.value).toBeNull();
    });

    it('cancels an unconsumed replay request after leaving its root screen', async () => {
        localStorage.setItem(productTourStorageKey(DISCOVER_TOUR), 'seen');
        walletState.value = makeState([SOFTWARE_ACCOUNT], { devModeExpiredNotice: true });
        replace('discover');
        requestProductTourReplay('discover');
        render(<ProductTourHost />);

        expect(productTourReplayRequest.value?.tourId).toBe('discover');

        act(() => replace('settings'));
        await waitFor(() => expect(productTourReplayRequest.value).toBeNull());

        act(() => {
            replace('discover');
            walletState.value = makeState([SOFTWARE_ACCOUNT]);
        });

        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('suppresses an active wallet tour for the global notice and resumes the exact current step', async () => {
        replace('settings');
        render(<ProductTourHost />);
        await waitFor(() => expect(screen.getByRole('dialog', { name: 'Wallet settings' })).toBeTruthy());
        fireEvent.click(screen.getByRole('button', { name: 'Next' }));
        expect(screen.getByRole('dialog', { name: 'Guided tours' })).toBeTruthy();

        act(() => {
            walletState.value = makeState([SOFTWARE_ACCOUNT], { devModeExpiredNotice: true });
        });
        expect(screen.queryByRole('dialog')).toBeNull();

        act(() => {
            walletState.value = makeState([SOFTWARE_ACCOUNT]);
        });
        await waitFor(() => expect(screen.getByRole('dialog', { name: 'Guided tours' })).toBeTruthy());
    });

    it('defers an unseen automatic wallet tour behind the global notice and starts it after dismissal', async () => {
        walletState.value = makeState([SOFTWARE_ACCOUNT], { devModeExpiredNotice: true });
        replace('settings');
        render(<ProductTourHost />);

        expect(screen.queryByRole('dialog')).toBeNull();
        expect(productTourReplayRequest.value).toBeNull();

        act(() => {
            walletState.value = makeState([SOFTWARE_ACCOUNT]);
        });

        await waitFor(() => expect(screen.getByRole('dialog', { name: 'Wallet settings' })).toBeTruthy());
    });

    it('launches unseen Home manually without a pending trigger and completes it automatically', async () => {
        requestProductTourReplay('homeFirstAccount');
        render(<ProductTourHost />);
        await waitFor(() => expect(screen.getByRole('dialog', { name: 'Your wallet controls' })).toBeTruthy());

        for (let index = 0; index < HOME_FIRST_ACCOUNT_TOUR.steps.length - 1; index += 1) {
            fireEvent.click(screen.getByRole('button', { name: 'Next' }));
        }
        fireEvent.click(screen.getByRole('button', { name: 'Done' }));

        expect(screen.queryByRole('dialog')).toBeNull();
        expect(localStorage.getItem(productTourStorageKey(HOME_FIRST_ACCOUNT_TOUR))).toBe('seen');
        expect(localStorage.getItem(productTourPendingStorageKey(HOME_FIRST_ACCOUNT_TOUR))).toBeNull();
    });

    it('does not launch a requested Home tour without an active account', () => {
        walletState.value = makeState([]);
        selectedAddress.value = null;
        requestProductTourReplay('homeFirstAccount');
        const request = productTourReplayRequest.value;

        render(<ProductTourHost />);

        expect(screen.queryByRole('dialog')).toBeNull();
        expect(productTourReplayRequest.value).toBe(request);
    });

    it.each([
        ['without a vault', { hasVault: false }, { hasVault: true }],
        ['while the vault is locked', { isLocked: true }, { isLocked: false }],
    ] as const)(
        'keeps a manual Home request unconsumed %s and starts when that prerequisite returns',
        async (_case, ineligibleState, eligibleState) => {
            walletState.value = makeState([SOFTWARE_ACCOUNT], ineligibleState);
            requestProductTourReplay('homeFirstAccount');
            const request = productTourReplayRequest.value;
            render(<ProductTourHost />);

            expect(screen.queryByRole('dialog')).toBeNull();
            expect(productTourReplayRequest.value).toBe(request);

            act(() => {
                walletState.value = makeState([SOFTWARE_ACCOUNT], eligibleState);
            });

            await waitFor(() => expect(screen.getByRole('dialog', { name: 'Your wallet controls' })).toBeTruthy());
            expect(productTourReplayRequest.value).toBeNull();
        },
    );

    it.each(['Done', 'Skip', 'final missing target'] as const)(
        'leaves seen Home completion and pending storage byte-for-byte unchanged after %s replay',
        async (terminalPath) => {
            const completionKey = productTourStorageKey(HOME_FIRST_ACCOUNT_TOUR);
            const pendingKey = productTourPendingStorageKey(HOME_FIRST_ACCOUNT_TOUR);
            localStorage.setItem(completionKey, 'seen');
            localStorage.setItem(pendingKey, 'pending');
            const setItem = vi.spyOn(Storage.prototype, 'setItem');
            const removeItem = vi.spyOn(Storage.prototype, 'removeItem');
            requestProductTourReplay('homeFirstAccount');
            render(<ProductTourHost />);
            await waitFor(() => expect(screen.getByRole('dialog', { name: 'Your wallet controls' })).toBeTruthy());

            if (terminalPath === 'Skip') {
                fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
            } else if (terminalPath === 'Done') {
                for (let index = 0; index < HOME_FIRST_ACCOUNT_TOUR.steps.length - 1; index += 1) {
                    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
                }
                fireEvent.click(screen.getByRole('button', { name: 'Done' }));
            } else {
                for (let index = 0; index < HOME_FIRST_ACCOUNT_TOUR.steps.length; index += 1) {
                    fireEvent.click(screen.getByRole('button', { name: 'Missing target' }));
                }
            }

            expect(screen.queryByRole('dialog')).toBeNull();
            expect(setItem).not.toHaveBeenCalled();
            expect(removeItem).not.toHaveBeenCalled();
            expect(localStorage.getItem(completionKey)).toBe('seen');
            expect(localStorage.getItem(pendingKey)).toBe('pending');
        },
    );
});
