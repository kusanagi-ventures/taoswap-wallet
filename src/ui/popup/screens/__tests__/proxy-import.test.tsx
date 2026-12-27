/**
 * Unit tests for ProxyImport (proxy-import.test.tsx).
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_STAKING_PREFERENCES } from '../../../../shared/staking-preferences';

vi.mock('@polkadot/util-crypto', () => ({
    decodeAddress: () => new Uint8Array(32).fill(0x42),
    encodeAddress: (_bytes: Uint8Array, _prefix?: number) => '5Fxune7f71ZbpP2FoY3mhYcmM596Erhv1gRue4nsPwkxMR4n',
}));

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { ProxyImport } from '../ProxyImport';
import { walletState, selectedProxyDetailId, proxyImportLockedMode } from '../../../lib/store';
import { KIND, type PopupState, type VaultAccountPublicInfo } from '../../../../shared/types';
import { DEFAULT_NETWORK, DEFAULT_AUTO_LOCK_MINUTES } from '../../../../shared/constants';
import { initLanguage } from '../../../../i18n';

/** Valid SS58 fixtures (see domain/__tests__/pure-proxy.test.ts for pure address). */
const ADDR_DELEGATE = '5Fxune7f71ZbpP2FoY3mhYcmM596Erhv1gRue4nsPwkxMR4n';
const ADDR_REAL = '5FxP1CGMfQdetov1bgdmBiSPEe58LvpGfevEFyC6r54pQLVu';
/** Any valid-format SS58; normalize uses mocked decode/encode in tests. */
const ADDR_PURE_INPUT = '5Fxune7f71ZbpP2FoY3mhYcmM596Erhv1gRue4nsPwkxMR4n';

const { sendMessageMock, popMock, swapMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
    popMock: vi.fn(),
    swapMock: vi.fn(),
}));

vi.mock('../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../lib/navigate', async (importOriginal) => {
    const mod = await importOriginal<typeof import('../../../lib/navigate')>();
    return {
        ...mod,
        pop: (...args: unknown[]) => popMock(...args),
        swap: (...args: unknown[]) => swapMock(...args),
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

vi.mock('../../../components/BottomSheet', () => ({
    BottomSheet: ({ open, children, title }: { open: boolean; children: any; title: string }) =>
        open ? (
            <div data-testid="bottom-sheet" data-title={title}>
                {children}
            </div>
        ) : null,
}));

vi.mock('../../../components/AlertSheet', () => ({
    AlertSheet: ({ open, title, description }: { open: boolean; title: string; description?: string }) =>
        open ? (
            <div data-testid="alert-sheet" data-title={title}>
                {description}
            </div>
        ) : null,
}));

vi.mock('../../../components/ErrorSheet', () => ({
    ErrorSheet: ({ error }: { error: string }) => (error ? <div data-testid="error-sheet">{error}</div> : null),
}));

vi.mock('../../../components/SegmentedControl', () => ({
    SegmentedControl: ({
        options,
        value,
        onChange,
    }: {
        options: readonly { value: string; label: string }[];
        value: string;
        onChange: (v: string) => void;
    }) => (
        <div data-testid="segmented">
            {options.map((o) => (
                <button
                    key={o.value}
                    type="button"
                    data-testid={`mode-${o.value}`}
                    class={value === o.value ? 'active' : ''}
                    onClick={() => onChange(o.value)}
                >
                    {o.label}
                </button>
            ))}
        </div>
    ),
}));

vi.mock('../../../components/BalanceSpinner', () => ({
    BalanceSpinner: () => <span data-testid="balance-spinner">…</span>,
}));

vi.mock('../../../components/ui', () => ({
    Button: ({ children, onClick, disabled }: { children: any; onClick?: () => void; disabled?: boolean }) => (
        <button type="button" data-testid="ui-button" onClick={onClick} disabled={disabled}>
            {children}
        </button>
    ),
    Badge: ({ children }: { children: any }) => <span data-testid="badge">{children}</span>,
    Identicon: () => <span data-testid="identicon" />,
    Input: ({ label, placeholder, value, onInput, suffix }: any) => (
        <label>
            {label && <span>{label}</span>}
            <input
                data-testid={label ? `input-${String(label).slice(0, 12)}` : 'input'}
                placeholder={placeholder}
                value={value}
                onInput={onInput}
            />
            {suffix}
        </label>
    ),
    Checkbox: ({ checked }: { checked: boolean }) => (
        <input data-testid="checkbox" type="checkbox" readOnly checked={checked} />
    ),
    AccountListItem: ({ account, onClick }: { account: VaultAccountPublicInfo; onClick?: () => void }) => (
        <button type="button" data-testid={`account-item-${account.address}`} onClick={onClick}>
            {account.label}
        </button>
    ),
}));

vi.mock('../../../components/AddressPickerButton', () => ({
    AddressPickerButton: () => <span data-testid="address-picker-btn" />,
}));

vi.mock('../../../components/AddressField', () => ({
    AddressField: ({ value, onInput, onReset, error, label, children }: any) => (
        <div data-testid="address-field">
            {label && <span>{label}</span>}
            <input
                data-testid={label === 'Spawner Address' ? 'spawner-address-input' : 'pure-address-input'}
                value={value}
                onInput={(e: any) => onInput(e.target.value)}
            />
            {onReset && (
                <button type="button" data-testid="address-reset" onClick={onReset}>
                    reset
                </button>
            )}
            {error && <span data-testid="address-error">{error}</span>}
            {children}
        </div>
    ),
}));

function makeAccount(addr: string, label: string): VaultAccountPublicInfo {
    return {
        id: `id_${addr.slice(-6)}`,
        label,
        address: addr,
        createdAt: '2024-01-01T00:00:00.000Z',
        signer: { kind: KIND.software },
    };
}

function makeState(accounts: VaultAccountPublicInfo[]): PopupState {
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
        proxyRelationships: [],
        pendingAnnouncements: [],
        pureProxyMetas: [],
        taoPriceInFiat: null,
        fiatCurrency: 'usd',
        stakingPreferences: DEFAULT_STAKING_PREFERENCES,
        minStakeRao: null,
    };
}

function makePureProxyAccount(addr: string, label: string): VaultAccountPublicInfo {
    return { ...makeAccount(addr, label), signer: { kind: KIND.pure_proxy } };
}

describe('ProxyImport', () => {
    beforeAll(async () => {
        await initLanguage();
    });

    beforeEach(() => {
        sendMessageMock.mockReset();
        popMock.mockReset();
        swapMock.mockReset();
        selectedProxyDetailId.value = '';
        proxyImportLockedMode.value = null;
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'get_account_balances') return Promise.resolve({});
            return Promise.resolve({});
        });
        walletState.value = makeState([makeAccount(ADDR_DELEGATE, 'Delegate'), makeAccount(ADDR_REAL, 'Real')]);
    });

    afterEach(cleanup);

    it('renders Import Proxy title and mode segments', () => {
        render(<ProxyImport />);
        expect(screen.getByText('Import Proxy')).toBeTruthy();
        expect(screen.getByTestId('mode-proxy')).toBeTruthy();
        expect(screen.getByTestId('mode-pure')).toBeTruthy();
    });

    it('switches to pure mode and shows Pure Proxy Address section', () => {
        render(<ProxyImport />);
        fireEvent.click(screen.getByTestId('mode-pure'));
        expect(screen.getByText('Pure Proxy Address')).toBeTruthy();
    });

    it('proxy mode: search calls query_chain_proxies with delegate and real address', async () => {
        sendMessageMock.mockImplementation(
            (action: string, payload?: { delegateAddress?: string; realAddress?: string }) => {
                if (action === 'get_account_balances') {
                    return Promise.resolve({ [ADDR_DELEGATE]: '10000000000', [ADDR_REAL]: '5000000000' });
                }
                if (action === 'query_chain_proxies') {
                    return Promise.resolve({ proxies: [{ delegate: ADDR_DELEGATE, proxyType: 'Any', delay: 0 }] });
                }
                return Promise.resolve({});
            },
        );

        render(<ProxyImport />);

        fireEvent.click(screen.getByText('Select from accounts…').closest('button')!);
        await waitFor(() => expect(screen.getByTestId('bottom-sheet')).toBeTruthy());
        fireEvent.click(screen.getByTestId(`account-item-${ADDR_DELEGATE}`));

        const realInput = screen.getAllByRole('textbox').find((el) => (el as HTMLInputElement).placeholder === '5...');
        expect(realInput).toBeTruthy();
        fireEvent.input(realInput!, { target: { value: ADDR_REAL } });

        const searchButtons = screen
            .getAllByTestId('ui-button')
            .filter((b) => b.textContent?.includes('Search On-Chain'));
        fireEvent.click(searchButtons[searchButtons.length - 1]);

        await waitFor(() => {
            expect(sendMessageMock).toHaveBeenCalledWith(
                'query_chain_proxies',
                expect.objectContaining({
                    delegateAddress: ADDR_DELEGATE,
                    realAddress: ADDR_REAL,
                }),
            );
        });
    });

    it.each([
        ['leads to the details of the proxy', false],
        ['leads nowhere once its screen is left', true],
    ])('proxy mode: an import %s', async (_end, isLeft) => {
        let endCheck!: () => void;
        const check = new Promise<void>((resolve) => (endCheck = resolve));
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'get_account_balances') {
                return Promise.resolve({ [ADDR_DELEGATE]: '10000000000', [ADDR_REAL]: '5000000000' });
            }
            if (action === 'query_chain_proxies') {
                return Promise.resolve({ proxies: [{ delegate: ADDR_DELEGATE, proxyType: 'Any', delay: 0 }] });
            }
            if (action === 'add_proxy_relationship') {
                return Promise.resolve(walletState.value);
            }
            if (action === 'verify_proxy_relationships') {
                return check.then(() => walletState.value);
            }
            return Promise.resolve({});
        });

        const { unmount } = render(<ProxyImport />);

        fireEvent.click(screen.getByText('Select from accounts…').closest('button')!);
        await waitFor(() => expect(screen.getByTestId('bottom-sheet')).toBeTruthy());
        fireEvent.click(screen.getByTestId(`account-item-${ADDR_DELEGATE}`));

        const realInput = screen.getAllByRole('textbox').find((el) => (el as HTMLInputElement).placeholder === '5...');
        fireEvent.input(realInput!, { target: { value: ADDR_REAL } });

        const searchButtons = screen
            .getAllByTestId('ui-button')
            .filter((b) => b.textContent?.includes('Search On-Chain'));
        fireEvent.click(searchButtons[searchButtons.length - 1]);

        await waitFor(() => expect(screen.getByText(/Found 1 proxy relationship/)).toBeTruthy());

        const typeRow = screen.getByText('Type: Any').closest('button');
        expect(typeRow).toBeTruthy();
        fireEvent.click(typeRow!);

        const importBtn = screen
            .getAllByTestId('ui-button')
            .find((b) => b.textContent?.includes('Import 1 Proxy Type'));
        expect(importBtn).toBeTruthy();
        fireEvent.click(importBtn!);

        await waitFor(() => {
            expect(sendMessageMock).toHaveBeenCalledWith(
                'add_proxy_relationship',
                expect.objectContaining({
                    delegateAddress: ADDR_DELEGATE,
                    realAddress: ADDR_REAL,
                    proxyType: 'Any',
                    delay: 0,
                }),
            );
            expect(sendMessageMock).toHaveBeenCalledWith('verify_proxy_relationships');
        });
        if (isLeft) unmount();
        endCheck();
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(swapMock.mock.calls).toEqual(isLeft ? [] : [['proxy-details']]);
    });

    it('proxy mode: calls pop() when real account is not in wallet', async () => {
        walletState.value = makeState([makeAccount(ADDR_DELEGATE, 'Delegate')]);
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'get_account_balances') {
                return Promise.resolve({ [ADDR_DELEGATE]: '10000000000' });
            }
            if (action === 'query_chain_proxies') {
                return Promise.resolve({ proxies: [{ delegate: ADDR_DELEGATE, proxyType: 'Any', delay: 0 }] });
            }
            if (action === 'add_proxy_relationship') {
                return Promise.resolve(walletState.value);
            }
            if (action === 'verify_proxy_relationships') {
                return Promise.resolve(walletState.value);
            }
            return Promise.resolve({});
        });

        render(<ProxyImport />);

        fireEvent.click(screen.getByText('Select from accounts…').closest('button')!);
        await waitFor(() => expect(screen.getByTestId('bottom-sheet')).toBeTruthy());
        fireEvent.click(screen.getByTestId(`account-item-${ADDR_DELEGATE}`));

        const realInput = screen.getAllByRole('textbox').find((el) => (el as HTMLInputElement).placeholder === '5...');
        fireEvent.input(realInput!, { target: { value: ADDR_REAL } });

        const searchButtons = screen
            .getAllByTestId('ui-button')
            .filter((b) => b.textContent?.includes('Search On-Chain'));
        fireEvent.click(searchButtons[searchButtons.length - 1]);

        await waitFor(() => expect(screen.getByText(/Found 1 proxy relationship/)).toBeTruthy());

        const typeRow = screen.getByText('Type: Any').closest('button');
        fireEvent.click(typeRow!);

        const importBtn = screen
            .getAllByTestId('ui-button')
            .find((b) => b.textContent?.includes('Import 1 Proxy Type'));
        fireEvent.click(importBtn!);

        await waitFor(() => {
            expect(popMock).toHaveBeenCalled();
            expect(swapMock).not.toHaveBeenCalled();
        });
    });

    it('pure mode: search uses realAddress only', async () => {
        walletState.value = makeState([makeAccount(ADDR_REAL, 'Real')]);
        sendMessageMock.mockImplementation((action: string, payload?: { realAddress?: string }) => {
            if (action === 'get_account_balances') return Promise.resolve({});
            if (action === 'query_chain_proxies' && payload?.realAddress) {
                return Promise.resolve({
                    proxies: [{ delegate: ADDR_DELEGATE, proxyType: 'Any', delay: 0 }],
                });
            }
            return Promise.resolve({ proxies: [] });
        });

        render(<ProxyImport />);
        fireEvent.click(screen.getByTestId('mode-pure'));

        const pureInput = screen.getByTestId('pure-address-input');
        fireEvent.input(pureInput, { target: { value: ADDR_PURE_INPUT } });

        const searchButtons = screen
            .getAllByTestId('ui-button')
            .filter((b) => b.textContent?.includes('Search On-Chain'));
        fireEvent.click(searchButtons[searchButtons.length - 1]);

        await waitFor(() => {
            expect(sendMessageMock).toHaveBeenCalledWith('query_chain_proxies', { realAddress: ADDR_PURE_INPUT });
        });
    });

    it('pure mode: shows Verify Metadata after search and controller selection', async () => {
        walletState.value = makeState([makeAccount(ADDR_REAL, 'Real')]);
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'get_account_balances') return Promise.resolve({});
            if (action === 'query_chain_proxies') {
                return Promise.resolve({
                    proxies: [{ delegate: ADDR_REAL, proxyType: 'Any', delay: 0 }],
                });
            }
            return Promise.resolve({});
        });

        render(<ProxyImport />);
        fireEvent.click(screen.getByTestId('mode-pure'));

        fireEvent.input(screen.getByTestId('pure-address-input'), { target: { value: ADDR_PURE_INPUT } });

        const searchButtons = screen
            .getAllByTestId('ui-button')
            .filter((b) => b.textContent?.includes('Search On-Chain'));
        fireEvent.click(searchButtons[searchButtons.length - 1]);

        await waitFor(() => expect(screen.getByText(/Found 1 controller/)).toBeTruthy());

        fireEvent.click(document.querySelectorAll('.controller-card')[0] as HTMLButtonElement);

        expect(screen.getByText('Verify Metadata')).toBeTruthy();
    });

    it('pure mode: blocks search when address is already imported as pure proxy', () => {
        walletState.value = makeState([makePureProxyAccount(ADDR_DELEGATE, 'My Pure')]);

        render(<ProxyImport />);
        fireEvent.click(screen.getByTestId('mode-pure'));

        fireEvent.input(screen.getByTestId('pure-address-input'), { target: { value: ADDR_PURE_INPUT } });

        const errorEl = screen.getByTestId('address-error');
        expect(errorEl.textContent).toBe('This Pure Proxy is already imported');

        const searchButtons = screen
            .getAllByTestId('ui-button')
            .filter((b) => b.textContent?.includes('Search On-Chain'));
        expect(searchButtons[searchButtons.length - 1].hasAttribute('disabled')).toBe(true);
    });

    it('pure mode: blocks search when address exists as regular account', () => {
        render(<ProxyImport />);
        fireEvent.click(screen.getByTestId('mode-pure'));

        fireEvent.input(screen.getByTestId('pure-address-input'), { target: { value: ADDR_PURE_INPUT } });

        const errorEl = screen.getByTestId('address-error');
        expect(errorEl.textContent).toContain('already exists');

        const searchButtons = screen
            .getAllByTestId('ui-button')
            .filter((b) => b.textContent?.includes('Search On-Chain'));
        expect(searchButtons[searchButtons.length - 1].hasAttribute('disabled')).toBe(true);
    });

    it('proxy mode: allows multisig account as real address (no error displayed)', async () => {
        const ADDR_MS = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy';
        const msAccount: VaultAccountPublicInfo = {
            id: 'ms1',
            label: 'Multisig',
            address: ADDR_MS,
            createdAt: '2024-01-01T00:00:00.000Z',
            signer: { kind: KIND.multisig, signatories: [ADDR_DELEGATE], threshold: 2 },
        };
        walletState.value = makeState([makeAccount(ADDR_DELEGATE, 'Delegate'), msAccount]);

        render(<ProxyImport />);

        fireEvent.click(screen.getByText('Select from accounts…').closest('button')!);
        await waitFor(() => expect(screen.getByTestId('bottom-sheet')).toBeTruthy());
        fireEvent.click(screen.getByTestId(`account-item-${ADDR_DELEGATE}`));

        const realInput = screen.getAllByRole('textbox').find((el) => (el as HTMLInputElement).placeholder === '5...');
        expect(realInput).toBeTruthy();
        fireEvent.input(realInput!, { target: { value: ADDR_MS } });

        expect(screen.queryByText('Multisig accounts cannot be used as real account')).toBeNull();

        const searchButtons = screen
            .getAllByTestId('ui-button')
            .filter((b) => b.textContent?.includes('Search On-Chain'));
        expect(searchButtons[searchButtons.length - 1].hasAttribute('disabled')).toBe(false);
    });

    it('proxy mode: still shows error for realSameAsDelegate', async () => {
        render(<ProxyImport />);

        fireEvent.click(screen.getByText('Select from accounts…').closest('button')!);
        await waitFor(() => expect(screen.getByTestId('bottom-sheet')).toBeTruthy());
        fireEvent.click(screen.getByTestId(`account-item-${ADDR_DELEGATE}`));

        const realInput = screen.getAllByRole('textbox').find((el) => (el as HTMLInputElement).placeholder === '5...');
        fireEvent.input(realInput!, { target: { value: ADDR_DELEGATE } });

        expect(screen.getByText('Delegate and real account cannot be the same')).toBeTruthy();
    });

    it('hides mode segments when proxyImportLockedMode is set', () => {
        proxyImportLockedMode.value = 'pure';
        render(<ProxyImport />);

        expect(proxyImportLockedMode.value).toBeNull();
        expect(screen.queryByTestId('segmented')).toBeNull();
        expect(screen.getByText('Pure Proxy Address')).toBeTruthy();
    });

    it('shows mode segments by default when proxyImportLockedMode is null', () => {
        render(<ProxyImport />);
        expect(screen.getByTestId('segmented')).toBeTruthy();
    });
});
