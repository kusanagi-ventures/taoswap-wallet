/**
 * Unit tests for RemoveAccountSheet.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { signal } from '@preact/signals';
import { cleanup, render, screen } from '@testing-library/preact';
import { initLanguage } from '../../../i18n';
import { DEFAULT_STAKING_PREFERENCES } from '../../../shared/staking-preferences';
import { DEFAULT_NETWORK, DEFAULT_AUTO_LOCK_MINUTES } from '../../../shared/constants';
import { KIND, type PopupState, type VaultAccountPublicInfo } from '../../../shared/types';

const ADDR_A = '5GTZtWVdKjQjBhVfHCksMi3gHnbJNEvsNmR3JnDpkuX9NjnX';
const ADDR_B = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

const accountA: VaultAccountPublicInfo = {
    id: 'acct_a',
    label: 'A',
    address: ADDR_A,
    createdAt: '2024-01-01T00:00:00.000Z',
    signer: { kind: KIND.software },
};

const accountB: VaultAccountPublicInfo = {
    id: 'acct_b',
    label: 'B',
    address: ADDR_B,
    createdAt: '2024-01-01T00:00:00.000Z',
    signer: { kind: KIND.software },
};

const walletStateSig = signal<PopupState>({
    hasVault: true,
    isLocked: false,
    accounts: [accountA, accountB],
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
    proxyRelationships: [],
    pendingAnnouncements: [],
    pureProxyMetas: [],
    taoPriceInFiat: null,
    fiatCurrency: 'usd',
    stakingPreferences: DEFAULT_STAKING_PREFERENCES,
    minStakeRao: null,
});

vi.mock('../../lib/store', () => ({
    walletState: walletStateSig,
}));

vi.mock('../AlertSheet', () => ({
    AlertSheet: ({ open, description, title }: { open: boolean; description: string; title: string }) =>
        open ? (
            <div data-testid="alert-sheet" data-title={title} data-description={description}>
                {description}
            </div>
        ) : null,
}));

let RemoveAccountSheet: typeof import('../RemoveAccountSheet').RemoveAccountSheet;

beforeAll(async () => {
    await initLanguage();
});

beforeEach(async () => {
    walletStateSig.value = {
        ...walletStateSig.value,
        accounts: [accountA, accountB],
    };
    ({ RemoveAccountSheet } = await import('../RemoveAccountSheet'));
});

afterEach(() => {
    cleanup();
});

describe('RemoveAccountSheet', () => {
    it('shows removeConfirm when more than one account remains', () => {
        render(<RemoveAccountSheet open onClose={() => undefined} deleting={false} onConfirm={() => undefined} />);
        expect(screen.getByTestId('alert-sheet').getAttribute('data-description')).toBe('Remove this account?');
    });

    it('shows removeLastAccountWarning when only one account remains', () => {
        walletStateSig.value = {
            ...walletStateSig.value,
            accounts: [accountA],
        };
        render(<RemoveAccountSheet open onClose={() => undefined} deleting={false} onConfirm={() => undefined} />);
        expect(screen.getByTestId('alert-sheet').getAttribute('data-description')).toBe(
            'Remove the last account? You will need to add a new one.',
        );
    });
});
