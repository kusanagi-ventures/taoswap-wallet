/**
 * AnnouncementSection refresh contract: prefetch skip, countdown refresh, retry, ready status.
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, act } from '@testing-library/preact';
import type { PendingAnnouncement, PopupState, VaultAccountPublicInfo } from '../../../shared/types';
import {
    ANNOUNCEMENT_COUNTDOWN_MAX_RETRIES,
    DEFAULT_AUTO_LOCK_MINUTES,
    DEFAULT_BLOCK_TIME_SECONDS,
    DEFAULT_NETWORK,
} from '../../../shared/constants';
import { DEFAULT_STAKING_PREFERENCES } from '../../../shared/staking-preferences';
import { walletState } from '../../lib/store';
import type { PendingAnnouncementsProps } from '../PendingAnnouncements';

const { sendMessageMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
}));

const pendingPropsHistory: PendingAnnouncementsProps[] = [];

vi.mock('../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../lib/useTxOperationStatus', () => ({
    useTxOperationStatus: () => ({ status: null, countdownSec: 0 }),
}));

vi.mock('../../lib/useQrSigningFlow', () => ({
    useQrSigningFlow: () => ({
        showQrFlow: false,
        uosPayloadHex: null,
        dismissQrFlow: vi.fn(),
        regeneratePayload: vi.fn(),
    }),
}));

vi.mock('../TxProgressInline', () => ({
    TxProgressInline: () => null,
}));

vi.mock('../QrSigningFlow', () => ({
    QrSigningFlow: () => null,
}));

vi.mock('../AuthConfirm', () => ({
    AuthConfirm: () => null,
}));

vi.mock('../BottomSheet', () => ({
    BottomSheet: () => null,
}));

vi.mock('../DeviceErrorSheet', () => ({
    DeviceErrorSheet: () => null,
}));

vi.mock('../OperationDetailsSheet', () => ({
    OperationDetailsSheet: () => null,
}));

vi.mock('../PendingAnnouncements', () => ({
    PendingAnnouncements: (props: PendingAnnouncementsProps) => {
        pendingPropsHistory.push(props);
        return (
            <div
                data-testid="pending-announcements"
                data-loading={String(props.loading)}
                data-current-block={props.currentBlock ?? ''}
            >
                {props.onCountdownReached && (
                    <button type="button" data-testid="trigger-countdown" onClick={() => props.onCountdownReached?.()}>
                        trigger countdown
                    </button>
                )}
                {props.onCallDataSaved && (
                    <button
                        type="button"
                        data-testid="trigger-call-data-saved"
                        onClick={() => props.onCallDataSaved?.()}
                    >
                        trigger call data saved
                    </button>
                )}
            </div>
        );
    },
}));

const ACCOUNT = '5C62Ck4UrFPiBtoCmeSrgF7x9yv9mn38446dhCpsi2mLHiFT';
const ACCOUNT_PREFIX_13116 = 'bt3DJ7mtyvsBgGZ48RspRmx2ggXFfEt2GcvwAhW7kxrbAWvdg';
const DELEGATE = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const ANN_ID = 'ann-1';

function makeAnnouncement(overrides: Partial<PendingAnnouncement> = {}): PendingAnnouncement {
    return {
        id: ANN_ID,
        realAddress: ACCOUNT,
        delegateAddress: DELEGATE,
        proxyType: 'Any',
        delay: 10,
        announcedAtBlock: 1000,
        callHash: '0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890',
        callDataHex: '0x040300abcdef',
        status: 'pending',
        description: 'proxy.announce',
        createdAt: '2025-01-01T00:00:00.000Z',
        decodedArgs: [],
        ...overrides,
    };
}

function makeState(
    pendingAnnouncements: PendingAnnouncement[] = [],
    accounts: VaultAccountPublicInfo[] = [],
): PopupState {
    return {
        hasVault: true,
        isLocked: false,
        accounts,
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
        pendingAnnouncements,
        pureProxyMetas: [],
        taoPriceInFiat: null,
        fiatCurrency: 'usd',
        stakingPreferences: DEFAULT_STAKING_PREFERENCES,
        minStakeRao: null,
    };
}

function latestPendingProps(): PendingAnnouncementsProps {
    return pendingPropsHistory[pendingPropsHistory.length - 1];
}

function refreshCalls(): unknown[][] {
    return sendMessageMock.mock.calls.filter(([action]) => action === 'refresh_announcements');
}

let AnnouncementSection: typeof import('../AnnouncementSection').AnnouncementSection;

beforeEach(async () => {
    pendingPropsHistory.length = 0;
    sendMessageMock.mockReset();
    sendMessageMock.mockImplementation(async (action: string) => {
        if (action === 'refresh_announcements') {
            return {
                announcements: walletState.value.pendingAnnouncements,
                currentBlock: 1011,
                removedIds: [],
            };
        }
        if (action === 'get_state') {
            return walletState.value;
        }
        return undefined;
    });
    ({ AnnouncementSection } = await import('../AnnouncementSection'));
});

afterEach(() => {
    cleanup();
    vi.useRealTimers();
});

describe('AnnouncementSection refresh contract', () => {
    const noopResult = vi.fn();

    it('A — prefetch skip: no refresh_announcements when parent already prefetched', async () => {
        walletState.value = makeState([makeAnnouncement()]);
        render(
            <AnnouncementSection
                accountAddress={ACCOUNT}
                cancelMode="direct"
                announcementIds={[ANN_ID]}
                initialCurrentBlock={1010}
                onResult={noopResult}
            />,
        );

        await waitFor(() => {
            expect(screen.getByTestId('pending-announcements')).toBeDefined();
        });

        expect(refreshCalls()).toHaveLength(0);
        expect(latestPendingProps().loading).toBe(false);
    });

    it('A2 — parent block sync: currentBlock follows initialCurrentBlock without RPC', async () => {
        walletState.value = makeState([makeAnnouncement()]);
        const { rerender } = render(
            <AnnouncementSection
                accountAddress={ACCOUNT}
                cancelMode="direct"
                announcementIds={[ANN_ID]}
                initialCurrentBlock={1010}
                onResult={noopResult}
            />,
        );

        await waitFor(() => {
            expect(latestPendingProps().currentBlock).toBe(1010);
        });

        rerender(
            <AnnouncementSection
                accountAddress={ACCOUNT}
                cancelMode="direct"
                announcementIds={[ANN_ID]}
                initialCurrentBlock={1011}
                onResult={noopResult}
            />,
        );

        await waitFor(() => {
            expect(latestPendingProps().currentBlock).toBe(1011);
        });
        expect(refreshCalls()).toHaveLength(0);
    });

    it('B — hot refresh: countdown bump triggers refresh_announcements and get_state', async () => {
        walletState.value = makeState([makeAnnouncement()]);
        render(
            <AnnouncementSection
                accountAddress={ACCOUNT}
                cancelMode="direct"
                announcementIds={[ANN_ID]}
                initialCurrentBlock={1010}
                onResult={noopResult}
            />,
        );

        await waitFor(() => screen.getByTestId('trigger-countdown'));
        sendMessageMock.mockClear();

        fireEvent.click(screen.getByTestId('trigger-countdown'));

        await waitFor(() => {
            expect(refreshCalls()).toHaveLength(1);
        });
        expect(sendMessageMock.mock.calls.some(([action]) => action === 'get_state')).toBe(true);
        expect(sendMessageMock.mock.calls.filter(([action]) => action === 'get_state')).toHaveLength(1);
    });

    it('C — retry timers: schedules exactly ANNOUNCEMENT_COUNTDOWN_MAX_RETRIES refreshes while still pending', async () => {
        vi.useFakeTimers();
        walletState.value = makeState([makeAnnouncement({ status: 'pending' })]);

        render(
            <AnnouncementSection
                accountAddress={ACCOUNT}
                cancelMode="direct"
                announcementIds={[ANN_ID]}
                initialCurrentBlock={1011}
                onResult={noopResult}
            />,
        );

        await vi.waitFor(() => {
            expect(pendingPropsHistory.length).toBeGreaterThan(0);
        });

        sendMessageMock.mockClear();

        await act(async () => {
            vi.advanceTimersByTime(DEFAULT_BLOCK_TIME_SECONDS * 1000);
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(refreshCalls()).toHaveLength(1);

        await act(async () => {
            vi.advanceTimersByTime(DEFAULT_BLOCK_TIME_SECONDS * 1000);
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(refreshCalls()).toHaveLength(ANNOUNCEMENT_COUNTDOWN_MAX_RETRIES);
    });

    it('C2 — drift ahead: countdown fires while server block is 1 behind threshold, retry still schedules', async () => {
        vi.useFakeTimers();
        walletState.value = makeState([makeAnnouncement({ status: 'pending' })]);

        sendMessageMock.mockImplementation(async (action: string) => {
            if (action === 'refresh_announcements') {
                return {
                    announcements: walletState.value.pendingAnnouncements,
                    currentBlock: 1010,
                    removedIds: [],
                };
            }
            if (action === 'get_state') {
                return walletState.value;
            }
            return undefined;
        });

        render(
            <AnnouncementSection
                accountAddress={ACCOUNT}
                cancelMode="direct"
                announcementIds={[ANN_ID]}
                initialCurrentBlock={1010}
                onResult={noopResult}
            />,
        );

        await vi.waitFor(() => {
            expect(pendingPropsHistory.length).toBeGreaterThan(0);
        });

        sendMessageMock.mockClear();
        fireEvent.click(screen.getByTestId('trigger-countdown'));

        await act(async () => {
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(refreshCalls()).toHaveLength(1);

        sendMessageMock.mockClear();

        await act(async () => {
            vi.advanceTimersByTime(DEFAULT_BLOCK_TIME_SECONDS * 1000);
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(refreshCalls()).toHaveLength(1);
    });

    it('C3 — onCallDataSaved does not schedule retry timers when countdown has not fired', async () => {
        vi.useFakeTimers();
        walletState.value = makeState([makeAnnouncement({ status: 'pending' })]);

        sendMessageMock.mockImplementation(async (action: string) => {
            if (action === 'refresh_announcements') {
                return {
                    announcements: walletState.value.pendingAnnouncements,
                    currentBlock: 1005,
                    removedIds: [],
                };
            }
            if (action === 'get_state') {
                return walletState.value;
            }
            return undefined;
        });

        render(
            <AnnouncementSection
                accountAddress={ACCOUNT}
                cancelMode="direct"
                announcementIds={[ANN_ID]}
                initialCurrentBlock={1005}
                onResult={noopResult}
            />,
        );

        await vi.waitFor(() => {
            expect(screen.getByTestId('trigger-call-data-saved')).toBeDefined();
        });

        sendMessageMock.mockClear();
        fireEvent.click(screen.getByTestId('trigger-call-data-saved'));

        await waitFor(() => {
            expect(refreshCalls()).toHaveLength(1);
        });

        await act(async () => {
            vi.advanceTimersByTime(DEFAULT_BLOCK_TIME_SECONDS * 1000);
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(refreshCalls()).toHaveLength(1);
    });

    it('D — ready status propagates to PendingAnnouncements after refresh', async () => {
        const readyAnn = makeAnnouncement({ status: 'ready' });
        walletState.value = makeState([readyAnn]);

        sendMessageMock.mockImplementation(async (action: string) => {
            if (action === 'refresh_announcements') {
                return { announcements: [readyAnn], currentBlock: 1011, removedIds: [] };
            }
            if (action === 'get_state') {
                return makeState([readyAnn]);
            }
            return undefined;
        });

        render(<AnnouncementSection accountAddress={ACCOUNT} cancelMode="direct" onResult={noopResult} />);

        await waitFor(() => {
            expect(latestPendingProps().announcements[0]?.status).toBe('ready');
        });
        expect(latestPendingProps().announcements[0]?.callDataHex).toBeTruthy();
    });

    it('D2 — account detail includes announcements from another SS58 prefix', async () => {
        const announcement = makeAnnouncement({ realAddress: ACCOUNT_PREFIX_13116, status: 'ready' });
        const account = {
            id: 'account-1',
            label: 'Alice proxy',
            address: ACCOUNT,
            createdAt: '2025-01-01T00:00:00.000Z',
            signer: { kind: 'pure_proxy' },
        } as VaultAccountPublicInfo;
        walletState.value = makeState([announcement], [account]);

        render(<AnnouncementSection accountAddress={ACCOUNT} cancelMode="direct" onResult={noopResult} />);

        await waitFor(() => {
            expect(latestPendingProps().announcements).toEqual([announcement]);
        });
        expect(latestPendingProps().labelMap?.get(ACCOUNT_PREFIX_13116)).toBe('Alice proxy');
        expect(latestPendingProps().getRealAddressLabel?.(announcement)).toBe('Pure Proxy');
    });

    it('E — account detail: refresh_announcements on mount without announcementIds', async () => {
        walletState.value = makeState([]);
        render(<AnnouncementSection accountAddress={ACCOUNT} cancelMode="direct" onResult={noopResult} />);

        await waitFor(() => {
            expect(refreshCalls()).toHaveLength(1);
        });
    });

    it('F — fallback: refresh_announcements when announcementIds set but parent block is null', async () => {
        walletState.value = makeState([makeAnnouncement()]);
        render(
            <AnnouncementSection
                accountAddress={ACCOUNT}
                cancelMode="direct"
                announcementIds={[ANN_ID]}
                initialCurrentBlock={null}
                onResult={noopResult}
            />,
        );

        await waitFor(() => {
            expect(refreshCalls()).toHaveLength(1);
        });
    });
});
