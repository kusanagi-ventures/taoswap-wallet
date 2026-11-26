/**
 * Unit tests for ProxyDiscover (proxy-discover.test.tsx).
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_STAKING_PREFERENCES } from '../../../../shared/staking-preferences';
import { cleanup, render, screen, waitFor } from '@testing-library/preact';
import { walletState } from '../../../lib/store';
import { KIND, type PopupState, type VaultAccountPublicInfo } from '../../../../shared/types';
import { DEFAULT_NETWORK, DEFAULT_AUTO_LOCK_MINUTES } from '../../../../shared/constants';
import { initLanguage } from '../../../../i18n';

const { sendMessageMock, popMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
    popMock: vi.fn(),
}));

vi.mock('../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../lib/navigate', async (importOriginal) => {
    const mod = await importOriginal<typeof import('../../../lib/navigate')>();
    return {
        ...mod,
        pop: (...args: unknown[]) => popMock(...args),
    };
});

vi.mock('../../../components/Header', () => ({
    Header: ({ title, onBack }: { title: string; onBack?: () => void }) => (
        <div data-testid="header">
            {onBack && (
                <button data-testid="back" type="button" onClick={onBack}>
                    Back
                </button>
            )}
            <span>{title}</span>
        </div>
    ),
}));

vi.mock('../../../components/ErrorSheet', () => ({
    ErrorSheet: ({ error }: { error: string }) => (error ? <div data-testid="error-sheet">{error}</div> : null),
}));

vi.mock('../../../components/CollapsibleSection', () => ({
    CollapsibleSection: ({ title, count, children, trailing, onTrailingClick }: any) => (
        <div data-testid="collapsible-section">
            <div data-testid="collapsible-header">
                <span data-testid="collapsible-title">{title}</span>
                {count > 0 && <span data-testid="collapsible-count">{count}</span>}
                {trailing && (
                    <span data-testid="collapsible-trailing" onClick={onTrailingClick}>
                        {trailing}
                    </span>
                )}
            </div>
            <div data-testid="collapsible-body">{children}</div>
        </div>
    ),
}));

const { navigateToAccountMock } = vi.hoisted(() => ({
    navigateToAccountMock: vi.fn(),
}));

vi.mock('../../../lib/account-navigation', () => ({
    navigateToAccount: (...args: unknown[]) => navigateToAccountMock(...args),
}));

vi.mock('../../../components/icons', () => ({
    ChevronRightIcon: ({ size }: { size: number }) => <span data-testid="chevron-right" />,
}));

vi.mock('../../../components/ui', () => ({
    Button: ({ children, onClick, disabled }: { children: any; onClick?: () => void; disabled?: boolean }) => (
        <button type="button" data-testid="ui-button" onClick={onClick} disabled={disabled}>
            {children}
        </button>
    ),
    Badge: ({ children, variant }: { children: any; variant?: string }) => (
        <span data-testid="badge" data-variant={variant}>
            {children}
        </span>
    ),
    Identicon: () => <span data-testid="identicon" />,
    OrbitSpinner: () => <span data-testid="orbit-spinner" />,
    CopyButton: ({ text, ariaLabel }: { text: string; ariaLabel?: string }) => (
        <button data-testid="copy-button" data-copy-text={text} aria-label={ariaLabel}>
            Copy
        </button>
    ),
}));

const ADDR_SOFTWARE = '5GTZtWVdKjQjBhVfHCksMi3gHnbJNEvsNmR3JnDpkuX9NjnX';
const ADDR_LEDGER = '5FxP1CGMfQdetov1bgdmBiSPEe58LvpGfevEFyC6r54pQLVu';
const ADDR_MULTISIG = '5HpG9w8EBLe5XCrbczpwq5TSXvedjrBGCwqxK1iQ7qUsSWFc';
const ADDR_WATCH = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjDLQgNJNEfhbknkg';
const ADDR_PURE = '5CiPPseXPECbkjWCa6MnjNokrgYjMqmKndv2rSneWj3VR3nA';
const ADDR_DELEGATE_EXTERNAL = '5EYBm6bQQ1eCAzVtNyqKWJWJRBPB7hKZbVpXvK6M9oJZLTHa';
const ADDR_DEV = '5HGjWAeFDfFCWPsjFQdVV2Msvz2XtMktvgocEZcCj68kUMaw';

function makeAccount(addr: string, label: string, kind: string = KIND.software): VaultAccountPublicInfo {
    return {
        id: `id_${addr.slice(-6)}`,
        label,
        address: addr,
        createdAt: '2024-01-01T00:00:00.000Z',
        signer: { kind } as VaultAccountPublicInfo['signer'],
    };
}

function makeState(accounts: VaultAccountPublicInfo[], proxyRelationships: any[] = []): PopupState {
    return {
        hasVault: true,
        isLocked: false,
        accounts,
        network: { ...DEFAULT_NETWORK },
        autoLockMinutes: DEFAULT_AUTO_LOCK_MINUTES,
        blockTimeSeconds: 12,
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
        proxyRelationships,
        pendingAnnouncements: [],
        pureProxyMetas: [],
        taoPriceInFiat: null,
        fiatCurrency: 'usd',
        stakingPreferences: DEFAULT_STAKING_PREFERENCES,
        minStakeRao: null,
    };
}

let ProxyDiscover: typeof import('../ProxyDiscover').ProxyDiscover;

describe('ProxyDiscover', () => {
    beforeAll(async () => {
        await initLanguage();
    });

    beforeEach(async () => {
        sendMessageMock.mockReset();
        popMock.mockReset();
        navigateToAccountMock.mockReset();
        ({ ProxyDiscover } = await import('../ProxyDiscover'));
    });

    afterEach(() => {
        cleanup();
        vi.restoreAllMocks();
    });

    it('shows OrbitSpinner during scanning', async () => {
        let resolveScan!: (v: any) => void;
        sendMessageMock.mockImplementation(
            () =>
                new Promise((r) => {
                    resolveScan = r;
                }),
        );
        walletState.value = makeState([makeAccount(ADDR_SOFTWARE, 'Alice')]);

        render(<ProxyDiscover />);
        expect(screen.getByTestId('orbit-spinner')).toBeTruthy();

        resolveScan({ proxies: [] });
        await waitFor(() => {
            expect(screen.queryByTestId('orbit-spinner')).toBeNull();
        });
    });

    it('shows empty state when 0 results after scan', async () => {
        sendMessageMock.mockResolvedValue({ proxies: [] });
        walletState.value = makeState([makeAccount(ADDR_SOFTWARE, 'Alice')]);

        render(<ProxyDiscover />);
        await waitFor(() => {
            expect(screen.queryByTestId('orbit-spinner')).toBeNull();
        });
        expect(screen.getByText('No proxy relationships found for your accounts.')).toBeTruthy();
    });

    it('shows empty state when no scannable accounts (only watch-only)', () => {
        walletState.value = makeState([makeAccount(ADDR_WATCH, 'Watcher', KIND.watch_only)]);

        render(<ProxyDiscover />);
        expect(screen.queryByTestId('orbit-spinner')).toBeNull();
        expect(screen.getByText('No scannable accounts in the wallet.')).toBeTruthy();
    });

    it('does not scan pure_proxy accounts', async () => {
        walletState.value = makeState([
            makeAccount(ADDR_SOFTWARE, 'Alice'),
            makeAccount(ADDR_PURE, 'Pure', KIND.pure_proxy),
        ]);
        sendMessageMock.mockResolvedValue({ proxies: [] });

        render(<ProxyDiscover />);
        await waitFor(() => {
            expect(screen.queryByTestId('orbit-spinner')).toBeNull();
        });
        expect(sendMessageMock).toHaveBeenCalledTimes(1);
        expect(sendMessageMock).toHaveBeenCalledWith('query_chain_proxies', { realAddress: ADDR_SOFTWARE });
    });

    it('groups results by real account and shows delegate info', async () => {
        const delegate = makeAccount(ADDR_LEDGER, 'Bob-Ledger', KIND.ledger);
        walletState.value = makeState([makeAccount(ADDR_SOFTWARE, 'Alice'), delegate]);
        sendMessageMock.mockImplementation((_action: string, payload: any) => {
            if (payload?.realAddress === ADDR_SOFTWARE) {
                return Promise.resolve({
                    proxies: [{ delegate: ADDR_LEDGER, proxyType: 'Any', delay: 0 }],
                });
            }
            return Promise.resolve({ proxies: [] });
        });

        render(<ProxyDiscover />);
        await waitFor(() => {
            expect(screen.queryByTestId('orbit-spinner')).toBeNull();
        });
        expect(screen.getByText('Bob-Ledger')).toBeTruthy();
        expect(screen.getByText(/Type: Any/)).toBeTruthy();
        expect(screen.getByText(/Delay: 0 blocks/)).toBeTruthy();
    });

    it('renders CollapsibleSection with Real Account badge and navigation', async () => {
        const delegate = makeAccount(ADDR_LEDGER, 'Bob-Ledger', KIND.ledger);
        walletState.value = makeState([makeAccount(ADDR_SOFTWARE, 'Alice'), delegate]);
        sendMessageMock.mockImplementation((_action: string, payload: any) => {
            if (payload?.realAddress === ADDR_SOFTWARE) {
                return Promise.resolve({
                    proxies: [{ delegate: ADDR_LEDGER, proxyType: 'Any', delay: 0 }],
                });
            }
            return Promise.resolve({ proxies: [] });
        });

        render(<ProxyDiscover />);
        await waitFor(() => {
            expect(screen.queryByTestId('orbit-spinner')).toBeNull();
        });

        expect(screen.getByTestId('collapsible-section')).toBeTruthy();
        expect(screen.getByTestId('collapsible-title').textContent).toBe('Alice');
        expect(screen.getByTestId('collapsible-count').textContent).toBe('1');
        const trailing = screen.getByTestId('collapsible-trailing');
        expect(trailing.textContent).toContain('Real Account');

        trailing.click();
        expect(navigateToAccountMock).toHaveBeenCalledTimes(1);
        expect(navigateToAccountMock).toHaveBeenCalledWith(expect.objectContaining({ address: ADDR_SOFTWARE }));
    });

    it('shows Badge "In wallet" + Import button for delegate with capability', async () => {
        const delegate = makeAccount(ADDR_LEDGER, 'Bob-Ledger', KIND.ledger);
        walletState.value = makeState([makeAccount(ADDR_SOFTWARE, 'Alice'), delegate]);
        sendMessageMock.mockImplementation((_action: string, payload: any) => {
            if (payload?.realAddress === ADDR_SOFTWARE) {
                return Promise.resolve({
                    proxies: [{ delegate: ADDR_LEDGER, proxyType: 'Any', delay: 0 }],
                });
            }
            return Promise.resolve({ proxies: [] });
        });

        render(<ProxyDiscover />);
        await waitFor(() => {
            expect(screen.queryByTestId('orbit-spinner')).toBeNull();
        });

        const badges = screen.getAllByTestId('badge');
        expect(badges.some((b) => b.textContent === 'In wallet')).toBe(true);
        const buttons = screen.getAllByTestId('ui-button');
        expect(buttons.some((b) => b.textContent === 'Import')).toBe(true);
    });

    it('shows Badge "In wallet" + "Cannot act as delegate" for watch-only delegate', async () => {
        const watchDelegate = makeAccount(ADDR_WATCH, 'Watcher', KIND.watch_only);
        walletState.value = makeState([makeAccount(ADDR_SOFTWARE, 'Alice'), watchDelegate]);
        sendMessageMock.mockImplementation((_action: string, payload: any) => {
            if (payload?.realAddress === ADDR_SOFTWARE) {
                return Promise.resolve({
                    proxies: [{ delegate: ADDR_WATCH, proxyType: 'Any', delay: 0 }],
                });
            }
            return Promise.resolve({ proxies: [] });
        });

        render(<ProxyDiscover />);
        await waitFor(() => {
            expect(screen.queryByTestId('orbit-spinner')).toBeNull();
        });

        const badges = screen.getAllByTestId('badge');
        expect(badges.some((b) => b.textContent === 'In wallet')).toBe(true);
        expect(screen.getByText('Cannot act as delegate')).toBeTruthy();
        const buttons = screen.queryAllByTestId('ui-button');
        expect(buttons.every((b) => b.textContent !== 'Import')).toBe(true);
    });

    it('shows Badge "External" + CopyButton for delegate not in wallet', async () => {
        walletState.value = makeState([makeAccount(ADDR_SOFTWARE, 'Alice')]);
        sendMessageMock.mockImplementation((_action: string, payload: any) => {
            if (payload?.realAddress === ADDR_SOFTWARE) {
                return Promise.resolve({
                    proxies: [{ delegate: ADDR_DELEGATE_EXTERNAL, proxyType: 'Governance', delay: 5 }],
                });
            }
            return Promise.resolve({ proxies: [] });
        });

        render(<ProxyDiscover />);
        await waitFor(() => {
            expect(screen.queryByTestId('orbit-spinner')).toBeNull();
        });

        const badges = screen.getAllByTestId('badge');
        expect(badges.some((b) => b.textContent === 'External')).toBe(true);
        const copyBtn = screen.getByTestId('copy-button');
        expect(copyBtn.getAttribute('data-copy-text')).toBe(ADDR_DELEGATE_EXTERNAL);
        expect(screen.getByText(/Delay: 5 blocks/)).toBeTruthy();
    });

    it('does not show already imported relationships', async () => {
        const delegate = makeAccount(ADDR_LEDGER, 'Bob-Ledger', KIND.ledger);
        walletState.value = makeState(
            [makeAccount(ADDR_SOFTWARE, 'Alice'), delegate],
            [
                {
                    id: 'existing-1',
                    kind: KIND.proxy,
                    delegateAddress: ADDR_LEDGER,
                    realAddress: ADDR_SOFTWARE,
                    proxyType: 'Any',
                    delay: 0,
                    createdAt: '2024-01-01T00:00:00.000Z',
                    verified: true,
                    realPaysFee: true,
                },
            ],
        );
        sendMessageMock.mockImplementation((_action: string, payload: any) => {
            if (payload?.realAddress === ADDR_SOFTWARE) {
                return Promise.resolve({
                    proxies: [{ delegate: ADDR_LEDGER, proxyType: 'Any', delay: 0 }],
                });
            }
            return Promise.resolve({ proxies: [] });
        });

        render(<ProxyDiscover />);
        await waitFor(() => {
            expect(screen.queryByTestId('orbit-spinner')).toBeNull();
        });

        expect(screen.getByText('No proxy relationships found for your accounts.')).toBeTruthy();
    });

    it('Import button calls sendMessage with correct payload and then verifies', async () => {
        const delegate = makeAccount(ADDR_LEDGER, 'Bob-Ledger', KIND.ledger);
        const baseState = makeState([makeAccount(ADDR_SOFTWARE, 'Alice'), delegate]);
        walletState.value = baseState;

        const stateAfterImport = makeState(
            [makeAccount(ADDR_SOFTWARE, 'Alice'), delegate],
            [
                {
                    id: 'new-rel',
                    kind: KIND.proxy,
                    delegateAddress: ADDR_LEDGER,
                    realAddress: ADDR_SOFTWARE,
                    proxyType: 'Any',
                    delay: 0,
                    createdAt: '2024-01-01T00:00:00.000Z',
                    verified: false,
                    realPaysFee: true,
                },
            ],
        );

        sendMessageMock.mockImplementation((action: string, payload: any) => {
            if (action === 'query_chain_proxies') {
                if (payload?.realAddress === ADDR_SOFTWARE) {
                    return Promise.resolve({
                        proxies: [{ delegate: ADDR_LEDGER, proxyType: 'Any', delay: 0 }],
                    });
                }
                return Promise.resolve({ proxies: [] });
            }
            if (action === 'add_proxy_relationship') {
                return Promise.resolve(stateAfterImport);
            }
            if (action === 'verify_proxy_relationships') {
                return Promise.resolve(stateAfterImport);
            }
            return Promise.resolve({});
        });

        render(<ProxyDiscover />);
        await waitFor(() => {
            expect(screen.queryByTestId('orbit-spinner')).toBeNull();
        });

        const importBtn = screen.getAllByTestId('ui-button').find((b) => b.textContent === 'Import');
        expect(importBtn).toBeTruthy();
        importBtn!.click();

        await waitFor(() => {
            expect(sendMessageMock).toHaveBeenCalledWith('add_proxy_relationship', {
                delegateAddress: ADDR_LEDGER,
                realAddress: ADDR_SOFTWARE,
                proxyType: 'Any',
                delay: 0,
            });
        });

        await waitFor(() => {
            expect(sendMessageMock).toHaveBeenCalledWith('verify_proxy_relationships');
        });
    });

    it('shows externalHint when external delegates exist', async () => {
        walletState.value = makeState([makeAccount(ADDR_SOFTWARE, 'Alice')]);
        sendMessageMock.mockImplementation((_action: string, payload: any) => {
            if (payload?.realAddress === ADDR_SOFTWARE) {
                return Promise.resolve({
                    proxies: [{ delegate: ADDR_DELEGATE_EXTERNAL, proxyType: 'Any', delay: 0 }],
                });
            }
            return Promise.resolve({ proxies: [] });
        });

        render(<ProxyDiscover />);
        await waitFor(() => {
            expect(screen.queryByTestId('orbit-spinner')).toBeNull();
        });

        expect(
            screen.getByText('External delegates are not in your wallet. Copy the address and add the account first.'),
        ).toBeTruthy();
    });

    it('does not show externalHint when all delegates are in wallet', async () => {
        const delegate = makeAccount(ADDR_LEDGER, 'Bob-Ledger', KIND.ledger);
        walletState.value = makeState([makeAccount(ADDR_SOFTWARE, 'Alice'), delegate]);
        sendMessageMock.mockImplementation((_action: string, payload: any) => {
            if (payload?.realAddress === ADDR_SOFTWARE) {
                return Promise.resolve({
                    proxies: [{ delegate: ADDR_LEDGER, proxyType: 'Any', delay: 0 }],
                });
            }
            return Promise.resolve({ proxies: [] });
        });

        render(<ProxyDiscover />);
        await waitFor(() => {
            expect(screen.queryByTestId('orbit-spinner')).toBeNull();
        });

        expect(screen.queryByText(/External delegates/)).toBeNull();
    });

    it('shows error state when all RPC calls fail', async () => {
        walletState.value = makeState([makeAccount(ADDR_SOFTWARE, 'Alice')]);
        sendMessageMock.mockRejectedValue(new Error('Network error'));

        render(<ProxyDiscover />);
        await waitFor(() => {
            expect(screen.queryByTestId('orbit-spinner')).toBeNull();
        });

        expect(screen.getByTestId('error-sheet')).toBeTruthy();
        expect(screen.getByTestId('error-sheet').textContent).toContain('Failed to query chain');
    });

    it('relationship disappears from list after import (walletState update)', async () => {
        const delegate = makeAccount(ADDR_LEDGER, 'Bob-Ledger', KIND.ledger);
        const baseState = makeState([makeAccount(ADDR_SOFTWARE, 'Alice'), delegate]);
        walletState.value = baseState;

        const stateAfterImport = makeState(
            [makeAccount(ADDR_SOFTWARE, 'Alice'), delegate],
            [
                {
                    id: 'new-rel',
                    kind: KIND.proxy,
                    delegateAddress: ADDR_LEDGER,
                    realAddress: ADDR_SOFTWARE,
                    proxyType: 'Any',
                    delay: 0,
                    createdAt: '2024-01-01T00:00:00.000Z',
                    verified: false,
                    realPaysFee: true,
                },
            ],
        );

        sendMessageMock.mockImplementation((action: string, payload: any) => {
            if (action === 'query_chain_proxies') {
                if (payload?.realAddress === ADDR_SOFTWARE) {
                    return Promise.resolve({
                        proxies: [{ delegate: ADDR_LEDGER, proxyType: 'Any', delay: 0 }],
                    });
                }
                return Promise.resolve({ proxies: [] });
            }
            if (action === 'add_proxy_relationship') return Promise.resolve(stateAfterImport);
            if (action === 'verify_proxy_relationships') return Promise.resolve(stateAfterImport);
            return Promise.resolve({});
        });

        render(<ProxyDiscover />);
        await waitFor(() => {
            expect(screen.queryByTestId('orbit-spinner')).toBeNull();
        });
        expect(screen.getByText('Bob-Ledger')).toBeTruthy();

        const importBtn = screen.getAllByTestId('ui-button').find((b) => b.textContent === 'Import');
        importBtn!.click();

        await waitFor(() => {
            expect(screen.getByText('No proxy relationships found for your accounts.')).toBeTruthy();
        });
    });

    it('hides account group if all its relationships are already imported', async () => {
        const delegate = makeAccount(ADDR_LEDGER, 'Bob-Ledger', KIND.ledger);
        walletState.value = makeState(
            [makeAccount(ADDR_SOFTWARE, 'Alice'), delegate],
            [
                {
                    id: 'existing-1',
                    kind: KIND.proxy,
                    delegateAddress: ADDR_LEDGER,
                    realAddress: ADDR_SOFTWARE,
                    proxyType: 'Any',
                    delay: 0,
                    createdAt: '2024-01-01T00:00:00.000Z',
                    verified: true,
                    realPaysFee: true,
                },
            ],
        );

        sendMessageMock.mockImplementation((_action: string, payload: any) => {
            if (payload?.realAddress === ADDR_SOFTWARE) {
                return Promise.resolve({
                    proxies: [{ delegate: ADDR_LEDGER, proxyType: 'Any', delay: 0 }],
                });
            }
            return Promise.resolve({ proxies: [] });
        });

        render(<ProxyDiscover />);
        await waitFor(() => {
            expect(screen.queryByTestId('orbit-spinner')).toBeNull();
        });

        expect(screen.queryByText('Alice')).toBeNull();
        expect(screen.getByText('No proxy relationships found for your accounts.')).toBeTruthy();
    });

    it('shows import error in ErrorSheet', async () => {
        const delegate = makeAccount(ADDR_LEDGER, 'Bob-Ledger', KIND.ledger);
        walletState.value = makeState([makeAccount(ADDR_SOFTWARE, 'Alice'), delegate]);

        sendMessageMock.mockImplementation((action: string, payload: any) => {
            if (action === 'query_chain_proxies') {
                if (payload?.realAddress === ADDR_SOFTWARE) {
                    return Promise.resolve({
                        proxies: [{ delegate: ADDR_LEDGER, proxyType: 'Any', delay: 0 }],
                    });
                }
                return Promise.resolve({ proxies: [] });
            }
            if (action === 'add_proxy_relationship') {
                return Promise.reject(new Error('Delegate account not found in wallet.'));
            }
            return Promise.resolve({});
        });

        render(<ProxyDiscover />);
        await waitFor(() => {
            expect(screen.queryByTestId('orbit-spinner')).toBeNull();
        });

        const importBtn = screen.getAllByTestId('ui-button').find((b) => b.textContent === 'Import');
        importBtn!.click();

        await waitFor(() => {
            expect(screen.getByTestId('error-sheet')).toBeTruthy();
            expect(screen.getByTestId('error-sheet').textContent).toContain('Delegate account not found');
        });
    });

    it('scans multisig accounts (multisig can be real)', async () => {
        walletState.value = makeState([makeAccount(ADDR_MULTISIG, 'My Multisig', KIND.multisig)]);
        sendMessageMock.mockResolvedValue({ proxies: [] });

        render(<ProxyDiscover />);
        await waitFor(() => {
            expect(screen.queryByTestId('orbit-spinner')).toBeNull();
        });

        expect(sendMessageMock).toHaveBeenCalledWith('query_chain_proxies', { realAddress: ADDR_MULTISIG });
    });

    it('scans dev accounts', async () => {
        walletState.value = makeState([makeAccount(ADDR_DEV, 'Dev Account', KIND.dev)]);
        sendMessageMock.mockResolvedValue({ proxies: [] });

        render(<ProxyDiscover />);
        await waitFor(() => {
            expect(screen.queryByTestId('orbit-spinner')).toBeNull();
        });

        expect(sendMessageMock).toHaveBeenCalledWith('query_chain_proxies', { realAddress: ADDR_DEV });
    });

    it('back button calls pop', async () => {
        walletState.value = makeState([]);

        render(<ProxyDiscover />);
        screen.getByTestId('back').click();
        expect(popMock).toHaveBeenCalledTimes(1);
    });

    it('always shows delay label including delay 0', async () => {
        walletState.value = makeState([makeAccount(ADDR_SOFTWARE, 'Alice')]);
        sendMessageMock.mockImplementation((_action: string, payload: any) => {
            if (payload?.realAddress === ADDR_SOFTWARE) {
                return Promise.resolve({
                    proxies: [{ delegate: ADDR_DELEGATE_EXTERNAL, proxyType: 'Staking', delay: 100 }],
                });
            }
            return Promise.resolve({ proxies: [] });
        });

        render(<ProxyDiscover />);
        await waitFor(() => {
            expect(screen.queryByTestId('orbit-spinner')).toBeNull();
        });

        expect(screen.getByText(/Type: Staking/)).toBeTruthy();
        expect(screen.getByText(/Delay: 100 blocks/)).toBeTruthy();
    });
});
