// @vitest-environment jsdom
import { signal } from '@preact/signals';
import { cleanup, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AUTO_LOCK_MINUTES, DEFAULT_BLOCK_TIME_SECONDS, DEFAULT_NETWORK } from '../../../../shared/constants';
import { DEFAULT_STAKING_PREFERENCES } from '../../../../shared/staking-preferences';
import type { PopupState } from '../../../../shared/types';

const walletStateSig = signal<PopupState>({
    hasVault: true,
    isLocked: false,
    accounts: [],
    network: { ...DEFAULT_NETWORK, genesisHash: '0xsubnet-detail-test' },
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
    selectedChangePeriod: '1h' | '24h' | '7d' | '30d' | '90d';
    selectedChangePct: number | null;
    emissionPct: number | null;
} | null>(null);

const stakingNetuidPrefillSig = signal<number | null>(null);
const stakingEntryIntentPrefillSig = signal<'stake' | 'unstake' | 'swap' | null>(null);

const { sendMessageMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
}));

vi.mock('../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../lib/navigate', () => ({
    push: vi.fn(),
}));

vi.mock('../../../lib/store', () => ({
    walletState: walletStateSig,
    subnetDetailPrefill: subnetDetailPrefillSig,
    stakingNetuidPrefill: stakingNetuidPrefillSig,
    stakingEntryIntentPrefill: stakingEntryIntentPrefillSig,
}));

vi.mock('../../../../i18n/useTranslation', () => {
    const translations: Record<string, string> = {
        title: 'Subnet detail',
        errorNoSubnetSelected: 'No subnet selected',
        errorLoading: 'Unable to load subnet details.',
        tryAgain: 'Try again',
    };

    return {
        useTranslation: () => ({
            language: 'en',
            t: (key: string) => translations[key] ?? key,
        }),
    };
});

vi.mock('../../../components/Header', () => ({
    Header: ({ title }: { title: string }) => <div data-testid="header">{title}</div>,
}));

vi.mock('../../../components/SubnetIcon', () => ({
    SubnetIcon: () => <span data-testid="subnet-icon" />,
}));

let SubnetDetail: typeof import('../SubnetDetail').SubnetDetail;

beforeAll(() => {
    vi.stubGlobal('chrome', {
        storage: {
            local: {
                get: vi.fn(async () => ({})),
                set: vi.fn(async () => undefined),
            },
        },
        i18n: { getUILanguage: () => 'en' },
    });
});

beforeEach(async () => {
    sendMessageMock.mockReset();
    subnetDetailPrefillSig.value = null;
    stakingNetuidPrefillSig.value = null;
    stakingEntryIntentPrefillSig.value = null;
    // The deep-link fallback is read once on mount, so the URL must be set before render and
    // cleared between tests.
    window.history.replaceState({}, '', '/');
    ({ SubnetDetail } = await import('../SubnetDetail'));
});

afterEach(() => {
    cleanup();
    window.history.replaceState({}, '', '/');
});

describe('SubnetDetail UI', () => {
    it('shows the missing-selection state when neither a prefill nor a netuid link exists', async () => {
        render(<SubnetDetail />);

        await waitFor(() => expect(screen.getByText('No subnet selected')).toBeDefined());
        expect(sendMessageMock).not.toHaveBeenCalled();
    });

    it('does not render raw background error messages', async () => {
        subnetDetailPrefillSig.value = {
            netuid: 12,
            priceTao: null,
            selectedChangePeriod: '24h',
            selectedChangePct: null,
            emissionPct: null,
        };
        sendMessageMock.mockRejectedValue(new Error('Invalid subnet detail change period.'));

        render(<SubnetDetail />);

        await waitFor(() => expect(screen.getByText('Unable to load subnet details.')).toBeDefined());
        expect(screen.queryByText('Invalid subnet detail change period.')).toBeNull();
    });

    it('formats tiny selected prices compactly', async () => {
        subnetDetailPrefillSig.value = {
            netuid: 12,
            priceTao: 0.000000646,
            selectedChangePeriod: '24h',
            selectedChangePct: null,
            emissionPct: 5.5,
        };
        sendMessageMock.mockResolvedValue({
            netuid: 12,
            name: 'Tiny Price',
            tokenSymbol: 'TP',
            logoUrl: null,
            description: null,
            priceTao: 0.000000646,
            selectedChangePeriod: '24h',
            selectedChangePct: null,
            taoInPool: 1,
            marketCapTao: 2,
            subnetVolume: 3,
            emissionPct: 5.5,
            tempo: 100,
            numUids: 10,
            maxUids: 20,
            maxValidators: 5,
            validatorCount: 2,
            ownerColdkey: '5ColdkeyAddress',
            ownerHotkey: '5HotkeyAddress',
            ownerName: null,
            ownerUrl: null,
            ownerGithub: null,
            ownerImage: null,
            ownerDiscord: null,
            ownerDescription: null,
            links: { github: null, discord: null, website: null },
        });

        render(<SubnetDetail />);

        await waitFor(() => expect(screen.getByText('0.0₆646 τ')).toBeDefined());
    });

    it('shows a flat market as a number rather than nothing', async () => {
        subnetDetailPrefillSig.value = {
            netuid: 12,
            priceTao: 1,
            selectedChangePeriod: '24h',
            selectedChangePct: 0,
            emissionPct: 5.5,
        };
        sendMessageMock.mockResolvedValue(subnetDetail({ selectedChangePct: 0 }));

        render(<SubnetDetail />);

        // A zero change is data: rendering nothing would make a flat market look identical to one
        // the wallet could not price. Label and figure are separate nodes, so match the badge.
        await waitFor(() => {
            expect(document.querySelector('.change-badge')?.textContent).toBe('period.24h: 0.00%');
        });
    });

    it('opens the subnet named by a deep link when no prefill is in memory', async () => {
        window.history.replaceState({}, '', '/?screen=subnet-detail&netuid=12');
        sendMessageMock.mockResolvedValue(subnetDetail({ netuid: 12, name: 'Linked' }));

        render(<SubnetDetail />);

        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith('get_subnet_detail', {
                netuid: 12,
                priceTao: null,
                selectedChangePeriod: '24h',
                selectedChangePct: null,
                emissionPct: null,
            }),
        );
    });

    it('prefers the subnet the user opened over one named in the URL', async () => {
        window.history.replaceState({}, '', '/?screen=subnet-detail&netuid=99');
        subnetDetailPrefillSig.value = {
            netuid: 12,
            priceTao: 0.5,
            selectedChangePeriod: '7d',
            selectedChangePct: 1.5,
            emissionPct: 2,
        };
        sendMessageMock.mockResolvedValue(subnetDetail({ netuid: 12 }));

        render(<SubnetDetail />);

        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith(
                'get_subnet_detail',
                expect.objectContaining({ netuid: 12, selectedChangePeriod: '7d' }),
            ),
        );
    });

    it('keeps the missing-selection state for an unusable netuid in the URL', async () => {
        window.history.replaceState({}, '', '/?screen=subnet-detail&netuid=not-a-number');

        render(<SubnetDetail />);

        await waitFor(() => expect(screen.getByText('No subnet selected')).toBeDefined());
        expect(sendMessageMock).not.toHaveBeenCalled();
    });

    it('abbreviates market figures the same way the list does', async () => {
        subnetDetailPrefillSig.value = {
            netuid: 12,
            priceTao: 1,
            selectedChangePeriod: '24h',
            selectedChangePct: 1.5,
            emissionPct: 5.5,
        };
        sendMessageMock.mockResolvedValue(subnetDetail({ marketCapTao: 151_343_750_000 }));

        render(<SubnetDetail />);

        // Discover renders this value as τ151.34B; this screen used to render 151,340M τ.
        await waitFor(() => expect(screen.getByText('151.34B τ')).toBeDefined());
    });

    it.each([
        ['counts its validators and miners', {}, '2 / 5', '8'],
        [
            'shows as unknown what could not be counted',
            { numUids: null, maxUids: null, maxValidators: null, validatorCount: null },
            '—',
            '—',
        ],
    ])('%s', async (_, counts, validators, miners) => {
        window.history.replaceState({}, '', '/?screen=subnet-detail&netuid=12');
        sendMessageMock.mockResolvedValue(subnetDetail(counts));
        render(<SubnetDetail />);
        const cell = (label: string) => screen.getByText(label).nextElementSibling!.textContent;
        await waitFor(() => expect(cell('field.validators')).toBe(validators));
        expect(cell('field.miners')).toBe(miners);
    });
});

describe("an owner's Discord", () => {
    const open = async (ownerDiscord: string) => {
        window.history.replaceState({}, '', '/?screen=subnet-detail&netuid=12');
        sendMessageMock.mockResolvedValue(subnetDetail({ ownerDiscord }));
        render(<SubnetDetail />);
        return (await screen.findByText(/^(Discord|some_one|http.*)$/)).closest('.subnet-detail-links__badge')!;
    };

    it('opens a link to Discord', async () => {
        const badge = await open('https://discord.gg/abc');
        expect([badge.tagName, badge.getAttribute('href')]).toEqual(['A', 'https://discord.gg/abc']);
    });

    it.each(['some_one', 'https://discord.evil.tld/abc'])('shows as text what is not one: %s', async (value) => {
        const badge = await open(value);
        expect([badge.tagName, badge.textContent?.trim()]).toEqual(['SPAN', value]);
    });
});

/** Minimal `get_subnet_detail` reply, overridden per test with the fields under assertion. */
function subnetDetail(overrides: Record<string, unknown>) {
    return {
        netuid: 12,
        name: 'Market',
        tokenSymbol: 'MKT',
        logoUrl: null,
        description: null,
        priceTao: 1,
        selectedChangePeriod: '24h',
        selectedChangePct: null,
        taoInPool: 1,
        marketCapTao: 2,
        subnetVolume: 3,
        emissionPct: 5.5,
        tempo: 100,
        numUids: 10,
        maxUids: 20,
        maxValidators: 5,
        validatorCount: 2,
        ownerColdkey: '5ColdkeyAddress',
        ownerHotkey: '5HotkeyAddress',
        ownerName: null,
        ownerUrl: null,
        ownerGithub: null,
        ownerImage: null,
        ownerDiscord: null,
        ownerDescription: null,
        links: { github: null, discord: null, website: null },
        ...overrides,
    };
}
