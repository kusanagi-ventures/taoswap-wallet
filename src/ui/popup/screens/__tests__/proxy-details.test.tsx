/**
 * Unit tests for proxy-detailsx (src/ui/popup/screens/__tests__/proxy-details.test.tsx).
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_STAKING_PREFERENCES } from '../../../../shared/staking-preferences';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { ProxyDetails } from '../ProxyDetails';
import {
    walletState,
    selectedProxyDetailId,
    createProxyPrefilledReal,
    createProxyPrefilledDelegate,
    revokeProxyViaMultisig,
} from '../../../lib/store';
import {
    KIND,
    type PopupState,
    type ProxyRelationship,
    type TxOperationStatus,
    type VaultAccountPublicInfo,
} from '../../../../shared/types';
import { DEFAULT_NETWORK, DEFAULT_AUTO_LOCK_MINUTES } from '../../../../shared/constants';
import { CONTRADICTORY_NODE_ERROR } from '../../../../shared/tx-messages';
import { initLanguage } from '../../../../i18n';
import { useTxOperationStatus } from '../../../lib/useTxOperationStatus';

const { sendMessageMock, pushMock, popMock, switchTabMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
    pushMock: vi.fn(),
    popMock: vi.fn(),
    switchTabMock: vi.fn(),
}));

vi.mock('../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../lib/navigate', () => ({
    push: (...args: unknown[]) => pushMock(...args),
    pop: (...args: unknown[]) => popMock(...args),
    switchTab: (...args: unknown[]) => switchTabMock(...args),
    canGoBack: () => false,
}));

vi.mock('../../../components/BottomSheet', () => ({
    BottomSheet: ({ open, children, title }: { open: boolean; children: any; title: string }) =>
        open ? (
            <div data-testid="bottom-sheet" data-title={title}>
                {children}
            </div>
        ) : null,
}));

vi.mock('../../../components/AlertSheet', () => ({
    AlertSheet: ({
        open,
        actions,
        title,
    }: {
        open: boolean;
        actions: Array<{ label: string; onClick: () => void }>;
        title: string;
    }) =>
        open ? (
            <div data-testid="alert-sheet" data-title={title}>
                {actions.map((a: any, i: number) => (
                    <button key={i} data-testid={`alert-action-${i}`} onClick={a.onClick}>
                        {a.label}
                    </button>
                ))}
            </div>
        ) : null,
}));

vi.mock('../../../components/TxProgressInline', () => ({
    TxProgressInline: () => <div data-testid="tx-progress" />,
}));

vi.mock('../../../lib/useTxOperationStatus', () => ({
    useTxOperationStatus: vi.fn(),
}));

vi.mock('../../../components/Header', () => ({
    Header: ({ title, onBack, right }: { title: string; onBack?: () => void; right?: any }) => (
        <div data-testid="header">
            {onBack && (
                <button data-testid="back" onClick={onBack}>
                    Back
                </button>
            )}
            <span>{title}</span>
            {right}
        </div>
    ),
}));

vi.mock('../../../components/PasswordInput', () => ({
    PasswordInput: ({ value, onInput, label }: { value: string; onInput: (v: string) => void; label: string }) => (
        <input
            data-testid="password-input"
            value={value}
            onInput={(e: any) => onInput(e.target.value)}
            placeholder={label}
        />
    ),
}));

vi.mock('../../../components/AuthConfirm', () => ({
    AuthConfirm: ({
        password,
        onPasswordChange,
        label,
    }: {
        password: string;
        onPasswordChange: (v: string) => void;
        onAuth: (r: any) => void;
        label: string;
    }) => (
        <input
            data-testid="password-input"
            value={password}
            onInput={(e: any) => onPasswordChange(e.target.value)}
            placeholder={label}
        />
    ),
}));

vi.mock('../../../components/ContextMenu', () => ({
    ContextMenu: ({
        items,
        isOpen,
        onToggle,
    }: {
        items: Array<{ label: string; onClick: () => void; hidden?: boolean; danger?: boolean; disabled?: boolean }>;
        isOpen: boolean;
        onToggle: () => void;
    }) => (
        <div data-testid="context-menu">
            <button data-testid="context-menu-toggle" type="button" onClick={onToggle}>
                ⋯
            </button>
            {isOpen &&
                items
                    .filter((i: any) => !i.hidden)
                    .map((item: any, idx: number) => (
                        <button
                            key={idx}
                            data-testid={`context-item-${idx}`}
                            type="button"
                            disabled={item.disabled}
                            onClick={item.onClick}
                        >
                            {item.label}
                        </button>
                    ))}
        </div>
    ),
}));

vi.mock('../../../../shared/vault-settings', () => ({
    isVaultV7Enabled: vi.fn(async () => false),
    setVaultV7Enabled: vi.fn(async () => undefined),
}));

const ADDR_DELEGATE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const ADDR_REAL = '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd';
const ADDR_REAL_2 = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';

// Exceeds the shared Tooltip's internal hover delay so the bubble becomes visible.
const TOOLTIP_SHOW_DELAY_MS = 500;

function makeRel(overrides: Partial<ProxyRelationship> = {}): ProxyRelationship {
    return {
        id: 'rel_1',
        kind: KIND.proxy,
        delegateAddress: ADDR_DELEGATE,
        realAddress: ADDR_REAL,
        proxyType: 'Staking',
        delay: 0,
        createdAt: '2024-01-01T00:00:00.000Z',
        realPaysFee: false,
        ...overrides,
    };
}

function makeAccount(addr: string, label: string): VaultAccountPublicInfo {
    return {
        id: `acct_${addr.slice(-8)}`,
        label,
        address: addr,
        createdAt: '2024-01-01T00:00:00.000Z',
        signer: { kind: KIND.software },
    };
}

function makeState(
    delegateRelationships: ProxyRelationship[] = [],
    accountsOverride?: VaultAccountPublicInfo[],
): PopupState {
    const defaultAccounts: VaultAccountPublicInfo[] = [
        makeAccount(ADDR_DELEGATE, 'Delegate'),
        makeAccount(ADDR_REAL, 'Real'),
        makeAccount(ADDR_REAL_2, 'Real2'),
    ];
    return {
        hasVault: true,
        isLocked: false,
        accounts: accountsOverride ?? defaultAccounts,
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
        proxyRelationships: delegateRelationships,
        pendingAnnouncements: [],
        pureProxyMetas: [],
        taoPriceInFiat: null,
        fiatCurrency: 'usd',
        stakingPreferences: DEFAULT_STAKING_PREFERENCES,
        minStakeRao: null,
    };
}

beforeAll(async () => {
    await initLanguage();
});

beforeEach(() => {
    sendMessageMock.mockReset();
    pushMock.mockReset();
    popMock.mockReset();
    vi.mocked(useTxOperationStatus).mockReset();
    vi.mocked(useTxOperationStatus).mockReturnValue({ status: null, countdownSec: 0, refreshError: '' });
    createProxyPrefilledReal.value = '';
    createProxyPrefilledDelegate.value = '';
    revokeProxyViaMultisig.value = null;
    sendMessageMock.mockImplementation(async (action: string) => {
        if (action === 'verify_proxy_relationships') return walletState.value;
        if (action === 'get_state') return walletState.value;
        return walletState.value;
    });
});

afterEach(cleanup);

describe('ProxyDetails — empty state', () => {
    it('shows "No proxy definitions found" when no relationships', () => {
        selectedProxyDetailId.value = ADDR_REAL;
        walletState.value = makeState();
        render(<ProxyDetails />);
        expect(screen.getByText('No proxy definitions found.')).toBeDefined();
    });

    it('shows "No proxy definitions found" when detailId has no matching realAddress', () => {
        selectedProxyDetailId.value = '5NotInWallet';
        walletState.value = makeState([makeRel()]);
        render(<ProxyDetails />);
        expect(screen.getByText('No proxy definitions found.')).toBeDefined();
    });
});

describe('ProxyDetails — pending announcement action route', () => {
    it('renders the shared direct cancellation decision for the stored delegate and real owner', async () => {
        selectedProxyDetailId.value = ADDR_REAL;
        const state = makeState([makeRel({ verified: true })]);
        state.pendingAnnouncements = [
            {
                id: 'ann_1',
                realAddress: ADDR_REAL,
                delegateAddress: ADDR_DELEGATE,
                callHash: '0x1234',
                callDataHex: '0x0400',
                description: 'proxy.proxy',
                announcedAtBlock: 100,
                delay: 10,
                proxyType: 'Any',
                status: 'pending',
                createdAt: '2024-01-01T00:00:00.000Z',
            },
        ];
        walletState.value = state;
        sendMessageMock.mockImplementation(async (action: string) => {
            if (action === 'refresh_announcements') {
                return { announcements: state.pendingAnnouncements, currentBlock: 101, removedIds: [] };
            }
            if (action === 'get_state') return state;
            if (action === 'get_account_balances') return { [ADDR_REAL]: '1000000000' };
            if (action === 'estimate_execute_announcement_fee') return { estimatedFeeRao: '1000' };
            if (action === 'reject_announcement') return { operationId: 'op-reject' };
            return state;
        });

        render(<ProxyDetails />);

        fireEvent.click(await screen.findByText('Cancel'));
        expect(await screen.findByText('Withdraw as delegate')).toBeDefined();
        fireEvent.click(screen.getByText('Reject as account owner'));
        fireEvent.input(screen.getByTestId('password-input'), { target: { value: 'secret' } });
        fireEvent.click(await screen.findByText('Reject announcement'));

        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith('reject_announcement', {
                accountAddress: ADDR_REAL,
                announcementId: 'ann_1',
                password: 'secret',
            }),
        );
    });
});

describe('ProxyDetails — rendering definitions', () => {
    it('renders real account card and delegate relationship cards', () => {
        const rel = makeRel();
        selectedProxyDetailId.value = ADDR_REAL;
        walletState.value = makeState([rel]);
        render(<ProxyDetails />);

        expect(screen.getByText('REAL ACCOUNT')).toBeDefined();
        expect(screen.getByText('Real')).toBeDefined();
        expect(screen.getByText('Proxy Relationships')).toBeDefined();
        expect(screen.getByText('1')).toBeDefined();
        expect(screen.getByText('Delegate')).toBeDefined();
        expect(screen.getByText(/Staking · 0 blk/)).toBeDefined();
    });

    it('renders multiple definitions', () => {
        const rel1 = makeRel({ id: 'r1', proxyType: 'Staking' });
        const rel2 = makeRel({ id: 'r2', proxyType: 'Transfer', delegateAddress: ADDR_REAL_2 });
        selectedProxyDetailId.value = ADDR_REAL;
        walletState.value = makeState([rel1, rel2]);
        render(<ProxyDetails />);

        expect(screen.getByText('Proxy Relationships')).toBeDefined();
        expect(screen.getByText('2')).toBeDefined();
        expect(screen.getByText(/Staking · 0 blk/)).toBeDefined();
        expect(screen.getByText(/Transfer · 0 blk/)).toBeDefined();
    });

    it('shows verification status', () => {
        const rel = makeRel({ verified: true });
        selectedProxyDetailId.value = ADDR_REAL;
        walletState.value = makeState([rel]);
        render(<ProxyDetails />);
        expect(screen.getByText(/Verified/)).toBeDefined();
    });
});

describe('ProxyDetails — selection and buttons', () => {
    it('Forget and Revoke buttons disabled when nothing selected', () => {
        selectedProxyDetailId.value = ADDR_REAL;
        walletState.value = makeState([makeRel()]);
        render(<ProxyDetails />);

        const forgetBtn = screen.getByText('Forget (0)');
        const revokeBtn = screen.getByText('Revoke (0)');
        expect((forgetBtn as HTMLButtonElement).disabled).toBe(true);
        expect((revokeBtn as HTMLButtonElement).disabled).toBe(true);
    });

    it('selection toggles via card click', () => {
        selectedProxyDetailId.value = ADDR_REAL;
        walletState.value = makeState([makeRel()]);
        render(<ProxyDetails />);

        const delegateName = screen.getByText('Delegate');
        fireEvent.click(delegateName.closest('.controller-card')!);

        expect(screen.getByText('Forget (1)')).toBeDefined();
    });

    it('Revoke disabled with the unverified hint when a signable real has an unverified proxy', async () => {
        vi.useFakeTimers();
        try {
            const rel = makeRel({ verified: false });
            selectedProxyDetailId.value = ADDR_REAL;
            walletState.value = makeState([rel]);
            render(<ProxyDetails />);

            fireEvent.click(screen.getByText('Delegate').closest('.controller-card')!);

            const revokeBtn = screen.getByText('Revoke (1)') as HTMLButtonElement;
            expect(revokeBtn.disabled).toBe(true);
            fireEvent.mouseEnter(revokeBtn.parentElement!);
            await vi.advanceTimersByTimeAsync(TOOLTIP_SHOW_DELAY_MS);
            expect(screen.getByRole('tooltip').textContent).toBe(
                'Only verified proxy relationships can be revoked on-chain',
            );
        } finally {
            vi.clearAllTimers();
            vi.useRealTimers();
        }
    });

    it.each([true, false])('explains watch-only signing restrictions when verified is %s', async (verified) => {
        vi.useFakeTimers();
        try {
            const watchOnly: VaultAccountPublicInfo = {
                ...makeAccount(ADDR_REAL, 'Watch'),
                signer: { kind: KIND.watch_only },
            };
            selectedProxyDetailId.value = ADDR_REAL;
            walletState.value = makeState([makeRel({ verified })], [watchOnly, makeAccount(ADDR_DELEGATE, 'Delegate')]);
            render(<ProxyDetails />);
            fireEvent.click(screen.getByText('Delegate').closest('.controller-card')!);

            const revokeBtn = screen.getByText('Revoke (1)') as HTMLButtonElement;
            expect(revokeBtn.disabled).toBe(true);
            revokeBtn.click();
            fireEvent.mouseEnter(revokeBtn.parentElement!);
            await vi.advanceTimersByTimeAsync(TOOLTIP_SHOW_DELAY_MS);
            expect(screen.getByRole('tooltip').textContent).toBe('Watch-only accounts cannot sign transactions.');
            expect(sendMessageMock.mock.calls.some(([action]) => action === 'batch_revoke_proxies_onchain')).toBe(
                false,
            );
        } finally {
            vi.clearAllTimers();
            vi.useRealTimers();
        }
    });
});

describe('ProxyDetails — batch revoke result counts', () => {
    const OPERATION_ID = 'op-revoke';
    const TX_HASH = `0x${'12'.repeat(32)}`;
    const BLOCK_HASH = `0x${'34'.repeat(32)}`;
    const batchRevokeMock = vi.fn();
    let operationStatus: TxOperationStatus;

    beforeEach(() => {
        operationStatus = {
            operationId: OPERATION_ID,
            kind: 'transfer',
            signerKind: 'software',
            phase: 'submitting',
            createdAt: 0,
            updatedAt: 0,
            txHash: TX_HASH,
            blockHash: BLOCK_HASH,
        };
        batchRevokeMock.mockReset();
        batchRevokeMock.mockResolvedValue({ operationId: OPERATION_ID });
        vi.mocked(useTxOperationStatus).mockImplementation(({ operationId }) => ({
            status: operationId === OPERATION_ID ? operationStatus : null,
            countdownSec: 0,
            refreshError: '',
        }));
        sendMessageMock.mockImplementation(async (action: string, payload: unknown) => {
            if (action === 'get_proxy_types') return [];
            if (action === 'get_account_balances') return {};
            if (action === 'estimate_batch_revoke_proxy_fee') return { estimatedFeeRao: '1000' };
            if (action === 'batch_revoke_proxies_onchain') return batchRevokeMock(payload);
            return walletState.value;
        });
    });

    async function confirmRevoke(count: number) {
        const delegateAddresses = [ADDR_DELEGATE, ADDR_REAL_2, ADDR_SIG_1].slice(0, count);
        const relationships = delegateAddresses.map((delegateAddress, index) =>
            makeRel({ id: `rel_${index}`, delegateAddress, verified: true }),
        );
        selectedProxyDetailId.value = ADDR_REAL;
        walletState.value = makeState(relationships, [
            makeAccount(ADDR_REAL, 'Real'),
            ...delegateAddresses.map((address, index) => makeAccount(address, `Delegate ${index}`)),
        ]);
        render(<ProxyDetails />);
        for (let index = 0; index < count; index++) {
            fireEvent.click(screen.getByText(`Delegate ${index}`).closest('.controller-card')!);
        }

        const revokeBtn = screen.getByText(`Revoke (${count})`) as HTMLButtonElement;
        expect(revokeBtn.disabled).toBe(false);
        fireEvent.click(revokeBtn);
        fireEvent.input(screen.getByTestId('password-input'), { target: { value: 'test-password' } });
        fireEvent.click(within(screen.getByTestId('bottom-sheet')).getByRole('button', { name: 'Revoke' }));

        await waitFor(() => expect(batchRevokeMock).toHaveBeenCalledTimes(1));
        expect(batchRevokeMock).toHaveBeenCalledWith({
            definitionIds: relationships.map((relationship) => relationship.id),
            password: 'test-password',
        });
    }

    it.each([1, 3])('reports %i revoked relationships from one successful batch', async (count) => {
        operationStatus = { ...operationStatus, phase: 'done' };
        await confirmRevoke(count);

        await waitFor(() => expect(screen.getByText(`${count} Proxy(ies) Revoked`)).toBeDefined());
        const txLinks = screen.getAllByRole('link').filter((link) => link.getAttribute('href')?.includes(TX_HASH));
        expect(txLinks).toHaveLength(1);
    });

    it('keeps the submitted count after wallet state removes the selected relationships', async () => {
        await confirmRevoke(3);
        await waitFor(() =>
            expect(useTxOperationStatus).toHaveBeenCalledWith(expect.objectContaining({ operationId: OPERATION_ID })),
        );

        act(() => {
            operationStatus = { ...operationStatus, phase: 'done' };
            walletState.value = { ...walletState.value, proxyRelationships: [] };
        });

        await waitFor(() => expect(screen.getByText('3 Proxy(ies) Revoked')).toBeDefined());
    });

    it('reports zero of three revoked relationships when the batch operation fails', async () => {
        operationStatus = { ...operationStatus, phase: 'error', error: 'Batch failed' };
        await confirmRevoke(3);

        await waitFor(() => expect(screen.getByText('0/3 Revoked')).toBeDefined());
        expect(screen.getByText('Batch failed')).toBeDefined();
    });

    it('reports zero of three revoked relationships when starting the batch fails', async () => {
        batchRevokeMock.mockRejectedValue(new Error('Unable to start batch'));
        await confirmRevoke(3);

        await waitFor(() => expect(screen.getByText('0/3 Revoked')).toBeDefined());
        expect(screen.getByText('Unable to start batch')).toBeDefined();
    });

    async function revokeThreeWithLedger() {
        const ledgerReal: VaultAccountPublicInfo = {
            ...makeAccount(ADDR_REAL, 'Ledger'),
            signer: {
                kind: KIND.ledger,
                publicKeyHex: `0x${'56'.repeat(32)}`,
                derivationPath: "m/44'/354'/0'/0'/0'",
                ledgerAccountIndex: 0,
                ledgerAddressOffset: 0,
            },
        };
        const relationships = ['Any', 'Staking', 'Transfer'].map((proxyType, index) =>
            makeRel({ id: `rel_${index}`, proxyType, verified: true }),
        );
        selectedProxyDetailId.value = ADDR_REAL;
        walletState.value = makeState(relationships, [ledgerReal, makeAccount(ADDR_DELEGATE, 'Delegate')]);
        render(<ProxyDetails />);
        for (const card of document.querySelectorAll('.controller-card')) fireEvent.click(card);
        fireEvent.click(screen.getByText('Revoke (3)'));
        fireEvent.click(within(screen.getByTestId('bottom-sheet')).getByRole('button', { name: 'Revoke' }));
        await waitFor(() =>
            expect(batchRevokeMock).toHaveBeenCalledExactlyOnceWith({ definitionIds: relationships.map((r) => r.id) }),
        );
    }

    it.each([
        [
            'the operation',
            () => (operationStatus = { ...operationStatus, phase: 'error', error: 'Ledger disconnected' }),
        ],
        ['its start', () => batchRevokeMock.mockRejectedValue(new Error('Ledger disconnected'))],
    ])('keeps the relationship count when dismissing a Ledger error of %s', async (_, fail) => {
        fail();
        await revokeThreeWithLedger();
        fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }));
        expect(await screen.findByText('0/3 Revoked')).toBeDefined();
        expect(batchRevokeMock).toHaveBeenCalledOnce();
    });

    it('tells a refusal of the wallet as its own, never as one of the Ledger', async () => {
        const said = 'This node’s answers contradict each other. Choose another one in Settings.';
        batchRevokeMock.mockRejectedValue(Object.assign(new Error(said), { i18nKey: CONTRADICTORY_NODE_ERROR }));
        await revokeThreeWithLedger();
        expect(await screen.findByText('0/3 Revoked')).toBeDefined();
        expect(screen.getByText(said)).toBeDefined();
        expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
    });
});

describe('ProxyDetails — forget flow', () => {
    it('shows confirmation dialog on Forget click', () => {
        selectedProxyDetailId.value = ADDR_REAL;
        walletState.value = makeState([makeRel()]);
        render(<ProxyDetails />);

        const delegateName = screen.getByText('Delegate');
        fireEvent.click(delegateName.closest('.controller-card')!);

        const forgetBtn = screen.getByText('Forget (1)');
        fireEvent.click(forgetBtn);

        expect(screen.getByTestId('alert-sheet')).toBeDefined();
    });

    it('calls remove_proxy_relationship on confirm', async () => {
        const rel = makeRel();
        const stateAfter = makeState([]);
        sendMessageMock.mockImplementation(async (action: string, payload?: unknown) => {
            if (action === 'remove_proxy_relationship') return stateAfter;
            if (action === 'verify_proxy_relationships') return walletState.value;
            return walletState.value;
        });

        selectedProxyDetailId.value = ADDR_REAL;
        walletState.value = makeState([rel]);
        render(<ProxyDetails />);

        fireEvent.click(screen.getByText('Delegate').closest('.controller-card')!);
        fireEvent.click(screen.getByText('Forget (1)'));

        const confirmBtn = screen.getByTestId('alert-action-0');
        await fireEvent.click(confirmBtn);

        expect(sendMessageMock).toHaveBeenCalledWith('remove_proxy_relationship', {
            delegateAddress: ADDR_DELEGATE,
            relationshipId: rel.id,
        });
    });
});

describe('ProxyDetails — verification on mount', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('calls verify_proxy_relationships after defer on mount with relationshipIds', () => {
        const rel = makeRel();
        selectedProxyDetailId.value = ADDR_REAL;
        walletState.value = makeState([rel]);
        render(<ProxyDetails />);

        expect(sendMessageMock).not.toHaveBeenCalledWith('verify_proxy_relationships', expect.anything());
        vi.advanceTimersByTime(2_000);
        expect(sendMessageMock).toHaveBeenCalledWith('verify_proxy_relationships', { relationshipIds: [rel.id] });
    });

    it('verifies them once, though the answer renews the list', async () => {
        const verified = () => sendMessageMock.mock.calls.filter(([action]) => action === 'verify_proxy_relationships');
        /** Long enough to ask again, with a render each time. */
        const waits = async () => {
            for (let i = 0; i < 8; i += 1) await act(async () => void (await vi.advanceTimersByTimeAsync(2_500)));
        };
        selectedProxyDetailId.value = ADDR_REAL;
        walletState.value = makeState([makeRel()]);
        sendMessageMock.mockImplementation(async () => structuredClone(walletState.value));
        render(<ProxyDetails />);
        await waits();
        expect(verified()).toHaveLength(1);

        await act(async () => {
            walletState.value = makeState([makeRel(), makeRel({ id: 'rel-added' })]);
        });
        await waits();
        expect(verified()).toHaveLength(2);
    });

    it('does not render top-level Verifying text when status is checking', () => {
        const rel = makeRel();
        selectedProxyDetailId.value = ADDR_REAL;
        walletState.value = makeState([rel]);
        render(<ProxyDetails />);

        expect(screen.queryByText('Verifying\u2026')).toBeNull();
        expect(screen.getByText('Checking\u2026')).toBeDefined();
    });
});

describe('ProxyDetails — delay display', () => {
    it('shows delay in card when delay > 0', () => {
        const rel = makeRel({ delay: 20 });
        selectedProxyDetailId.value = ADDR_REAL;
        walletState.value = makeState([rel]);
        render(<ProxyDetails />);

        expect(screen.getByText(/Staking · 20 blk/)).toBeDefined();
    });

    it('shows zero delay in card when delay = 0', () => {
        const rel = makeRel({ delay: 0 });
        selectedProxyDetailId.value = ADDR_REAL;
        walletState.value = makeState([rel]);
        render(<ProxyDetails />);

        expect(screen.getByText(/Staking · 0 blk/)).toBeDefined();
    });
});

describe('ProxyDetails — context menu items', () => {
    it('shows Forget and Revoke items, hides Remove and Hide', () => {
        selectedProxyDetailId.value = ADDR_REAL;
        walletState.value = makeState([makeRel()]);
        render(<ProxyDetails />);

        const menuRoot = screen.getByTestId('context-menu');
        fireEvent.click(within(menuRoot).getByTestId('context-menu-toggle'));

        expect(within(menuRoot).getByText('Forget (0)')).toBeDefined();
        expect(within(menuRoot).getByText('Revoke (0)')).toBeDefined();
        expect(within(menuRoot).queryByText('Remove')).toBeNull();
        expect(within(menuRoot).queryByText('Hide')).toBeNull();
    });

    it('Forget and Revoke menu items are disabled when nothing selected', () => {
        selectedProxyDetailId.value = ADDR_REAL;
        walletState.value = makeState([makeRel()]);
        render(<ProxyDetails />);

        const menuRoot = screen.getByTestId('context-menu');
        fireEvent.click(within(menuRoot).getByTestId('context-menu-toggle'));

        const forgetItem = within(menuRoot).getByText('Forget (0)');
        const revokeItem = within(menuRoot).getByText('Revoke (0)');
        expect((forgetItem as HTMLButtonElement).disabled).toBe(true);
        expect((revokeItem as HTMLButtonElement).disabled).toBe(true);
    });

    it('Forget menu item becomes enabled after selection', () => {
        selectedProxyDetailId.value = ADDR_REAL;
        walletState.value = makeState([makeRel()]);
        render(<ProxyDetails />);

        fireEvent.click(screen.getByText('Delegate').closest('.controller-card')!);
        const menuRoot = screen.getByTestId('context-menu');
        fireEvent.click(within(menuRoot).getByTestId('context-menu-toggle'));

        const forgetItem = within(menuRoot).getByText('Forget (1)');
        expect((forgetItem as HTMLButtonElement).disabled).toBe(false);
    });

    it('shows Add Proxy Type as first menu item and navigates to proxy-create on click', () => {
        selectedProxyDetailId.value = ADDR_REAL;
        walletState.value = makeState([makeRel()]);
        render(<ProxyDetails />);

        const menuRoot = screen.getByTestId('context-menu');
        fireEvent.click(within(menuRoot).getByTestId('context-menu-toggle'));

        const addTypeItem = within(menuRoot).getByText('Add proxy type');
        expect(addTypeItem).toBeDefined();

        fireEvent.click(addTypeItem);
        expect(createProxyPrefilledReal.value).toBe(ADDR_REAL);
        expect(createProxyPrefilledDelegate.value).toBe(ADDR_DELEGATE);
        expect(pushMock).toHaveBeenCalledWith('proxy-create');
    });
});

const ADDR_SIG_1 = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy';
const ADDR_SIG_2 = '5HGjWAeFDfFCWPsjFQdVV2Msvz2XtMktvgocEZcCj68kUMaw';

function makeMultisigAccount(addr: string, label: string): VaultAccountPublicInfo {
    return {
        id: `acct_${addr.slice(-8)}`,
        label,
        address: addr,
        createdAt: '2024-01-01T00:00:00.000Z',
        signer: { kind: KIND.multisig, threshold: 2, signatories: [ADDR_SIG_1, ADDR_SIG_2] },
    };
}

describe('ProxyDetails — multisig revoke redirect', () => {
    it('Revoke button is active for multisig real with verified definitions', () => {
        const multisigReal = makeMultisigAccount(ADDR_REAL, 'MultisigReal');
        const rel = makeRel({ verified: true });
        selectedProxyDetailId.value = ADDR_REAL;
        walletState.value = makeState([rel], [makeAccount(ADDR_DELEGATE, 'Delegate'), multisigReal]);
        render(<ProxyDetails />);

        fireEvent.click(screen.getByText('Delegate').closest('.controller-card')!);

        const menuRoot = screen.getByTestId('context-menu');
        fireEvent.click(within(menuRoot).getByTestId('context-menu-toggle'));

        const revokeItem = within(menuRoot).getByText('Revoke (1)');
        expect((revokeItem as HTMLButtonElement).disabled).toBe(false);
    });

    it('clicking Revoke for multisig real navigates to multisig-initiate with signal', () => {
        const multisigReal = makeMultisigAccount(ADDR_REAL, 'MultisigReal');
        const rel = makeRel({ verified: true });
        selectedProxyDetailId.value = ADDR_REAL;
        walletState.value = makeState([rel], [makeAccount(ADDR_DELEGATE, 'Delegate'), multisigReal]);
        render(<ProxyDetails />);

        fireEvent.click(screen.getByText('Delegate').closest('.controller-card')!);

        const menuRoot = screen.getByTestId('context-menu');
        fireEvent.click(within(menuRoot).getByTestId('context-menu-toggle'));
        fireEvent.click(within(menuRoot).getByText('Revoke (1)'));

        expect(revokeProxyViaMultisig.value).toEqual({
            definitions: [
                {
                    delegate: ADDR_DELEGATE,
                    proxyType: 'Staking',
                    delay: 0,
                },
            ],
        });
        expect(pushMock).toHaveBeenCalledWith('multisig-initiate');
    });

    it('Revoke is blocked by pending announcements for multisig real', () => {
        const multisigReal = makeMultisigAccount(ADDR_REAL, 'MultisigReal');
        const rel = makeRel({ verified: true });
        selectedProxyDetailId.value = ADDR_REAL;

        const stateWithAnnouncements = makeState([rel], [makeAccount(ADDR_DELEGATE, 'Delegate'), multisigReal]);
        stateWithAnnouncements.pendingAnnouncements = [
            {
                id: 'ann_1',
                realAddress: ADDR_REAL,
                delegateAddress: ADDR_DELEGATE,
                callHash: '0x1234',
                callDataHex: '',
                description: 'proxy.proxy',
                announcedAtBlock: 100,
                delay: 10,
                proxyType: 'Any',
                status: 'pending',
                createdAt: '2024-01-01T00:00:00.000Z',
            },
        ];
        walletState.value = stateWithAnnouncements;
        render(<ProxyDetails />);

        const delegateInCard = screen.getAllByText('Delegate').find((el) => el.closest('.controller-card'));
        fireEvent.click(delegateInCard!.closest('.controller-card')!);

        const menuRoot = screen.getByTestId('context-menu');
        fireEvent.click(within(menuRoot).getByTestId('context-menu-toggle'));
        fireEvent.click(within(menuRoot).getByText('Revoke (1)'));

        expect(screen.getByTestId('alert-sheet')).toBeDefined();
        expect(pushMock).not.toHaveBeenCalled();
    });
});

describe('ProxyDetails — fee estimation retry', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('retries fee estimation on failure with backoff', async () => {
        const rel = makeRel({ verified: true });
        selectedProxyDetailId.value = ADDR_REAL;
        walletState.value = makeState([rel]);

        let feeCallCount = 0;
        const base = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation(async (action: string, payload?: unknown) => {
            if (action === 'estimate_batch_revoke_proxy_fee') {
                feeCallCount++;
                if (feeCallCount <= 2) throw new Error('RPC timeout');
                return { estimatedFeeRao: '500000000' };
            }
            return base(action, payload);
        });

        render(<ProxyDetails />);

        fireEvent.click(screen.getByText('Delegate').closest('.controller-card')!);
        const menuRoot = screen.getByTestId('context-menu');
        fireEvent.click(within(menuRoot).getByTestId('context-menu-toggle'));
        fireEvent.click(within(menuRoot).getByText('Revoke (1)'));

        // First attempt fires immediately; flush its microtask (rejected promise → schedules retry)
        await vi.advanceTimersByTimeAsync(0);
        expect(feeCallCount).toBe(1);

        // Advance past first retry delay (1 × 2000ms) and flush
        await vi.advanceTimersByTimeAsync(2_000);
        expect(feeCallCount).toBe(2);

        // Advance past second retry delay (2 × 2000ms) and flush
        await vi.advanceTimersByTimeAsync(4_000);
        expect(feeCallCount).toBe(3);

        // Third attempt succeeds — fee should be displayed
        await vi.advanceTimersByTimeAsync(0);
        expect(screen.getByText(/0\.5.*TAO/)).toBeDefined();
    });
});

describe('ProxyDetails — Delegate card navigation', () => {
    it('clicking delegate name navigates to the delegate detail screen', () => {
        selectedProxyDetailId.value = ADDR_REAL;
        walletState.value = makeState([makeRel({ verified: true })]);
        render(<ProxyDetails />);

        const nameEl = screen.getByText('Delegate');
        const accountLink = nameEl.closest('.account-link') as HTMLButtonElement;
        expect(accountLink).toBeDefined();
        fireEvent.click(accountLink);

        expect(switchTabMock).toHaveBeenCalledWith('home');
    });

    it('selection still toggles when clicking the card body', () => {
        selectedProxyDetailId.value = ADDR_REAL;
        walletState.value = makeState([makeRel()]);
        render(<ProxyDetails />);

        const card = screen.getByText('Delegate').closest('.controller-card')!;
        fireEvent.click(card);

        expect(screen.getByText('Forget (1)')).toBeDefined();
    });
});

describe('ProxyDetails — delegate not in wallet', () => {
    it('explains a non-wallet delegate via a hover tooltip (no native title)', async () => {
        vi.useFakeTimers();
        try {
            const rel = makeRel();
            selectedProxyDetailId.value = ADDR_REAL;
            // Wallet holds the real account but not the delegate → disabled, non-clickable row.
            walletState.value = makeState([rel], [makeAccount(ADDR_REAL, 'Real')]);
            render(<ProxyDetails />);

            const disabled = document.querySelector('.account-link--disabled') as HTMLElement;
            expect(disabled).toBeTruthy();
            expect(disabled.getAttribute('title')).toBeNull();

            // The shared Tooltip wraps the disabled row; hovering reveals the explanation.
            fireEvent.mouseEnter(disabled.parentElement as HTMLElement);
            await vi.advanceTimersByTimeAsync(TOOLTIP_SHOW_DELAY_MS);
            expect(screen.getByRole('tooltip').textContent).toContain('Account not added to wallet');
        } finally {
            vi.runOnlyPendingTimers();
            vi.useRealTimers();
        }
    });
});
