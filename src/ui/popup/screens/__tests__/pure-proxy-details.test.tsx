/**
 * Unit tests for PureProxyDetails (pure-proxy-details.test.tsx).
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_STAKING_PREFERENCES } from '../../../../shared/staking-preferences';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import {
    walletState,
    selectedProxyDetailId,
    sendTaoPrefilledSender,
    sendTaoPrefilledRecipient,
} from '../../../lib/store';
import {
    KIND,
    type PopupState,
    type ProxyRelationship,
    type PureProxyMeta,
    type PureProxyMetaEntry,
    type VaultAccountPublicInfo,
} from '../../../../shared/types';
import { DEFAULT_NETWORK, DEFAULT_AUTO_LOCK_MINUTES } from '../../../../shared/constants';
import { initLanguage } from '../../../../i18n';

const { sendMessageMock, popMock, pushMock, switchTabMock, selectAccountMock, txHookTestState } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
    popMock: vi.fn(),
    pushMock: vi.fn(),
    switchTabMock: vi.fn(),
    selectAccountMock: vi.fn(),
    txHookTestState: {
        /** When set, hook reports `done` with this tx data whenever `operationId` is active. */
        terminalDone: null as { txHash: string; blockHash?: string } | null,
    },
}));

vi.mock('../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../lib/navigate', async (importOriginal) => {
    const mod = await importOriginal<typeof import('../../../lib/navigate')>();
    return {
        ...mod,
        push: (...args: unknown[]) => pushMock(...args),
        pop: (...args: unknown[]) => popMock(...args),
        switchTab: (...args: unknown[]) => switchTabMock(...args),
    };
});

// Keep the real signals, but never let a test reach the persisted account selection.
vi.mock('../../../lib/store', async (importOriginal) => {
    const mod = await importOriginal<typeof import('../../../lib/store')>();
    return {
        ...mod,
        selectAccount: (...args: unknown[]) => selectAccountMock(...args),
    };
});

vi.mock('../../../components/BottomSheet', () => ({
    BottomSheet: ({ open, children, title, footer }: { open: boolean; children: any; title: string; footer?: any }) =>
        open ? (
            <div data-testid="bottom-sheet" data-title={title}>
                {children}
                {footer}
            </div>
        ) : null,
}));

vi.mock('../../../components/AlertSheet', () => ({
    AlertSheet: ({
        open,
        actions,
        title,
        description,
    }: {
        open: boolean;
        actions: Array<{ label: string; onClick: () => void }>;
        title: string;
        description?: string;
    }) =>
        open ? (
            <div data-testid="alert-sheet" data-title={title}>
                <p>{description}</p>
                {actions.map((a: { label: string; onClick: () => void }, i: number) => (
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
    useTxOperationStatus: (params: { operationId?: string; enabled?: boolean }) => {
        const oid = params.operationId?.trim() ?? '';
        const enabled = params.enabled !== false;
        if (!enabled || !oid) {
            return { status: null, countdownSec: 0, refreshError: '' };
        }
        if (txHookTestState.terminalDone) {
            return {
                status: {
                    phase: 'done' as const,
                    operationId: oid,
                    txHash: txHookTestState.terminalDone.txHash,
                    blockHash: txHookTestState.terminalDone.blockHash,
                    message: 'Done',
                },
                countdownSec: 0,
                refreshError: '',
            };
        }
        return { status: null, countdownSec: 0, refreshError: '' };
    },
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
            {right && <div data-testid="header-right">{right}</div>}
        </div>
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
            <button data-testid="context-menu-toggle" onClick={onToggle}>
                ⋯
            </button>
            {isOpen &&
                items
                    .filter((i: any) => !i.hidden)
                    .map((item: any, idx: number) => (
                        <button
                            key={idx}
                            data-testid={`context-item-${idx}`}
                            disabled={item.disabled}
                            onClick={item.onClick}
                        >
                            {item.label}
                        </button>
                    ))}
        </div>
    ),
}));

vi.mock('../../../components/ErrorSheet', () => ({
    ErrorSheet: ({ error, onClose }: { error: string; onClose: () => void }) =>
        error ? (
            <div data-testid="error-sheet" onClick={onClose}>
                {error}
            </div>
        ) : null,
}));

vi.mock('../../../components/ui', () => ({
    Button: ({ children, onClick, disabled }: { children: any; onClick?: () => void; disabled?: boolean }) => (
        <button data-testid="button" onClick={onClick} disabled={disabled}>
            {children}
        </button>
    ),
    AccountListItem: ({ account }: { account: { label: string; address: string } }) => (
        <div data-testid="account-list-item">
            {account.label}: {account.address}
        </div>
    ),
    Identicon: () => <span data-testid="identicon" />,
    CopyButton: () => <button data-testid="copy-button">Copy</button>,
    Badge: ({ children }: { children: any }) => <span data-testid="badge">{children}</span>,
    Checkbox: ({ checked }: { checked: boolean }) => (
        <input data-testid="checkbox" type="checkbox" checked={checked} readOnly />
    ),
    Tooltip: ({ children }: { children: any }) => <span data-testid="tooltip">{children}</span>,
    Input: ({ label, value, onInput, suffix, ...rest }: any) => (
        <div data-testid="input-wrapper">
            {label && <label>{label}</label>}
            <input data-testid="input" value={value} onInput={onInput} {...rest} />
            {suffix}
        </div>
    ),
    HashRow: ({ label, hash }: { label: string; hash: string }) => (
        <div data-testid="hash-row">
            {label}: {hash}
        </div>
    ),
    HighlightedJsonBlock: ({ json }: { json: string }) => <pre data-testid="json-block">{json}</pre>,
}));

vi.mock('../../../components/OperationResultScreen', () => ({
    OperationResultScreen: ({ model, primaryAction, secondaryActions }: any) => (
        <div data-testid="op-result">
            <span>{model.title}</span>
            {model.details?.map((d: { value: string; copyValue?: string; copyable?: boolean }) => (
                <div
                    key={d.value}
                    data-testid="detail-row"
                    data-copyable={String(d.copyable === true)}
                    data-copy-value={d.copyValue ?? d.value}
                >
                    {d.value}
                </div>
            ))}
            {model.hashes?.map((h: { hash: string }) => (
                <div key={h.hash} data-testid="tx-hash-row">
                    {h.hash}
                </div>
            ))}
            {model.error && <span>{model.error}</span>}
            {[...(secondaryActions ?? []), primaryAction].filter(Boolean).map((action: any) => (
                <button key={action.label} onClick={action.onClick}>
                    {action.label}
                </button>
            ))}
        </div>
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
        onAuth: (r: unknown) => void;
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

vi.mock('../../../components/BalanceSpinner', () => ({
    BalanceSpinner: () => <span data-testid="balance-spinner">…</span>,
}));

vi.mock('../../../components/FeeBreakdown', () => ({
    InfoLabel: ({ text }: { text: string }) => <span>{text}</span>,
    FeeBreakdown: ({
        items,
        headerRow,
    }: {
        items: Array<{ label: any; amountRao: string }>;
        headerRow?: { label: string; value?: string; loading?: boolean };
    }) => (
        <div data-testid="fee-breakdown">
            {headerRow && (
                <span data-testid="fee-header">
                    {headerRow.label}: {headerRow.value ?? '...'}
                </span>
            )}
            {items.map((item: any, i: number) => (
                <span key={i} data-testid={`fee-item-${i}`}>
                    {typeof item.label === 'string' ? item.label : 'deposit'}: {item.amountRao}
                </span>
            ))}
        </div>
    ),
}));

vi.mock('../../../../shared/vault-settings', () => ({
    isVaultV7Enabled: vi.fn(async () => false),
    setVaultV7Enabled: vi.fn(async () => undefined),
}));

const ADDR_PURE = '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd';
const ADDR_CONTROLLER = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const ADDR_CONTROLLER_2 = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const ADDR_SIGNATORY = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy';

function makePureProxyMeta(overrides: Partial<PureProxyMeta> = {}): PureProxyMeta {
    return {
        spawner: ADDR_CONTROLLER,
        proxyType: 'Any',
        spawnerIndex: 0,
        creationHeight: 100,
        creationExtrinsicIndex: 1,
        ...overrides,
    };
}

function makePureProxyRel(
    pureAddress: string,
    controllerAddress: string,
    overrides: Partial<ProxyRelationship> = {},
): ProxyRelationship {
    return {
        id: 'rel_1',
        kind: KIND.pure_proxy,
        delegateAddress: controllerAddress,
        realAddress: pureAddress,
        proxyType: 'Any',
        delay: 0,
        createdAt: '2024-01-01T00:00:00.000Z',
        realPaysFee: false,
        verified: false,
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

/** Ledger controller so Destroy skips password sheet (matches `isLedger`). */
function makeLedgerAccount(addr: string, label: string): VaultAccountPublicInfo {
    return {
        ...makeAccount(addr, label),
        signer: {
            kind: KIND.ledger,
            publicKeyHex: '0x00',
            derivationPath: '//0',
            ledgerAccountIndex: 0,
            ledgerAddressOffset: 0,
        },
    };
}

function makePureProxyAccount(addr: string, label: string): VaultAccountPublicInfo {
    return {
        id: `acct_${addr.slice(-8)}`,
        label,
        address: addr,
        createdAt: '2024-06-15T12:00:00.000Z',
        signer: { kind: KIND.pure_proxy },
    };
}

function metaEntry(address: string, meta: PureProxyMeta): PureProxyMetaEntry {
    return { address, ...meta };
}

function makeState(
    accounts: VaultAccountPublicInfo[],
    proxyRelationships: ProxyRelationship[] = [],
    pureProxyMetas: PureProxyMetaEntry[] = [],
): PopupState {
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
        pureProxyMetas,
        taoPriceInFiat: null,
        fiatCurrency: 'usd',
        stakingPreferences: DEFAULT_STAKING_PREFERENCES,
        minStakeRao: null,
    };
}

let PureProxyDetails: typeof import('../PureProxyDetails').PureProxyDetails;

beforeAll(async () => {
    await initLanguage();
});

beforeEach(async () => {
    sendMessageMock.mockReset();
    popMock.mockReset();
    pushMock.mockReset();
    switchTabMock.mockReset();
    selectAccountMock.mockReset();
    sendTaoPrefilledSender.value = '';
    sendTaoPrefilledRecipient.value = '';
    txHookTestState.terminalDone = null;
    ({ PureProxyDetails } = await import('../PureProxyDetails'));
    sendMessageMock.mockImplementation(async (action: string, payload?: any) => {
        if (action === 'kill_pure_proxy_onchain') return { operationId: 'op-pure-kill' };
        if (action === 'revoke_pure_proxy_types_onchain') return { operationId: 'op-revoke' };
        if (action === 'add_proxy_type_to_pure_proxy') return { operationId: 'op-add-type' };
        if (action === 'get_state') return walletState.value;
        // Includes kind: 'kill-pure' when the Destroy BottomSheet opens, add-type, revoke, etc.
        if (action === 'estimate_proxy_fee') return { estimatedFeeRao: '500000000', depositRao: '930000000' };
        if (action === 'get_destroyed_holdings') return [];
        if (action === 'get_account_balances') {
            const addrs: string[] = payload?.addresses ?? [];
            const result: Record<string, string> = {};
            for (const a of addrs) result[a] = '1000000000';
            return result;
        }
        return walletState.value;
    });
});

afterEach(cleanup);

describe('PureProxyDetails — empty state', () => {
    it('shows "No pure proxy selected" when selectedProxyDetailId is empty', () => {
        selectedProxyDetailId.value = '';
        walletState.value = makeState([]);
        render(<PureProxyDetails />);

        expect(screen.getByText('No Pure Proxy selected.')).toBeDefined();
    });

    it('shows the removal notice with the truncated, copyable address and a back action', () => {
        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState([makeAccount(ADDR_CONTROLLER, 'Controller')]);
        render(<PureProxyDetails />);

        expect(screen.getByText('Pure Proxy account was removed from wallet.')).toBeDefined();

        const detail = screen.getByTestId('detail-row');
        expect(detail.textContent).toBe('5CT5jwBE...Qyn3Kd');
        expect(detail.getAttribute('data-copyable')).toBe('true');
        expect(detail.getAttribute('data-copy-value')).toBe(ADDR_PURE);

        fireEvent.click(screen.getByText('Back'));
        expect(popMock).toHaveBeenCalledTimes(1);
    });
});

describe('PureProxyDetails — rendering details', () => {
    it('renders pure proxy details with on-chain metadata (spawner, proxyType, spawnerIndex, creationHeight, extrinsic index decimal)', () => {
        const meta = makePureProxyMeta({
            spawner: ADDR_CONTROLLER,
            proxyType: 'Any',
            spawnerIndex: 0,
            creationHeight: 100,
            creationExtrinsicIndex: 1,
        });
        const pureProxy = makePureProxyAccount(ADDR_PURE, 'My Pure Proxy');

        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState([pureProxy], [], [metaEntry(ADDR_PURE, meta)]);
        render(<PureProxyDetails />);

        expect(screen.getByText('REAL ACCOUNT')).toBeDefined();
        expect(screen.getByText('My Pure Proxy')).toBeDefined();
        expect(screen.queryByText('Spawner')).toBeNull();
        expect(screen.getByText('Proxy Type')).toBeDefined();
        expect(screen.queryByText('Spawner Index')).toBeNull();
        expect(screen.queryByText('Creation Height')).toBeNull();
        expect(screen.queryByText('Extrinsic Index')).toBeNull();
    });
});

describe('PureProxyDetails — controller info', () => {
    it('renders controller info when vault has pure_proxy relationship for the pure proxy', () => {
        const meta = makePureProxyMeta();
        const pureProxy = makePureProxyAccount(ADDR_PURE, 'My Pure Proxy');
        const controller = makeAccount(ADDR_CONTROLLER, 'Controller');

        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState(
            [pureProxy, controller],
            [makePureProxyRel(ADDR_PURE, ADDR_CONTROLLER, { proxyType: 'Any', verified: true })],
            [metaEntry(ADDR_PURE, meta)],
        );
        render(<PureProxyDetails />);

        expect(screen.getAllByText('Controller').length).toBeGreaterThanOrEqual(1);
        expect(screen.getByText(/Any · 0 blk/)).toBeDefined();
    });

    it('shows "No controller found" when no controller relationships exist and no spawner in meta', () => {
        const meta = makePureProxyMeta({ spawner: '' });
        const pureProxy = makePureProxyAccount(ADDR_PURE, 'My Pure Proxy');

        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState([pureProxy], [], [metaEntry(ADDR_PURE, meta)]);
        render(<PureProxyDetails />);

        expect(screen.getByText('No controller found')).toBeDefined();
    });

    it('shows verification badge on controller cards after sync completes', async () => {
        const meta = makePureProxyMeta();
        const pureProxy = makePureProxyAccount(ADDR_PURE, 'My Pure Proxy');
        const controller = makeAccount(ADDR_CONTROLLER, 'Controller');

        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState(
            [pureProxy, controller],
            [makePureProxyRel(ADDR_PURE, ADDR_CONTROLLER, { proxyType: 'Any' })],
            [metaEntry(ADDR_PURE, meta)],
        );
        render(<PureProxyDetails />);

        await waitFor(() => {
            expect(screen.getByText('Verified')).toBeDefined();
        });
    });

    it('shows Not Found verification badge on fallback spawner after sync', async () => {
        const meta = makePureProxyMeta();
        const pureProxy = makePureProxyAccount(ADDR_PURE, 'My Pure Proxy');

        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState([pureProxy], [], [metaEntry(ADDR_PURE, meta)]);
        render(<PureProxyDetails />);

        await waitFor(() => {
            expect(screen.getByText('Not Found')).toBeDefined();
        });
    });

    it('shows multiple controllers when more than one account has relationships to the pure proxy', () => {
        const meta = makePureProxyMeta();
        const pureProxy = makePureProxyAccount(ADDR_PURE, 'My Pure Proxy');
        const controller1 = makeAccount(ADDR_CONTROLLER, 'Controller 1');
        const controller2 = makeAccount(ADDR_CONTROLLER_2, 'Controller 2');

        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState(
            [pureProxy, controller1, controller2],
            [
                makePureProxyRel(ADDR_PURE, ADDR_CONTROLLER, { id: 'rel_c1', proxyType: 'Any' }),
                makePureProxyRel(ADDR_PURE, ADDR_CONTROLLER_2, { id: 'rel_c2', proxyType: 'Staking' }),
            ],
            [metaEntry(ADDR_PURE, meta)],
        );
        render(<PureProxyDetails />);

        expect(screen.getByText('Pure Proxy relationships')).toBeDefined();
        expect(screen.getByText('2')).toBeDefined();
        expect(screen.getByText('Controller 1')).toBeDefined();
        expect(screen.getByText('Controller 2')).toBeDefined();
    });
});

describe('PureProxyDetails — pending announcement action route', () => {
    it('shows only Withdraw after the card-level Cancel for a Pure Proxy real account', async () => {
        const pureProxy = makePureProxyAccount(ADDR_PURE, 'My Pure Proxy');
        const controller = makeAccount(ADDR_CONTROLLER, 'Controller');
        const state = makeState(
            [pureProxy, controller],
            [makePureProxyRel(ADDR_PURE, ADDR_CONTROLLER, { verified: true })],
            [metaEntry(ADDR_PURE, makePureProxyMeta())],
        );
        state.pendingAnnouncements = [
            {
                id: 'ann_1',
                realAddress: ADDR_PURE,
                delegateAddress: ADDR_CONTROLLER,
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
        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = state;

        render(<PureProxyDetails />);

        fireEvent.click(await screen.findByText('Cancel'));
        expect(await screen.findByText('Withdraw announcement')).toBeDefined();
        expect(screen.queryByText('Reject as account owner')).toBeNull();
        expect(screen.queryByText('Reject announcement')).toBeNull();
    });
});

describe('PureProxyDetails — Withdraw Funds (ContextMenu)', () => {
    it('sets prefilled sender and navigates to send via ContextMenu', () => {
        const meta = makePureProxyMeta();
        const pureProxy = makePureProxyAccount(ADDR_PURE, 'My Pure Proxy');
        const controller = makeAccount(ADDR_CONTROLLER, 'Controller');

        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState(
            [pureProxy, controller],
            [makePureProxyRel(ADDR_PURE, ADDR_CONTROLLER, { proxyType: 'Any', verified: true })],
            [metaEntry(ADDR_PURE, meta)],
        );
        render(<PureProxyDetails />);

        fireEvent.click(screen.getByTestId('context-menu-toggle'));
        fireEvent.click(screen.getByText('Withdraw funds'));
        expect(sendTaoPrefilledSender.value).toBe(ADDR_PURE);
        expect(pushMock).toHaveBeenCalledWith('send');
    });
});

describe('PureProxyDetails — balance and copy', () => {
    it('renders balance in the pure proxy card when get_account_balances resolves', async () => {
        const meta = makePureProxyMeta();
        const pureProxy = makePureProxyAccount(ADDR_PURE, 'My Pure Proxy');

        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState([pureProxy], [], [metaEntry(ADDR_PURE, meta)]);
        render(<PureProxyDetails />);

        await waitFor(() => {
            expect(screen.getByText(/1 TAO/)).toBeDefined();
        });
    });

    it('renders Copy Address in the context menu', () => {
        const meta = makePureProxyMeta();
        const pureProxy = makePureProxyAccount(ADDR_PURE, 'My Pure Proxy');

        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState([pureProxy], [], [metaEntry(ADDR_PURE, meta)]);
        render(<PureProxyDetails />);

        fireEvent.click(screen.getByTestId('context-menu-toggle'));
        expect(screen.getByText('Copy address')).toBeDefined();
    });

    it('calls navigator.clipboard.writeText when Copy Address is clicked', () => {
        const writeTextMock = vi.fn().mockResolvedValue(undefined);
        Object.assign(navigator, { clipboard: { writeText: writeTextMock } });

        const meta = makePureProxyMeta();
        const pureProxy = makePureProxyAccount(ADDR_PURE, 'My Pure Proxy');

        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState([pureProxy], [], [metaEntry(ADDR_PURE, meta)]);
        render(<PureProxyDetails />);

        fireEvent.click(screen.getByTestId('context-menu-toggle'));
        fireEvent.click(screen.getByText('Copy address'));
        expect(writeTextMock).toHaveBeenCalledWith(ADDR_PURE);
    });
});

describe('PureProxyDetails — Rename via ContextMenu', () => {
    it('shows rename input when Rename is clicked in ContextMenu', () => {
        const meta = makePureProxyMeta();
        const pureProxy = makePureProxyAccount(ADDR_PURE, 'My Pure Proxy');

        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState([pureProxy], [], [metaEntry(ADDR_PURE, meta)]);
        render(<PureProxyDetails />);

        fireEvent.click(screen.getByTestId('context-menu-toggle'));
        fireEvent.click(screen.getByText('Rename'));

        const input = document.querySelector('.rename-input') as HTMLInputElement;
        expect(input).toBeTruthy();
        expect(input.value).toBe('My Pure Proxy');
    });

    it('calls rename_account on blur with trimmed value', async () => {
        const meta = makePureProxyMeta();
        const pureProxy = makePureProxyAccount(ADDR_PURE, 'My Pure Proxy');

        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState([pureProxy], [], [metaEntry(ADDR_PURE, meta)]);
        render(<PureProxyDetails />);

        fireEvent.click(screen.getByTestId('context-menu-toggle'));
        fireEvent.click(screen.getByText('Rename'));

        const input = document.querySelector('.rename-input') as HTMLInputElement;
        fireEvent.input(input, { target: { value: 'New Label' } });
        fireEvent.blur(input);

        await waitFor(() => {
            expect(sendMessageMock).toHaveBeenCalledWith('rename_account', {
                address: ADDR_PURE,
                newLabel: 'New Label',
            });
        });
    });
});

describe('PureProxyDetails — ContextMenu disabled state without controller relationships', () => {
    it('disables Withdraw Funds when no controller relationships exist', () => {
        const meta = makePureProxyMeta({ spawner: ADDR_CONTROLLER });
        const pureProxy = makePureProxyAccount(ADDR_PURE, 'My Pure Proxy');

        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState([pureProxy], [], [metaEntry(ADDR_PURE, meta)]);
        render(<PureProxyDetails />);

        fireEvent.click(screen.getByTestId('context-menu-toggle'));
        const withdrawItem = screen.getByText('Withdraw funds');
        expect(withdrawItem.closest('button')?.disabled).toBe(true);
    });

    it('disables Destroy Pure Proxy when no controller relationships exist', () => {
        const meta = makePureProxyMeta({ spawner: ADDR_CONTROLLER });
        const pureProxy = makePureProxyAccount(ADDR_PURE, 'My Pure Proxy');

        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState([pureProxy], [], [metaEntry(ADDR_PURE, meta)]);
        render(<PureProxyDetails />);

        fireEvent.click(screen.getByTestId('context-menu-toggle'));
        const destroyItem = screen.getByText('Destroy Pure Proxy');
        expect(destroyItem.closest('button')?.disabled).toBe(true);
    });

    it('enables Withdraw Funds when controller relationships exist', () => {
        const meta = makePureProxyMeta();
        const pureProxy = makePureProxyAccount(ADDR_PURE, 'My Pure Proxy');
        const controller = makeAccount(ADDR_CONTROLLER, 'Controller');

        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState(
            [pureProxy, controller],
            [makePureProxyRel(ADDR_PURE, ADDR_CONTROLLER, { proxyType: 'Any', verified: true })],
            [metaEntry(ADDR_PURE, meta)],
        );
        render(<PureProxyDetails />);

        fireEvent.click(screen.getByTestId('context-menu-toggle'));
        const withdrawItem = screen.getByText('Withdraw funds');
        expect(withdrawItem.closest('button')?.disabled).toBeFalsy();
    });
});

describe('PureProxyDetails — Destroy Pure Proxy (ContextMenu)', () => {
    it('Destroy Pure Proxy triggers bottom sheet via ContextMenu', async () => {
        const meta = makePureProxyMeta();
        const pureProxy = makePureProxyAccount(ADDR_PURE, 'My Pure Proxy');
        const controller = makeAccount(ADDR_CONTROLLER, 'Controller');

        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState(
            [pureProxy, controller],
            [makePureProxyRel(ADDR_PURE, ADDR_CONTROLLER, { proxyType: 'Any', verified: true })],
            [metaEntry(ADDR_PURE, meta)],
        );
        render(<PureProxyDetails />);

        fireEvent.click(screen.getByTestId('context-menu-toggle'));
        const destroyItem = screen.getByText('Destroy Pure Proxy');
        expect(destroyItem).toBeDefined();

        fireEvent.click(destroyItem);
        const bottomSheet = await screen.findByTestId('bottom-sheet');
        expect(bottomSheet.getAttribute('data-title')).toBe('Destroy Pure Proxy');
    });

    it('tells what a destruction through a multisig reserves, and to whom the deposit goes back', async () => {
        const base = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation(async (action: string, payload?: unknown) =>
            action === 'estimate_multisig_fee'
                ? { estimatedFeeRao: '1', multisigDepositRao: '196000000', depositRefundRao: '93000000' }
                : base(action, payload),
        );
        const multisig = {
            ...makeAccount(ADDR_CONTROLLER_2, 'Treasury'),
            signer: { kind: KIND.multisig, threshold: 2, signatories: [ADDR_CONTROLLER] },
        } as VaultAccountPublicInfo;
        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState(
            [makePureProxyAccount(ADDR_PURE, 'My Pure Proxy'), makeAccount(ADDR_CONTROLLER, 'Alice'), multisig],
            [makePureProxyRel(ADDR_PURE, ADDR_CONTROLLER_2, { proxyType: 'Any', verified: true })],
            [metaEntry(ADDR_PURE, makePureProxyMeta())],
        );
        render(<PureProxyDetails />);
        fireEvent.click(screen.getByTestId('context-menu-toggle'));
        fireEvent.click(screen.getByText('Destroy Pure Proxy'));
        const sheet = within(await screen.findByTestId('bottom-sheet'));
        expect(await sheet.findByText('deposit: 196000000')).toBeDefined();
        expect(sheet.getByText('Deposit returned to Alice: 93000000')).toBeDefined();
    });

    it('names and signs for the controller that acts, of the two multisigs that hold it', async () => {
        const base = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation(async (action: string, payload?: unknown) =>
            action === 'estimate_multisig_fee' ? { estimatedFeeRao: '1' } : base(action, payload),
        );
        const multisig = (address: string, label: string) =>
            ({
                ...makeAccount(address, label),
                signer: { kind: KIND.multisig, threshold: 2, signatories: [ADDR_SIGNATORY] },
            }) as VaultAccountPublicInfo;
        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState(
            [
                makePureProxyAccount(ADDR_PURE, 'My Pure Proxy'),
                makeAccount(ADDR_SIGNATORY, 'Alice'),
                multisig(ADDR_CONTROLLER, 'Slow'),
                multisig(ADDR_CONTROLLER_2, 'Prompt'),
            ],
            [
                makePureProxyRel(ADDR_PURE, ADDR_CONTROLLER, { id: 'slow', delay: 100, verified: true }),
                makePureProxyRel(ADDR_PURE, ADDR_CONTROLLER_2, { id: 'prompt', verified: true }),
            ],
            [metaEntry(ADDR_PURE, makePureProxyMeta())],
        );
        render(<PureProxyDetails />);
        fireEvent.click(screen.getByTestId('context-menu-toggle'));
        fireEvent.click(screen.getByText('Destroy Pure Proxy'));
        const sheet = within(await screen.findByTestId('bottom-sheet'));
        expect(sheet.getByText('Prompt')).toBeDefined();
        expect(sheet.queryByText('Slow')).toBeNull();
        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith(
                'estimate_multisig_fee',
                expect.objectContaining({ multisigAddress: ADDR_CONTROLLER_2 }),
            ),
        );
    });

    it('tells everything that would be lost, and destroys only once told to give it up', async () => {
        const holdings = {
            address: ADDR_PURE,
            taoRao: '93000000',
            stakes: [
                { netuid: 0, amountRao: '12500000000' },
                { netuid: 64, amountRao: '3000000000' },
            ],
            lendingPositions: 2,
        };
        sendMessageMock.mockImplementation(async (action: string) => {
            if (action === 'get_account_balances') return { [ADDR_PURE]: '0' };
            if (action === 'get_destroyed_holdings') return [holdings];
            if (action === 'kill_pure_proxy_onchain') return { operationId: 'op' };
            return walletState.value;
        });
        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState(
            [makePureProxyAccount(ADDR_PURE, 'My Pure Proxy'), makeLedgerAccount(ADDR_CONTROLLER, 'Ledger Ctrl')],
            [makePureProxyRel(ADDR_PURE, ADDR_CONTROLLER, { proxyType: 'Any', verified: true })],
            [metaEntry(ADDR_PURE, makePureProxyMeta())],
        );
        render(<PureProxyDetails />);
        fireEvent.click(screen.getByTestId('context-menu-toggle'));
        fireEvent.click(screen.getByText('Destroy Pure Proxy'));
        await screen.findByText(/holds 0\.093 TAO, 12\.5 TAO \(SN0\), 3 Alpha \(SN64\), open shorts or longs: 2\./);
        expect(sendMessageMock).toHaveBeenCalledWith('get_destroyed_holdings', { pureProxyAddress: ADDR_PURE });
        expect(screen.queryByTestId('bottom-sheet')).toBeNull();

        fireEvent.click(screen.getByText('Destroy anyway'));
        fireEvent.click(within(screen.getByTestId('bottom-sheet')).getByText('Destroy Pure Proxy'));
        await waitFor(() =>
            expect(sendMessageMock).toHaveBeenCalledWith(
                'kill_pure_proxy_onchain',
                expect.objectContaining({ pureProxyAddress: ADDR_PURE, givenUp: [holdings] }),
            ),
        );
    });

    it('destroys nothing while what the account holds cannot be read', async () => {
        const base = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation(async (action: string, payload?: unknown) => {
            if (action === 'get_destroyed_holdings') throw new Error('node away');
            return base(action, payload);
        });
        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState(
            [makePureProxyAccount(ADDR_PURE, 'My Pure Proxy'), makeLedgerAccount(ADDR_CONTROLLER, 'Ledger Ctrl')],
            [makePureProxyRel(ADDR_PURE, ADDR_CONTROLLER, { proxyType: 'Any', verified: true })],
            [metaEntry(ADDR_PURE, makePureProxyMeta())],
        );
        render(<PureProxyDetails />);

        fireEvent.click(screen.getByTestId('context-menu-toggle'));
        fireEvent.click(screen.getByText('Destroy Pure Proxy'));
        await screen.findByText(/node away/);
        expect(screen.queryByTestId('bottom-sheet')).toBeNull();
    });

    it.each([
        ['its own', ADDR_CONTROLLER, true],
        ["another account's", ADDR_CONTROLLER_2, false],
    ])('a pending announcement of %s disables destroy: %s', async (_whose, delegateAddress, isBlocked) => {
        const meta = makePureProxyMeta();
        const pureProxy = makePureProxyAccount(ADDR_PURE, 'My Pure Proxy');
        const controller = makeLedgerAccount(ADDR_CONTROLLER, 'Controller');

        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = {
            ...makeState(
                [pureProxy, controller],
                [makePureProxyRel(ADDR_PURE, ADDR_CONTROLLER, { proxyType: 'Any', verified: true })],
                [metaEntry(ADDR_PURE, meta)],
            ),
            pendingAnnouncements: [
                {
                    id: 'ann_1',
                    callHash: '0x123',
                    callDataHex: '0x456',
                    description: 'test',
                    announcedAtBlock: 100,
                    delay: 10,
                    realAddress: ADDR_PURE,
                    delegateAddress,
                    proxyType: 'Any',
                    status: 'pending' as const,
                    createdAt: '2024-01-01T00:00:00.000Z',
                },
            ],
        };
        render(<PureProxyDetails />);

        fireEvent.click(screen.getByTestId('context-menu-toggle'));
        fireEvent.click(screen.getByText('Destroy Pure Proxy'));
        const bottomSheet = await screen.findByTestId('bottom-sheet');
        expect(bottomSheet.getAttribute('data-title')).toBe('Destroy Pure Proxy');
        const destroyBtn = within(bottomSheet).getByText('Destroy Pure Proxy');
        expect(screen.getAllByText(/^test$/i)).not.toHaveLength(0);
        expect(destroyBtn.closest('button')?.disabled).toBe(isBlocked);
    });

    it('after successful destroy shows result title and tx row from operation status', async () => {
        txHookTestState.terminalDone = { txHash: '0xdeadbeefcafe', blockHash: '0xblockabc' };
        const meta = makePureProxyMeta();
        const pureProxy = makePureProxyAccount(ADDR_PURE, 'My Pure Proxy');
        const controller = makeLedgerAccount(ADDR_CONTROLLER, 'Ledger Ctrl');

        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState(
            [pureProxy, controller],
            [makePureProxyRel(ADDR_PURE, ADDR_CONTROLLER, { proxyType: 'Any', verified: true })],
            [metaEntry(ADDR_PURE, meta)],
        );
        render(<PureProxyDetails />);

        fireEvent.click(screen.getByTestId('context-menu-toggle'));
        fireEvent.click(screen.getByText('Destroy Pure Proxy'));

        await waitFor(() => {
            expect(screen.getByTestId('bottom-sheet').getAttribute('data-title')).toBe('Destroy Pure Proxy');
        });
        const destroySheet = screen.getByTestId('bottom-sheet');
        fireEvent.click(within(destroySheet).getByText('Destroy Pure Proxy'));

        await waitFor(() => {
            expect(screen.getByText('Pure Proxy destroyed')).toBeDefined();
        });
        const hashRows = screen.getAllByTestId('tx-hash-row');
        expect(hashRows.some((row) => row.textContent?.includes('0xdeadbeefcafe'))).toBe(true);
        expect(hashRows.some((row) => row.textContent?.includes('0xblockabc'))).toBe(true);
    });
});

describe('PureProxyDetails — destruction through a multisig', () => {
    it.each([
        [2, 'Operation submitted', 'Pure Proxy destroyed'],
        [1, 'Pure Proxy destroyed', 'Operation submitted'],
    ])('of threshold %i says %s after one approval', async (threshold, said, unsaid) => {
        txHookTestState.terminalDone = { txHash: '0xdeadbeefcafe', blockHash: '0xblockabc' };
        const base = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation(async (action: string, payload?: unknown) => {
            if (action === 'estimate_multisig_fee') return { estimatedFeeRao: '1' };
            return action === 'start_multisig_operation' ? { operationId: 'op' } : base(action, payload);
        });
        const multisig = {
            ...makeAccount(ADDR_CONTROLLER_2, 'Treasury'),
            signer: { kind: KIND.multisig, threshold, signatories: [ADDR_SIGNATORY] },
        } as VaultAccountPublicInfo;
        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState(
            [makePureProxyAccount(ADDR_PURE, 'My Pure Proxy'), makeLedgerAccount(ADDR_SIGNATORY, 'Alice'), multisig],
            [makePureProxyRel(ADDR_PURE, ADDR_CONTROLLER_2, { proxyType: 'Any', verified: true })],
            [metaEntry(ADDR_PURE, makePureProxyMeta())],
        );
        render(<PureProxyDetails />);
        fireEvent.click(screen.getByTestId('context-menu-toggle'));
        fireEvent.click(screen.getByText('Destroy Pure Proxy'));
        const destroy = () => within(screen.getByTestId('bottom-sheet')).getByText('Destroy Pure Proxy');
        await waitFor(() => expect(destroy().closest('button')?.disabled).toBe(false));
        fireEvent.click(destroy());
        await waitFor(() => expect(screen.getAllByText(said).length).toBeGreaterThan(0));
        expect(screen.queryByText(unsaid)).toBeNull();
    });
});

describe('PureProxyDetails — revocation by one of two controllers', () => {
    it('stays revoked once the multisig left manages the Pure Proxy', async () => {
        txHookTestState.terminalDone = { txHash: '0xdeadbeefcafe', blockHash: '0xblockabc' };
        const base = sendMessageMock.getMockImplementation()!;
        sendMessageMock.mockImplementation(async (action: string, payload?: unknown) => {
            if (/^estimate/.test(action)) return { estimatedFeeRao: '1' };
            return action === 'revoke_pure_proxy_types_onchain' ? { operationId: 'op' } : base(action, payload);
        });
        const multisig = {
            ...makeAccount(ADDR_CONTROLLER_2, 'Treasury'),
            signer: { kind: KIND.multisig, threshold: 2, signatories: [ADDR_SIGNATORY] },
        } as VaultAccountPublicInfo;
        const accounts = [
            makePureProxyAccount(ADDR_PURE, 'My Pure Proxy'),
            makeLedgerAccount(ADDR_CONTROLLER, 'Alice'),
            multisig,
        ];
        const ofAlice = makePureProxyRel(ADDR_PURE, ADDR_CONTROLLER, { id: 'r1', proxyType: 'Any', verified: true });
        const ofMultisig = makePureProxyRel(ADDR_PURE, ADDR_CONTROLLER_2, {
            id: 'r2',
            proxyType: 'Any',
            delay: 7200,
            verified: true,
        });
        const meta = [metaEntry(ADDR_PURE, makePureProxyMeta())];
        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState(accounts, [ofAlice, ofMultisig], meta);
        render(<PureProxyDetails />);
        fireEvent.click(document.querySelectorAll('.controller-card')[0]);
        fireEvent.click(screen.getByText('Revoke (1)'));
        fireEvent.click(within(screen.getByTestId('bottom-sheet')).getByText('Revoke'));
        await screen.findByText('Proxy type(s) revoked');
        walletState.value = makeState(accounts, [ofMultisig], meta);
        await waitFor(() => expect(screen.getByText('Proxy type(s) revoked')).toBeDefined());
        expect(screen.queryByText('Operation submitted')).toBeNull();
        expect(screen.queryByText('Revocation announced')).toBeNull();
        expect(screen.queryByText('View pending operations')).toBeNull();
    });
});

describe('PureProxyDetails — result completion', () => {
    /** Drive a destroy through to the result screen showing both hashes. */
    async function renderDestroyResult() {
        txHookTestState.terminalDone = { txHash: '0xdeadbeefcafe', blockHash: '0xblockabc' };
        const meta = makePureProxyMeta();
        const pureProxy = makePureProxyAccount(ADDR_PURE, 'My Pure Proxy');
        const controller = makeLedgerAccount(ADDR_CONTROLLER, 'Ledger Ctrl');
        const state = makeState(
            [pureProxy, controller],
            [makePureProxyRel(ADDR_PURE, ADDR_CONTROLLER, { proxyType: 'Any', verified: true })],
            [metaEntry(ADDR_PURE, meta)],
        );

        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = state;
        render(<PureProxyDetails />);

        fireEvent.click(screen.getByTestId('context-menu-toggle'));
        fireEvent.click(screen.getByText('Destroy Pure Proxy'));
        await waitFor(() => {
            expect(screen.getByTestId('bottom-sheet').getAttribute('data-title')).toBe('Destroy Pure Proxy');
        });
        fireEvent.click(within(screen.getByTestId('bottom-sheet')).getByText('Destroy Pure Proxy'));
        await waitFor(() => {
            expect(screen.getByText('Pure Proxy destroyed')).toBeDefined();
        });

        return { state, controller };
    }

    /** Hold `get_state` open so assertions can run while the refresh is still pending. */
    function deferGetState() {
        const base = sendMessageMock.getMockImplementation()!;
        let release!: (state: PopupState) => void;
        const pending = new Promise<PopupState>((resolve) => {
            release = resolve;
        });
        sendMessageMock.mockImplementation(async (action: string, payload?: unknown) =>
            action === 'get_state' ? pending : base(action, payload),
        );
        return release;
    }

    it('keeps the transaction hashes visible while the post-operation refresh is pending', async () => {
        const { controller } = await renderDestroyResult();
        const release = deferGetState();

        fireEvent.click(screen.getByText('Done'));
        // Flush the click handler up to its first await; `get_state` stays pending.
        await Promise.resolve();

        const hashRows = screen.getAllByTestId('tx-hash-row');
        expect(hashRows.some((row) => row.textContent?.includes('0xdeadbeefcafe'))).toBe(true);
        expect(hashRows.some((row) => row.textContent?.includes('0xblockabc'))).toBe(true);

        release(makeState([controller]));

        await waitFor(() => {
            expect(switchTabMock).toHaveBeenCalledWith('home');
        });
        expect(selectAccountMock).toHaveBeenCalledWith(controller.address);
    });

    it('leads nowhere once the result has been left', async () => {
        const { controller } = await renderDestroyResult();
        const release = deferGetState();
        fireEvent.click(screen.getByText('Done'));
        cleanup();
        release(makeState([controller]));
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(switchTabMock).not.toHaveBeenCalled();
        expect(selectAccountMock).not.toHaveBeenCalled();
    });

    it('returns to the details view when the pure proxy is still present after the refresh', async () => {
        const { state } = await renderDestroyResult();
        const release = deferGetState();

        fireEvent.click(screen.getByText('Done'));
        release(state);

        await waitFor(() => {
            expect(screen.queryByTestId('op-result')).toBeNull();
        });
        expect(screen.queryAllByTestId('tx-hash-row').length).toBe(0);
        expect(screen.getByText('My Pure Proxy')).toBeDefined();
    });
});

describe('PureProxyDetails — Selection & Revoke footer', () => {
    it('renders selectable controller cards with checkboxes', () => {
        const meta = makePureProxyMeta();
        const pureProxy = makePureProxyAccount(ADDR_PURE, 'My Pure Proxy');
        const controller = makeAccount(ADDR_CONTROLLER, 'Controller');

        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState(
            [pureProxy, controller],
            [
                makePureProxyRel(ADDR_PURE, ADDR_CONTROLLER, { id: 'r1', proxyType: 'Any', verified: true }),
                makePureProxyRel(ADDR_PURE, ADDR_CONTROLLER, { id: 'r2', proxyType: 'Staking', verified: true }),
            ],
            [metaEntry(ADDR_PURE, meta)],
        );
        render(<PureProxyDetails />);

        const checkboxes = screen.getAllByTestId('checkbox');
        expect(checkboxes.length).toBe(2);
        expect(screen.getByText('Revoke (0)')).toBeDefined();
    });

    it('updates Revoke count when a card is clicked', () => {
        const meta = makePureProxyMeta();
        const pureProxy = makePureProxyAccount(ADDR_PURE, 'My Pure Proxy');
        const controller = makeAccount(ADDR_CONTROLLER, 'Controller');

        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState(
            [pureProxy, controller],
            [
                makePureProxyRel(ADDR_PURE, ADDR_CONTROLLER, { id: 'r1', proxyType: 'Any', verified: true }),
                makePureProxyRel(ADDR_PURE, ADDR_CONTROLLER, { id: 'r2', proxyType: 'Staking', verified: true }),
            ],
            [metaEntry(ADDR_PURE, meta)],
        );
        render(<PureProxyDetails />);

        const cards = document.querySelectorAll('.controller-card');
        expect(cards.length).toBe(2);

        fireEvent.click(cards[0]);
        expect(screen.getByText('Revoke (1)')).toBeDefined();
    });

    it('Revoke opens BottomSheet for on-chain confirmation', () => {
        const meta = makePureProxyMeta();
        const pureProxy = makePureProxyAccount(ADDR_PURE, 'My Pure Proxy');
        const controller = makeAccount(ADDR_CONTROLLER, 'Controller');

        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState(
            [pureProxy, controller],
            [makePureProxyRel(ADDR_PURE, ADDR_CONTROLLER, { id: 'r1', proxyType: 'Any', verified: true })],
            [metaEntry(ADDR_PURE, meta)],
        );
        render(<PureProxyDetails />);

        const cards = document.querySelectorAll('.controller-card');
        fireEvent.click(cards[0]);

        const revokeBtn = screen.getByText('Revoke (1)');
        fireEvent.click(revokeBtn);

        const sheet = screen.getByTestId('bottom-sheet');
        expect(sheet.getAttribute('data-title')).toBe('Revoke proxy types on-chain');
    });
});

describe('PureProxyDetails — Add Type navigation', () => {
    it('clicking Add Proxy Type navigates to pure-proxy-add-type screen', () => {
        const meta = makePureProxyMeta();
        const pureProxy = makePureProxyAccount(ADDR_PURE, 'My Pure Proxy');
        const controller = makeAccount(ADDR_CONTROLLER, 'Controller');

        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState(
            [pureProxy, controller],
            [makePureProxyRel(ADDR_PURE, ADDR_CONTROLLER, { id: 'r1', proxyType: 'Any', verified: true })],
            [metaEntry(ADDR_PURE, meta)],
        );
        render(<PureProxyDetails />);

        fireEvent.click(screen.getByTestId('context-menu-toggle'));
        fireEvent.click(screen.getByText('Add proxy type'));

        expect(pushMock).toHaveBeenCalledWith('pure-proxy-add-type');
    });
});

describe('PureProxyDetails — Controller card navigation', () => {
    it('clicking controller name navigates to the controller detail screen', () => {
        const meta = makePureProxyMeta();
        const pureProxy = makePureProxyAccount(ADDR_PURE, 'My Pure Proxy');
        const controller = makeAccount(ADDR_CONTROLLER, 'Controller');

        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState(
            [pureProxy, controller],
            [makePureProxyRel(ADDR_PURE, ADDR_CONTROLLER, { id: 'r1', proxyType: 'Any', verified: true })],
            [metaEntry(ADDR_PURE, meta)],
        );
        render(<PureProxyDetails />);

        const nameEl = screen.getByText('Controller');
        const accountLink = nameEl.closest('.account-link') as HTMLButtonElement;
        expect(accountLink).toBeDefined();
        fireEvent.click(accountLink);

        expect(switchTabMock).toHaveBeenCalledWith('home');
    });

    it('selection still toggles when clicking outside the name area', () => {
        const meta = makePureProxyMeta();
        const pureProxy = makePureProxyAccount(ADDR_PURE, 'My Pure Proxy');
        const controller = makeAccount(ADDR_CONTROLLER, 'Controller');

        selectedProxyDetailId.value = ADDR_PURE;
        walletState.value = makeState(
            [pureProxy, controller],
            [makePureProxyRel(ADDR_PURE, ADDR_CONTROLLER, { id: 'r1', proxyType: 'Any', verified: true })],
            [metaEntry(ADDR_PURE, meta)],
        );
        render(<PureProxyDetails />);

        const card = document.querySelector('.controller-card')!;
        fireEvent.click(card);

        expect(screen.getByText('Revoke (1)')).toBeDefined();
    });
});
