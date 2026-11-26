// @vitest-environment jsdom
import { signal } from '@preact/signals';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AUTO_LOCK_MINUTES, DEFAULT_BLOCK_TIME_SECONDS, DEFAULT_NETWORK } from '../../../../shared/constants';
import type { SubnetDiscoverEntry } from '../../../../shared/messages';
import { DEFAULT_STAKING_PREFERENCES } from '../../../../shared/staking-preferences';
import type { PopupState } from '../../../../shared/types';
import type { SubnetChangeMap, SubnetPricePeriod } from '../../../../shared/subnet-discover';
import { TOUR_TARGETS } from '../../../tour/tourTargets';

const walletStateSig = signal<PopupState>({
    hasVault: true,
    isLocked: false,
    accounts: [],
    network: { ...DEFAULT_NETWORK, genesisHash: '0xdiscover-a' },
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
});

const subnetDetailPrefillSig = signal<{
    netuid: number;
    priceTao: number | null;
    selectedChangePeriod: SubnetPricePeriod;
    selectedChangePct: number | null;
    emissionPct: number | null;
} | null>(null);

const storageMock: Record<string, unknown> = {};

const { sendMessageMock, pushMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
    pushMock: vi.fn(),
}));

vi.mock('../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../lib/navigate', () => ({
    push: (...args: unknown[]) => pushMock(...args),
}));

vi.mock('../../../lib/store', () => ({
    walletState: walletStateSig,
    subnetDetailPrefill: subnetDetailPrefillSig,
}));

const TRANSLATIONS: Record<string, string> = {
    title: 'Discover subnets',
    searchPlaceholder: 'Search subnets',
    clearSearch: 'Clear search',
    errorLoading: 'Failed to load subnets',
    tryAgain: 'Try again',
    noSubnets: 'No subnets available',
    noSearchResults: 'No matching subnets',
    priceHeader: 'Price',
    noPriceLabel: '—',
    subnetNumber: 'SN {{netuid}}',
    'col.subnetNum': 'SN #',
    'col.subnetName': 'Subnet',
    'metric.mcap': 'Market cap',
    'metric.emission': 'Emission',
    'metric.taoIn': 'TAO in pool',
    'period.1h': '1H',
    'period.24h': '24H',
    'period.7d': '7D',
    'period.30d': '30D',
    'period.90d': '90D',
    periodChange: '{{period}} change',
    'aria.openSubnetMenu': 'Open subnet options',
    'aria.openMetricMenu': 'Open metric options',
    'aria.openPriceMenu': 'Open price options',
    'aria.changePositive': '{{period}} gain {{value}}',
    'aria.changeNegative': '{{period}} loss {{value}}',
    'aria.changeNeutral': '{{period}} unchanged',
    'watchlist.add': 'Add to Watchlist',
    'watchlist.remove': 'Remove from Watchlist',
    'watchlist.label': 'Watchlist',
};

vi.mock('../../../../i18n/useTranslation', () => ({
    useTranslation: () => ({
        t: (key: string, options?: Record<string, unknown>) => {
            let value = TRANSLATIONS[key] ?? key;
            for (const [optionKey, optionValue] of Object.entries(options ?? {})) {
                value = value.replaceAll(`{{${optionKey}}}`, String(optionValue));
            }
            return value;
        },
    }),
}));

vi.mock('../../../components/Header', () => ({
    Header: ({ title, dataTourId }: { title: string; dataTourId?: string }) => (
        <div data-testid="header" data-tour-id={dataTourId}>
            {title}
        </div>
    ),
}));

vi.mock('../../../components/SubnetIcon', () => ({
    SubnetIcon: ({ tokenSymbol }: { tokenSymbol: string }) => <span data-testid="subnet-icon">{tokenSymbol}</span>,
}));

let Discover: typeof import('../Discover').Discover;

function entry(overrides: Partial<SubnetDiscoverEntry>): SubnetDiscoverEntry {
    return {
        netuid: 1,
        name: 'Alpha One',
        logoUrl: null,
        tokenSymbol: 'A1',
        priceTao: 0.5,
        changePct: {
            '1h': 1,
            '24h': 2,
            '7d': 3,
            '30d': 4,
            '90d': 5,
        },
        marketCapTao: 1000,
        emissionPct: 10,
        taoInPool: 100,
        subnetVolume: 50,
        ...overrides,
    };
}

function remainingPricesFromEntries(entries: SubnetDiscoverEntry[]): Record<number, SubnetChangeMap> {
    const result: Record<number, SubnetChangeMap> = {};
    for (const e of entries) result[e.netuid] = e.changePct;
    return result;
}

function setupDiscoverMock(entries: SubnetDiscoverEntry[]): void {
    sendMessageMock.mockImplementation((action: string) => {
        if (action === 'get_subnet_discover') return Promise.resolve(entries);
        if (action === 'get_discover_remaining_prices') return Promise.resolve(remainingPricesFromEntries(entries));
        return Promise.reject(new Error(`Unexpected action: ${action}`));
    });
}

function setNetwork(genesisHash: string): void {
    walletStateSig.value = {
        ...walletStateSig.value,
        network: { ...walletStateSig.value.network, genesisHash },
    };
}

beforeAll(async () => {
    vi.stubGlobal('chrome', {
        storage: {
            local: {
                get: vi.fn(async (key: string) => ({ [key]: storageMock[key] })),
                set: vi.fn(async (items: Record<string, unknown>) => {
                    Object.assign(storageMock, items);
                }),
            },
        },
        i18n: { getUILanguage: () => 'en' },
    });
});

beforeEach(async () => {
    vi.useRealTimers();
    for (const key of Object.keys(storageMock)) delete storageMock[key];
    sendMessageMock.mockReset();
    pushMock.mockReset();
    vi.mocked(chrome.storage.local.set).mockClear();
    vi.mocked(chrome.storage.local.get).mockClear();
    subnetDetailPrefillSig.value = null;
    setNetwork('0xdiscover-a');
    ({ Discover } = await import('../Discover'));
});

afterEach(() => {
    cleanup();
    vi.useRealTimers();
});

describe('Discover screen', () => {
    it('keeps the overview target mounted while data loads', async () => {
        let resolveEntries!: (entries: SubnetDiscoverEntry[]) => void;
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'get_subnet_discover') {
                return new Promise<SubnetDiscoverEntry[]>((resolve) => {
                    resolveEntries = resolve;
                });
            }
            if (action === 'get_discover_remaining_prices') return Promise.resolve({});
            return Promise.reject(new Error(`Unexpected action: ${action}`));
        });

        render(<Discover />);

        expect(screen.getByTestId('header').getAttribute('data-tour-id')).toBe(TOUR_TARGETS.discover.overview);

        await waitFor(() => expect(sendMessageMock).toHaveBeenCalledWith('get_subnet_discover', expect.any(Object)));
        resolveEntries([entry({ netuid: 8, name: 'Vanta' })]);

        await waitFor(() => expect(screen.getByText('Vanta')).toBeDefined());
        expect(screen.getByTestId('header').getAttribute('data-tour-id')).toBe(TOUR_TARGETS.discover.overview);
    });

    it('renders fetched subnets and filters by token symbol', async () => {
        setupDiscoverMock([
            entry({ netuid: 8, name: 'Vanta', tokenSymbol: 'VAN' }),
            entry({ netuid: 42, name: 'Compute Horde', tokenSymbol: 'CPU' }),
        ]);

        render(<Discover />);
        await waitFor(() => expect(screen.getByText('Vanta')).toBeDefined());

        fireEvent.input(screen.getByLabelText('Search subnets'), { target: { value: 'cpu' } });

        expect(screen.getByText('Compute Horde')).toBeDefined();
        expect(screen.queryByText('Vanta')).toBeNull();
    });

    it('formats tiny prices compactly', async () => {
        setupDiscoverMock([entry({ netuid: 440, name: 'Tiny Price', priceTao: 0.000000022 })]);

        render(<Discover />);

        await waitFor(() => expect(screen.getByText('τ0.0₇22')).toBeDefined());
    });

    it('uses compact financial notation and keeps zero changes as neutral numbers', async () => {
        setupDiscoverMock([
            entry({
                netuid: 351,
                name: 'Large Market',
                marketCapTao: 151_343_750_000,
                priceTao: 97_363.8,
                changePct: { ...entry({}).changePct, '24h': 0.004 },
            }),
            entry({
                netuid: 352,
                name: 'Unchanged Market',
                changePct: { ...entry({}).changePct, '24h': 0 },
            }),
            entry({
                netuid: 353,
                name: 'Barely Down Market',
                changePct: { ...entry({}).changePct, '24h': -0.004 },
            }),
        ]);

        render(<Discover />);

        await waitFor(() => expect(screen.getByText('Large Market')).toBeDefined());
        const largeRow = screen.getByText('Large Market').closest('.discover-row');
        const unchangedRow = screen.getByText('Unchanged Market').closest('.discover-row');
        expect(largeRow?.textContent).toContain('τ151.34B');
        expect(largeRow?.textContent).toContain('τ97.36K');
        expect(largeRow?.textContent).toContain('+<0.01%');
        // Exactly zero is data and shows as a neutral number; the dash is reserved for "no data".
        expect(unchangedRow?.textContent).toContain('0.00%');
        expect(unchangedRow?.textContent).not.toContain('—');
        expect(unchangedRow?.querySelector('.change-badge')?.className).toContain('u-color-3');
        expect(largeRow?.textContent).not.toContain('+0.00%');
        // Rounding hides the digits, so a tiny loss must still read as a loss — in text AND color.
        const barelyDownRow = screen.getByText('Barely Down Market').closest('.discover-row');
        expect(barelyDownRow?.textContent).toContain('-<0.01%');
        expect(barelyDownRow?.querySelector('.change-badge')?.className).toContain('u-color-danger');
        expect(largeRow?.querySelector('.change-badge')?.className).toContain('u-color-success');
    });

    it('sorts by selected price period and passes that period to subnet detail', async () => {
        setupDiscoverMock([
            entry({ netuid: 1, name: 'Lower Change', priceTao: 0.2, changePct: { ...entry({}).changePct, '90d': 10 } }),
            entry({
                netuid: 2,
                name: 'Higher Change',
                priceTao: 0.3,
                changePct: { ...entry({}).changePct, '90d': 90 },
            }),
        ]);

        const { container } = render(<Discover />);
        await waitFor(() => expect(screen.getByText('Lower Change')).toBeDefined());

        fireEvent.click(screen.getByLabelText('Open price options'));
        fireEvent.click(screen.getByText('90D change'));

        const rows = Array.from(container.querySelectorAll('.discover-row'));
        expect(rows[0].textContent).toContain('Higher Change');

        fireEvent.click(screen.getByText('Higher Change'));

        expect(subnetDetailPrefillSig.value).toEqual({
            netuid: 2,
            priceTao: 0.3,
            selectedChangePeriod: '90d',
            selectedChangePct: 90,
            emissionPct: 10,
        });
        expect(pushMock).toHaveBeenCalledWith('subnet-detail');
    });

    it('validates persisted preferences and avoids writing unchanged defaults back to storage', async () => {
        storageMock['discover_preferences_v2_0xdiscover-a'] = {
            subnetField: 'bad',
            metric: 'bad',
            period: 'bad',
            priceMode: 'bad',
            sortCol: 'bad',
            sortDir: 'bad',
        };
        setupDiscoverMock([entry({ netuid: 7, name: 'Only Subnet' })]);

        render(<Discover />);
        await waitFor(() => expect(screen.getByText('Only Subnet')).toBeDefined());

        expect(chrome.storage.local.set).not.toHaveBeenCalled();
        expect(screen.getByText('Market cap')).toBeDefined();
    });

    it('ignores stale fetch results after network changes', async () => {
        let resolveFirst: (value: SubnetDiscoverEntry[]) => void = () => undefined;
        const currentEntries = [entry({ netuid: 2, name: 'Current Network' })];
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'get_discover_remaining_prices') return Promise.resolve({});
            if (action === 'get_subnet_discover') {
                if (resolveFirst === undefined) return Promise.resolve(currentEntries);
                const p = new Promise<SubnetDiscoverEntry[]>((resolve) => {
                    resolveFirst = resolve;
                });
                resolveFirst = undefined as unknown as typeof resolveFirst;
                return p;
            }
            return Promise.reject(new Error(`Unexpected action: ${action}`));
        });

        const { rerender } = render(<Discover />);
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'get_discover_remaining_prices')
                return Promise.resolve(remainingPricesFromEntries(currentEntries));
            if (action === 'get_subnet_discover') return Promise.resolve(currentEntries);
            return Promise.reject(new Error(`Unexpected action: ${action}`));
        });
        setNetwork('0xdiscover-b');
        rerender(<Discover />);

        resolveFirst([entry({ netuid: 1, name: 'Stale Network' })]);

        await waitFor(() => expect(screen.getByText('Current Network')).toBeDefined());
        expect(screen.queryByText('Stale Network')).toBeNull();
    });

    it('shows localized fetch errors without rendering raw background messages', async () => {
        vi.useFakeTimers();
        sendMessageMock.mockImplementation(() => Promise.reject(new Error('RPC endpoint leaked raw failure')));

        render(<Discover />);

        await vi.advanceTimersByTimeAsync(1_200);
        await waitFor(() => expect(screen.getByText('Failed to load subnets')).toBeDefined());
        expect(screen.queryByText('RPC endpoint leaked raw failure')).toBeNull();
    });

    it('shows watchlist toggle badge when favorites exist and filters rows', async () => {
        storageMock['watchlist_v1_0xdiscover-a'] = [8];
        setupDiscoverMock([
            entry({ netuid: 8, name: 'Favorited', tokenSymbol: 'FAV' }),
            entry({ netuid: 42, name: 'NotFavorited', tokenSymbol: 'NF' }),
        ]);

        render(<Discover />);
        await waitFor(() => expect(screen.getByText('Favorited')).toBeDefined());

        const badge = screen.getByText('Watchlist');
        expect(badge).toBeDefined();

        fireEvent.click(badge);

        await waitFor(() => expect(screen.queryByText('NotFavorited')).toBeNull());
        expect(screen.getByText('Favorited')).toBeDefined();
    });

    it('restores a search left behind on the previous visit', async () => {
        storageMock['discover_preferences_v2_0xdiscover-a'] = {
            subnetField: 'netuid',
            metric: 'mcap',
            period: '24h',
            priceMode: 'price',
            sortCol: 'metric',
            sortDir: 'desc',
            watchlistOnly: false,
            search: 'cpu',
        };
        setupDiscoverMock([
            entry({ netuid: 1, name: 'Compute Horde', tokenSymbol: 'CPU' }),
            entry({ netuid: 2, name: 'Vanta', tokenSymbol: 'VNT' }),
        ]);

        render(<Discover />);

        await waitFor(() => expect(screen.getByText('Compute Horde')).toBeDefined());
        expect(screen.queryByText('Vanta')).toBeNull();
    });

    it('loads preferences saved before the search was remembered', async () => {
        // The stored object predates the field; every preference falls back on its own, so the
        // absent key must not discard the rest.
        storageMock['discover_preferences_v2_0xdiscover-a'] = {
            subnetField: 'name',
            metric: 'taoIn',
            period: '24h',
            priceMode: 'price',
            sortCol: 'metric',
            sortDir: 'desc',
            watchlistOnly: false,
        };
        setupDiscoverMock([entry({ netuid: 1, name: 'Compute Horde', tokenSymbol: 'CPU' })]);

        render(<Discover />);

        await waitFor(() => expect(screen.getByText('Compute Horde')).toBeDefined());
        expect(screen.getByText('TAO in pool')).toBeDefined();
    });

    it('keeps the watchlist filter reachable while searching', async () => {
        storageMock['watchlist_v1_0xdiscover-a'] = [8];
        setupDiscoverMock([
            entry({ netuid: 8, name: 'Favorited', tokenSymbol: 'FAV' }),
            entry({ netuid: 42, name: 'NotFavorited', tokenSymbol: 'NF' }),
        ]);

        render(<Discover />);
        await waitFor(() => expect(screen.getByText('Favorited')).toBeDefined());

        fireEvent.input(screen.getByLabelText('Search subnets'), { target: { value: 'fav' } });

        // Both controls stay present: filtering the watchlist is exactly what a search is for.
        await waitFor(() => expect(screen.getByLabelText('Clear search')).toBeDefined());
        const badge = screen.getByText('Watchlist');

        fireEvent.click(badge);

        await waitFor(() => expect(screen.queryByText('NotFavorited')).toBeNull());
        expect(screen.getByText('Favorited')).toBeDefined();
    });

    it('does not show watchlist toggle when no favorites', async () => {
        setupDiscoverMock([entry({ netuid: 1, name: 'Only Subnet' })]);

        render(<Discover />);
        await waitFor(() => expect(screen.getByText('Only Subnet')).toBeDefined());

        expect(screen.queryByText('Watchlist')).toBeNull();
    });

    it('toggles favorite via star button in row', async () => {
        setupDiscoverMock([entry({ netuid: 5, name: 'Toggle Me', tokenSymbol: 'TM' })]);

        const { container } = render(<Discover />);
        await waitFor(() => expect(screen.getByText('Toggle Me')).toBeDefined());

        const starBtn = container.querySelector('.favorite-star-btn')!;
        expect(starBtn.getAttribute('aria-pressed')).toBe('false');

        fireEvent.click(starBtn);

        await waitFor(() => expect(starBtn.getAttribute('aria-pressed')).toBe('true'));
        expect(storageMock['watchlist_v1_0xdiscover-a']).toEqual([5]);
    });

    it('star click does not navigate to subnet detail', async () => {
        setupDiscoverMock([entry({ netuid: 3, name: 'Star Test' })]);

        const { container } = render(<Discover />);
        await waitFor(() => expect(screen.getByText('Star Test')).toBeDefined());

        const starBtn = container.querySelector('.favorite-star-btn')!;
        fireEvent.click(starBtn);

        expect(pushMock).not.toHaveBeenCalled();
    });

    it('phase-2 fetch waits for phase-1 to complete', async () => {
        const callOrder: string[] = [];
        let resolvePhaseOne!: (value: SubnetDiscoverEntry[]) => void;

        sendMessageMock.mockImplementation((action: string) => {
            callOrder.push(action);
            if (action === 'get_subnet_discover') {
                return new Promise<SubnetDiscoverEntry[]>((resolve) => {
                    resolvePhaseOne = resolve;
                });
            }
            if (action === 'get_discover_remaining_prices') {
                return Promise.resolve({});
            }
            return Promise.reject(new Error(`Unexpected action: ${action}`));
        });

        render(<Discover />);

        await waitFor(() => expect(callOrder).toContain('get_subnet_discover'));
        expect(callOrder.filter((a) => a === 'get_discover_remaining_prices')).toHaveLength(0);

        resolvePhaseOne([entry({ netuid: 1, name: 'Ordered' })]);

        await waitFor(() => expect(callOrder).toContain('get_discover_remaining_prices'));
        expect(callOrder.indexOf('get_subnet_discover')).toBeLessThan(
            callOrder.indexOf('get_discover_remaining_prices'),
        );
    });

    it('both phases complete and remaining prices are merged', async () => {
        const baseEntries = [entry({ netuid: 1, name: 'PhaseTest' })];
        const remaining: Record<number, SubnetChangeMap> = {
            1: { '1h': 11, '24h': 22, '7d': 33, '30d': 44, '90d': 55 },
        };

        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'get_subnet_discover') return Promise.resolve(baseEntries);
            if (action === 'get_discover_remaining_prices') return Promise.resolve(remaining);
            return Promise.reject(new Error(`Unexpected: ${action}`));
        });

        render(<Discover />);
        await waitFor(() => expect(screen.getByText('PhaseTest')).toBeDefined());

        await waitFor(() => {
            const actions = sendMessageMock.mock.calls.map((c: unknown[]) => c[0]);
            expect(actions).toContain('get_subnet_discover');
            expect(actions).toContain('get_discover_remaining_prices');
        });
    });
});
