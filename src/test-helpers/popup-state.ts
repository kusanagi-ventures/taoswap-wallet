/**
 * Shared PopupState factory for UI tests.
 *
 * Single source of truth for the two-account popup fixture used by popup screen
 * tests so each spec does not re-declare its own `makeState`. Fields after
 * `...overrides` are pinned deterministically (they cannot be overridden), while
 * the ones before it accept per-test overrides.
 */
import { KIND, type PopupState } from '../shared/types';
import { DEFAULT_AUTO_LOCK_MINUTES, DEFAULT_BLOCK_TIME_SECONDS, DEFAULT_NETWORK } from '../shared/constants';
import { DEFAULT_STAKING_PREFERENCES } from '../shared/staking-preferences';

export function makePopupState(overrides: Partial<PopupState> = {}): PopupState {
    return {
        hasVault: true,
        isLocked: false,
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
                label: 'Spare',
                address: 'ADDR_B',
                createdAt: '2024-01-01T00:00:00.000Z',
                signer: { kind: KIND.software },
            },
        ],
        network: { ...DEFAULT_NETWORK },
        autoLockMinutes: DEFAULT_AUTO_LOCK_MINUTES,
        permissions: [],
        pendingRequests: [],
        developerMode: false,
        devModeAutoDisableHours: 4,
        devModeEnabledAt: null,
        devModeExpiredNotice: false,
        ...overrides,
        blockTimeSeconds: DEFAULT_BLOCK_TIME_SECONDS,
        verboseLogging: overrides.verboseLogging ?? false,
        showTxCountdown: overrides.showTxCountdown ?? false,
        passkeyEnabled: overrides.passkeyEnabled ?? false,
        pendingPureProxySetup: null,
        enabledDevAccounts: overrides.enabledDevAccounts ?? [],
        proxyRelationships: overrides.proxyRelationships ?? [],
        pendingAnnouncements: overrides.pendingAnnouncements ?? [],
        pureProxyMetas: overrides.pureProxyMetas ?? [],
        taoPriceInFiat: overrides.taoPriceInFiat ?? null,
        fiatCurrency: overrides.fiatCurrency ?? 'usd',
        stakingPreferences: overrides.stakingPreferences ?? DEFAULT_STAKING_PREFERENCES,
        minStakeRao: overrides.minStakeRao ?? null,
    };
}
