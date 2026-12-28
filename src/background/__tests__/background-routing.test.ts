/**
 * Unit tests for background-routing (src/background/__tests__/background-routing.test.ts).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    DEV_MODE_ALARM_NAME,
    DEV_MODE_NETWORK_SWITCH_ALARM_NAME,
    PENDING_RECONCILE_ALARM_NAME,
    LEGACY_ANNOUNCEMENT_CHECK_ALARM_NAME,
    POPUP_UI_PATH,
} from '../../shared/constants';
import {
    ORDER_CHANGED_ERROR,
    ORDER_DROPPED_ERROR,
    REVIEW_CHANGED_ERROR,
    SILENT_NETWORK_ERROR,
    WALLET_LOCKED_ERROR,
} from '../../shared/tx-messages';
import { sessionChanged } from '../signing/session';

type MessageHandler = (
    message: unknown,
    sender: Record<string, unknown>,
    sendResponse: (response: unknown) => void,
) => boolean | void;

const onMessageListeners: MessageHandler[] = [];
const onInstalledListeners: (() => void)[] = [];
const onStartupListeners: (() => void)[] = [];
const onAlarmListeners: ((alarm: { name: string }) => void)[] = [];
const onWindowRemovedListeners: ((windowId: number) => void)[] = [];
const onTabRemovedListeners: ((tabId: number) => void)[] = [];

const controllerMock = {
    init: vi.fn(async () => undefined),
    startStateBroadcast: vi.fn(() => undefined),
    ensureProxyFilterData: vi.fn(async () => undefined),
    getPopupState: vi.fn(() => ({
        hasVault: true,
        isLocked: false,
        accounts: [],
        network: { name: 'Latent', rpcEndpoint: 'wss://x', genesisHash: '0x', chainId: 'x' },
        autoLockMinutes: 15,
        permissions: [],
        pendingRequests: [],
    })),
    pageRpc: vi.fn(async () => ({ status: 'approved', result: [] })),
    addMultisigAccount: vi.fn(async () => ({
        hasVault: true,
        isLocked: false,
        accounts: [],
        network: { name: 'Latent', rpcEndpoint: 'wss://x', genesisHash: '0x', chainId: 'x' },
        autoLockMinutes: 15,
        permissions: [],
        pendingRequests: [],
    })),
    importKeyJson: vi.fn(),
    deriveMultisigPreview: vi.fn(() => ({ address: '5MultisigPreview' })),
    assertShownNetwork: vi.fn(),
    isOrderUnderWay: vi.fn(() => true),
    startMultisigOperation: vi.fn(async () => ({ operationId: 'txop_1' })),
    approveMultisigOperation: vi.fn(async () => ({ operationId: 'txop_2' })),
    cancelMultisigOperation: vi.fn(async () => ({ operationId: 'txop_3' })),
    estimateMultisigFee: vi.fn(async () => ({ estimatedFeeRao: '1000' })),
    addWatchOnlyAccount: vi.fn(async () => ({
        hasVault: true,
        isLocked: false,
        accounts: [],
        network: { name: 'Latent', rpcEndpoint: 'wss://x', genesisHash: '0x', chainId: 'x' },
        autoLockMinutes: 15,
        permissions: [],
        pendingRequests: [],
    })),
    togglePinAccount: vi.fn(async () => ({
        hasVault: true,
        isLocked: false,
        accounts: [],
        network: { name: 'Latent', rpcEndpoint: 'wss://x', genesisHash: '0x', chainId: 'x' },
        autoLockMinutes: 15,
        permissions: [],
        pendingRequests: [],
    })),
    vault: {
        touchActivity: vi.fn(async () => undefined),
        touchActivityAfterCommit: vi.fn(async () => undefined),
    },
    exportAccountTransfer: vi.fn(async () => ({
        envelope: { format: 'taoapp-account-transfer' },
        code: '0123456789012345',
    })),
    decodeCallData: vi.fn(async () => ({
        section: 'balances',
        method: 'transferKeepAlive',
        args: [{ name: 'dest', value: '5abc' }],
    })),
    refreshTaoPrice: vi.fn(),
    handleAutoLockAlarm: vi.fn(async () => undefined),
    handlePendingReconcileAlarm: vi.fn(async () => undefined),
    handleDevModeAlarm: vi.fn(async () => undefined),
    handleDevModeNetworkSwitchAlarm: vi.fn(async () => undefined),
    handleApprovalWindowClosed: vi.fn(async () => undefined),
    requestLedgerDeviceAccess: vi.fn(async () => ({ authorized: true })),
    unlockPasskey: vi.fn(async () => undefined),
    updateOriginAccounts: vi.fn(async () => ({
        hasVault: true,
        isLocked: false,
        accounts: [],
        network: { name: 'Latent', rpcEndpoint: 'wss://x', genesisHash: '0x', chainId: 'x' },
        autoLockMinutes: 15,
        permissions: [],
        pendingRequests: [],
    })),
};

vi.mock('../controller', () => ({
    WalletController: vi.fn().mockImplementation(function WalletControllerMock() {
        return controllerMock;
    }),
}));

vi.mock('../polyfills', () => ({}));

vi.mock('../../platform/alarms', () => ({
    clearAlarm: vi.fn(async () => undefined),
    scheduleAlarm: vi.fn(async () => undefined),
}));

vi.mock('../../platform/browser', () => ({
    webext: {
        runtime: {
            id: 'ext-id',
            getURL: vi.fn((path: string) => `chrome-extension://ext-id/${path}`),
            onInstalled: {
                addListener: vi.fn((cb: () => void) => {
                    onInstalledListeners.push(cb);
                }),
            },
            onStartup: {
                addListener: vi.fn((cb: () => void) => {
                    onStartupListeners.push(cb);
                }),
            },
            onMessage: {
                addListener: vi.fn((cb: MessageHandler) => {
                    onMessageListeners.push(cb);
                }),
            },
        },
        alarms: {
            onAlarm: {
                addListener: vi.fn((cb: (alarm: { name: string }) => void) => {
                    onAlarmListeners.push(cb);
                }),
            },
        },
        windows: {
            update: vi.fn(async () => undefined),
            onRemoved: {
                addListener: vi.fn((cb: (windowId: number) => void) => {
                    onWindowRemovedListeners.push(cb);
                }),
            },
        },
        tabs: {
            query: vi.fn(async () => []),
            remove: vi.fn(async () => undefined),
            onRemoved: {
                addListener: vi.fn((cb: (tabId: number) => void) => {
                    onTabRemovedListeners.push(cb);
                }),
            },
        },
        action: {
            setPopup: vi.fn(async () => undefined),
            openPopup: vi.fn(async () => undefined),
        },
        sidePanel: {
            setOptions: vi.fn(async () => undefined),
            setPanelBehavior: vi.fn(async () => undefined),
            open: vi.fn(async () => undefined),
            close: vi.fn(async () => undefined),
        },
        storage: {
            local: {
                get: vi.fn(async () => ({})),
                set: vi.fn(async () => undefined),
            },
            session: {
                set: vi.fn(async () => undefined),
                get: vi.fn(async () => ({})),
                remove: vi.fn(async () => undefined),
            },
        },
    },
}));

async function loadMessageHandler(): Promise<MessageHandler> {
    onMessageListeners.length = 0;
    onInstalledListeners.length = 0;
    onStartupListeners.length = 0;
    onAlarmListeners.length = 0;
    onWindowRemovedListeners.length = 0;
    onTabRemovedListeners.length = 0;
    vi.resetModules();
    await import('../index');
    const handler = onMessageListeners[0];
    if (!handler) {
        throw new Error('runtime.onMessage listener not registered');
    }
    return handler;
}

async function callHandler(
    handler: MessageHandler,
    message: unknown,
    sender: Record<string, unknown>,
): Promise<unknown> {
    return new Promise<unknown>((resolve) => {
        handler(message, sender, resolve);
    });
}

describe('background routing and sender/message validation', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('registers the state-broadcast port listener synchronously on service worker load', async () => {
        await loadMessageHandler();
        expect(controllerMock.startStateBroadcast).toHaveBeenCalledTimes(1);
    });

    it('rejects invalid message shape', async () => {
        const handler = await loadMessageHandler();
        const res = await callHandler(handler, { foo: 'bar' }, { id: 'ext-id' });
        expect(res).toEqual({ ok: false, error: 'Invalid message.' });
    });

    it('does not process Ledger authorization before controller initialization completes', async () => {
        let finishInitialization!: () => void;
        controllerMock.init.mockImplementationOnce(
            () =>
                new Promise<undefined>((resolve) => {
                    finishInitialization = () => resolve(undefined);
                }),
        );
        const handler = await loadMessageHandler();

        const response = callHandler(handler, { type: 'ledger_device_authorized', transport: 'hid' }, { id: 'ext-id' });
        await Promise.resolve();

        expect(controllerMock.requestLedgerDeviceAccess).not.toHaveBeenCalled();

        finishInitialization();
        await expect(response).resolves.toEqual({ ok: true });
        expect(controllerMock.requestLedgerDeviceAccess).toHaveBeenCalledWith({
            transport: 'hid',
            selected: true,
        });
    });

    it('rejects popup sender when extension id mismatches', async () => {
        const handler = await loadMessageHandler();
        const res = await callHandler(
            handler,
            { channel: 'tao-wallet', scope: 'popup', action: 'get_state' },
            { id: 'evil-id', url: 'chrome-extension://evil/popup.html' },
        );

        expect(res).toEqual({ ok: false, error: 'Popup message rejected: untrusted sender.' });
    });

    it('sanitizes import_key_json failures at the popup ApiResponse boundary', async () => {
        const handler = await loadMessageHandler();
        const sentinel = {
            address: 'address-sentinel',
            encoded: 'encoded-sentinel',
            password: 'password-sentinel',
            secret: 'secret-sentinel',
            diagnostic: 'raw-library-diagnostic-sentinel',
        };
        const error = Object.assign(new Error('key_json_import:invalid_password'), {
            i18nKey: 'accounts:jsonImport.invalidPassword',
            rawDiagnostic: sentinel.diagnostic,
        });
        controllerMock.importKeyJson.mockRejectedValueOnce(error);

        const res = await callHandler(
            handler,
            {
                channel: 'tao-wallet',
                scope: 'popup',
                action: 'import_key_json',
                payload: {
                    encryptedJson: sentinel.encoded,
                    password: sentinel.password,
                    label: sentinel.address,
                },
            },
            { id: 'ext-id', url: 'chrome-extension://ext-id//ui/popup/index.html' },
        );

        const responseText = JSON.stringify(res);
        expect(responseText).toContain('accounts:jsonImport.invalidPassword');
        for (const value of Object.values(sentinel)) expect(responseText).not.toContain(value);
    });

    it('accepts trusted popup sender and routes get_state to controller', async () => {
        const handler = await loadMessageHandler();
        const res = await callHandler(
            handler,
            { channel: 'tao-wallet', scope: 'popup', action: 'get_state' },
            { id: 'ext-id', url: 'chrome-extension://ext-id//ui/popup/index.html' },
        );

        expect(controllerMock.refreshTaoPrice).toHaveBeenCalledTimes(1);
        expect(controllerMock.ensureProxyFilterData).toHaveBeenCalled();
        expect(controllerMock.getPopupState).toHaveBeenCalled();
        expect(res).toMatchObject({ ok: true });
    });

    it('opens the popup without waiting for a node that does not answer', async () => {
        const handler = await loadMessageHandler();
        controllerMock.ensureProxyFilterData.mockReturnValueOnce(new Promise(() => {}));
        const res = await callHandler(
            handler,
            { channel: 'tao-wallet', scope: 'popup', action: 'get_state' },
            { id: 'ext-id', url: 'chrome-extension://ext-id//ui/popup/index.html' },
        );
        expect(res).toMatchObject({ ok: true });
    });

    it('does not re-apply the stored mode over a switch back to the popup', async () => {
        const handler = await loadMessageHandler();
        const { webext } = await import('../../platform/browser');
        // Still stored as side panel: the message arriving is the one that changes it.
        webext.storage.local.get.mockResolvedValue({ ui_mode: 'sidepanel' });
        // A panel message carries no tab, so the background needs an active tab to find the window.
        webext.tabs.query.mockResolvedValue([{ windowId: 5 }]);
        const popupPaths: string[] = [];
        webext.action.setPopup.mockImplementation(async ({ popup }: { popup: string }) => {
            popupPaths.push(popup);
        });

        const res = await callHandler(
            handler,
            {
                channel: 'tao-wallet',
                scope: 'popup',
                action: 'set_ui_mode',
                payload: { mode: 'popup', handoffToPopup: true },
            },
            { id: 'ext-id', url: 'chrome-extension://ext-id//ui/sidepanel/index.html' },
        );

        expect(res).toMatchObject({ ok: true, data: { mode: 'popup' } });
        // A reconcile ahead of this handler would clear the popup path and leave nothing to show.
        expect(popupPaths).toEqual([POPUP_UI_PATH]);
        expect(webext.storage.local.set).toHaveBeenCalledWith({ ui_mode: 'popup' });
        // Panel first, popup second: closing the panel shifts focus and would shut the popup.
        expect(webext.sidePanel.close.mock.invocationCallOrder[0]).toBeLessThan(
            webext.action.openPopup.mock.invocationCallOrder[0],
        );
        // And focused in between, because Chrome refuses a popup on an inactive window.
        expect(webext.windows.update).toHaveBeenCalledWith(5, { focused: true });
        expect(webext.windows.update.mock.invocationCallOrder[0]).toBeLessThan(
            webext.action.openPopup.mock.invocationCallOrder[0],
        );

        // `clearAllMocks` between tests keeps implementations, so hand the shared stubs back.
        webext.storage.local.get.mockResolvedValue({});
        webext.tabs.query.mockResolvedValue([]);
    });

    it('stops a concurrent message from reconciling the mode a switch is replacing', async () => {
        const handler = await loadMessageHandler();
        const { webext } = await import('../../platform/browser');
        // Storage still says side panel, and a wallet screen keeps polling while the user switches.
        webext.storage.local.get.mockResolvedValue({ ui_mode: 'sidepanel' });
        const popupPaths: string[] = [];
        webext.action.setPopup.mockImplementation(async ({ popup }: { popup: string }) => {
            popupPaths.push(popup);
        });

        const sender = { id: 'ext-id', url: 'chrome-extension://ext-id//ui/sidepanel/index.html' };
        const [switched, polled] = await Promise.all([
            callHandler(
                handler,
                {
                    channel: 'tao-wallet',
                    scope: 'popup',
                    action: 'set_ui_mode',
                    payload: { mode: 'popup', handoffToPopup: true },
                },
                sender,
            ),
            callHandler(handler, { channel: 'tao-wallet', scope: 'popup', action: 'get_state' }, sender),
        ]);

        expect(switched).toMatchObject({ ok: true, data: { mode: 'popup' } });
        expect(polled).toMatchObject({ ok: true });
        // A `''` here is the poll wiping the popup path mid-switch — the cause of the flakiness.
        expect(popupPaths).toEqual([POPUP_UI_PATH]);

        // `clearAllMocks` between tests keeps implementations, so hand the shared stubs back.
        webext.storage.local.get.mockResolvedValue({});
        webext.tabs.query.mockResolvedValue([]);
    });

    it('keeps the routed popup path alive while another message reconciles the mode', async () => {
        const handler = await loadMessageHandler();
        const { webext } = await import('../../platform/browser');
        webext.storage.local.get.mockResolvedValue({ ui_mode: 'popup' });
        const popupPaths: string[] = [];
        webext.action.setPopup.mockImplementation(async ({ popup }: { popup: string }) => {
            popupPaths.push(popup);
        });
        webext.action.openPopup.mockImplementation(async () => {
            // What the icon points at when the popup actually opens is the whole contract here.
            popupPaths.push('OPEN');
        });

        const sender = { id: 'ext-id', url: 'chrome-extension://ext-id//ui/ledger-auth/index.html' };
        // Removing the auth tab is the await between setting the routed path and opening the popup.
        // Start a second message there and let it run: that is exactly where a reconcile would land.
        webext.tabs.remove.mockImplementation(async () => {
            void callHandler(handler, { channel: 'tao-wallet', scope: 'popup', action: 'get_state' }, sender);
            for (let flush = 0; flush < 20; flush += 1) await Promise.resolve();
        });

        await callHandler(
            handler,
            {
                channel: 'tao-wallet',
                scope: 'popup',
                action: 'return_to_popup_screen',
                payload: { screen: 'account-ledger' },
            },
            { ...sender, tab: { id: 9, windowId: 3 } },
        );

        // A reconcile landing mid-return would reset the path first and open the wallet on Home
        // instead of the account the user just authorised.
        expect(popupPaths.slice(0, 2)).toEqual([`${POPUP_UI_PATH}?screen=account-ledger`, 'OPEN']);

        // `clearAllMocks` between tests keeps implementations, so hand the shared stubs back.
        webext.storage.local.get.mockResolvedValue({});
        webext.tabs.remove.mockImplementation(async () => undefined);
    });

    it('closes an auth tab before opening the requested popup screen', async () => {
        const handler = await loadMessageHandler();
        const { webext } = await import('../../platform/browser');
        const calls: string[] = [];

        webext.tabs.remove.mockImplementation(async (tabId: number) => {
            calls.push(`remove:${tabId}`);
        });
        webext.action.setPopup.mockImplementation(async ({ popup }: { popup: string }) => {
            calls.push(`setPopup:${popup}`);
        });
        webext.action.openPopup.mockImplementation(async ({ windowId }: { windowId: number }) => {
            calls.push(`openPopup:${windowId}`);
        });

        const res = await callHandler(
            handler,
            {
                channel: 'tao-wallet',
                scope: 'popup',
                action: 'return_to_popup_screen',
                payload: { screen: 'account-ledger' },
            },
            {
                id: 'ext-id',
                url: 'chrome-extension://ext-id//ui/ledger-auth/index.html',
                tab: { id: 9, windowId: 3 },
            },
        );

        expect(res).toEqual({ ok: true });
        expect(calls).toEqual([
            `setPopup:${POPUP_UI_PATH}?screen=account-ledger`,
            'remove:9',
            'openPopup:3',
            `setPopup:${POPUP_UI_PATH}`,
        ]);
    });

    it('opens the side panel instead of a popup when side panel mode is active and the panel is closed', async () => {
        const handler = await loadMessageHandler();
        const { webext } = await import('../../platform/browser');
        const calls: string[] = [];
        webext.storage.local.get.mockResolvedValue({ ui_mode: 'sidepanel' });
        webext.tabs.remove.mockImplementation(async (tabId: number) => {
            calls.push(`remove:${tabId}`);
        });
        webext.sidePanel.setOptions.mockImplementation(async ({ path }: { path: string }) => {
            calls.push(`setOptions:${path}`);
        });
        webext.storage.session.set.mockImplementation(async (items: Record<string, unknown>) => {
            calls.push(`session:${JSON.stringify(items)}`);
        });
        webext.sidePanel.open.mockImplementation(async ({ windowId }: { windowId: number }) => {
            calls.push(`open:${windowId}`);
        });

        const res = await callHandler(
            handler,
            {
                channel: 'tao-wallet',
                scope: 'popup',
                action: 'return_to_popup_screen',
                payload: { screen: 'account-vault' },
            },
            {
                id: 'ext-id',
                url: 'chrome-extension://ext-id//ui/vault-scan/index.html',
                tab: { id: 10, windowId: 4 },
            },
        );

        expect(res).toEqual({ ok: true });
        expect(calls[0]).toBe('setOptions:ui/sidepanel/index.html');
        expect(calls[1]).toContain('"screen":"account-vault"');
        expect(calls[1]).toContain('"windowId":4');
        expect(calls.slice(2)).toEqual(['open:4', 'remove:10']);
        expect(webext.action.openPopup).not.toHaveBeenCalled();
    });

    it('only closes the auth tab when the auth page already opened the side panel', async () => {
        const handler = await loadMessageHandler();
        const { webext } = await import('../../platform/browser');
        webext.storage.local.get.mockResolvedValue({ ui_mode: 'sidepanel' });

        const res = await callHandler(
            handler,
            {
                channel: 'tao-wallet',
                scope: 'popup',
                action: 'return_to_popup_screen',
                payload: { screen: 'account-vault', sidePanelOpened: true },
            },
            {
                id: 'ext-id',
                url: 'chrome-extension://ext-id//ui/vault-scan/index.html',
                tab: { id: 14, windowId: 4 },
            },
        );

        expect(res).toEqual({ ok: true });
        expect(webext.tabs.remove).toHaveBeenCalledWith(14);
        expect(webext.storage.session.set).not.toHaveBeenCalled();
        expect(webext.sidePanel.open).not.toHaveBeenCalled();
        expect(webext.sidePanel.setOptions).toHaveBeenCalledWith({ path: 'ui/sidepanel/index.html', enabled: true });
    });

    it('does not close the auth tab when popup window resolution fails', async () => {
        const handler = await loadMessageHandler();
        const { webext } = await import('../../platform/browser');
        webext.tabs.query.mockResolvedValue([]);

        const res = await callHandler(
            handler,
            {
                channel: 'tao-wallet',
                scope: 'popup',
                action: 'return_to_popup_screen',
                payload: { screen: 'account-ledger' },
            },
            {
                id: 'ext-id',
                url: 'chrome-extension://ext-id//ui/ledger-auth/index.html',
                tab: { id: 11 },
            },
        );

        expect((res as { ok: boolean }).ok).toBe(false);
        expect(webext.tabs.remove).not.toHaveBeenCalled();
        expect(webext.action.openPopup).not.toHaveBeenCalled();
    });

    it('does not close the auth tab when side panel mode is active but the API is unavailable', async () => {
        const handler = await loadMessageHandler();
        const { webext } = await import('../../platform/browser');
        webext.storage.local.get.mockResolvedValue({ ui_mode: 'sidepanel' });
        const sidePanel = webext.sidePanel;
        webext.sidePanel = undefined;

        try {
            const res = await callHandler(
                handler,
                {
                    channel: 'tao-wallet',
                    scope: 'popup',
                    action: 'return_to_popup_screen',
                    payload: { screen: 'account-vault' },
                },
                {
                    id: 'ext-id',
                    url: 'chrome-extension://ext-id//ui/vault-scan/index.html',
                    tab: { id: 12, windowId: 5 },
                },
            );

            expect((res as { ok: boolean }).ok).toBe(false);
            expect(webext.tabs.remove).not.toHaveBeenCalled();
            expect(webext.action.openPopup).not.toHaveBeenCalled();
        } finally {
            webext.sidePanel = sidePanel;
        }
    });

    it('does not close the auth tab when fallback side panel opening fails', async () => {
        const handler = await loadMessageHandler();
        const { webext } = await import('../../platform/browser');
        webext.storage.local.get.mockResolvedValue({ ui_mode: 'sidepanel' });
        webext.sidePanel.open.mockRejectedValue(new Error('gesture expired'));
        webext.storage.session.remove.mockResolvedValue(undefined);

        const res = await callHandler(
            handler,
            {
                channel: 'tao-wallet',
                scope: 'popup',
                action: 'return_to_popup_screen',
                payload: { screen: 'account-ledger' },
            },
            {
                id: 'ext-id',
                url: 'chrome-extension://ext-id//ui/ledger-auth/index.html',
                tab: { id: 13, windowId: 6 },
            },
        );

        expect((res as { ok: boolean }).ok).toBe(false);
        expect(webext.tabs.remove).not.toHaveBeenCalled();
        expect(webext.storage.session.remove).toHaveBeenCalledWith('tao_wallet_pending_return_route_v1');
    });

    it('returns error for unsupported popup action', async () => {
        const handler = await loadMessageHandler();
        const res = await callHandler(
            handler,
            { channel: 'tao-wallet', scope: 'popup', action: 'unsupported_action' },
            { id: 'ext-id', url: 'chrome-extension://ext-id//ui/popup/index.html' },
        );

        expect(res).toEqual({ ok: false, error: 'Unsupported popup action: unsupported_action' });
    });

    it('routes multisig popup actions to controller methods', async () => {
        const handler = await loadMessageHandler();
        const sender = { id: 'ext-id', url: 'chrome-extension://ext-id//ui/popup/index.html' };

        await callHandler(
            handler,
            {
                channel: 'tao-wallet',
                scope: 'popup',
                action: 'derive_multisig_preview',
                payload: { signatories: ['A', 'B'], threshold: 2 },
            },
            sender,
        );
        await callHandler(
            handler,
            {
                channel: 'tao-wallet',
                scope: 'popup',
                action: 'add_multisig_account',
                payload: { signatories: ['A', 'B'], threshold: 2 },
            },
            sender,
        );
        await callHandler(
            handler,
            {
                channel: 'tao-wallet',
                scope: 'popup',
                action: 'estimate_multisig_fee',
                payload: {
                    multisigAddress: '5X',
                    signatoryAddress: '5Y',
                    operationType: 'raw',
                    params: { callDataHex: '0x00' },
                },
            },
            sender,
        );
        await callHandler(
            handler,
            {
                channel: 'tao-wallet',
                scope: 'popup',
                action: 'start_multisig_operation',
                payload: {
                    multisigAddress: '5X',
                    signatoryAddress: '5Y',
                    operationType: 'raw',
                    params: { callDataHex: '0x00' },
                },
            },
            sender,
        );
        await callHandler(
            handler,
            {
                channel: 'tao-wallet',
                scope: 'popup',
                action: 'approve_multisig_operation',
                payload: {
                    multisigAddress: '5X',
                    signatoryAddress: '5Y',
                    callHash: '0x00',
                    timepoint: { height: 1, index: 1 },
                    isFinalApproval: false,
                },
            },
            sender,
        );
        await callHandler(
            handler,
            {
                channel: 'tao-wallet',
                scope: 'popup',
                action: 'cancel_multisig_operation',
                payload: {
                    multisigAddress: '5X',
                    signatoryAddress: '5Y',
                    callHash: '0x00',
                    timepoint: { height: 1, index: 1 },
                },
            },
            sender,
        );

        expect(controllerMock.deriveMultisigPreview).toHaveBeenCalled();
        expect(controllerMock.addMultisigAccount).toHaveBeenCalled();
        expect(controllerMock.estimateMultisigFee).toHaveBeenCalled();
        expect(controllerMock.startMultisigOperation).toHaveBeenCalled();
        expect(controllerMock.approveMultisigOperation).toHaveBeenCalled();
        expect(controllerMock.cancelMultisigOperation).toHaveBeenCalled();
    });

    it('signs only on the network the popup shows', async () => {
        const handler = await loadMessageHandler();
        const sender = { id: 'ext-id', url: 'chrome-extension://ext-id//ui/popup/index.html' };
        const send = (action: string) =>
            callHandler(
                handler,
                { channel: 'tao-wallet', scope: 'popup', action, payload: {}, genesisHash: '0xa' },
                sender,
            );
        controllerMock.startMultisigOperation.mockClear();
        controllerMock.assertShownNetwork.mockImplementationOnce(() => {
            throw new Error('accounts:messageAuthority.changed');
        });

        expect(await send('start_multisig_operation')).toEqual({ ok: false, error: ORDER_CHANGED_ERROR });
        expect(controllerMock.startMultisigOperation).not.toHaveBeenCalled();
        expect(await send('start_multisig_operation')).toMatchObject({ ok: true });
        expect(controllerMock.assertShownNetwork).toHaveBeenLastCalledWith('0xa');

        controllerMock.assertShownNetwork.mockClear();
        await send('estimate_multisig_fee');
        expect(controllerMock.assertShownNetwork).not.toHaveBeenCalled();
    });

    it('starts one order for a review confirmed twice, and another from the screen opened again', async () => {
        const handler = await loadMessageHandler();
        const sender = { id: 'ext-id', url: 'chrome-extension://ext-id//ui/popup/index.html' };
        const confirm = (visit: string, proof: object) => {
            const payload = { multisigAddress: '5M', ...proof };
            const order = { channel: 'tao-wallet', scope: 'popup', action: 'start_multisig_operation', payload, visit };
            return callHandler(handler, order, sender);
        };
        const { startMultisigOperation, isOrderUnderWay } = controllerMock;
        startMultisigOperation.mockClear();
        const answers = await Promise.all([confirm('v1', { password: 'x' }), confirm('v1', { passkeyPrfOutput: 'k' })]);
        expect(answers).toEqual(Array(2).fill({ ok: true, data: { operationId: 'txop_1' } }));
        expect(startMultisigOperation).toHaveBeenCalledOnce();
        await confirm('v2', { password: 'x' });
        expect(startMultisigOperation).toHaveBeenCalledTimes(2);
        isOrderUnderWay.mockReturnValueOnce(false);
        await confirm('v2', { password: 'x' });
        expect(startMultisigOperation).toHaveBeenCalledTimes(3);
    });

    it('says that nothing was sent when an order does not start, for an order alone', async () => {
        const handler = await loadMessageHandler();
        const sender = { id: 'ext-id', url: 'chrome-extension://ext-id//ui/popup/index.html' };
        const { startMultisigOperation, estimateMultisigFee } = controllerMock;
        const refused = (read: typeof startMultisigOperation | typeof estimateMultisigFee, error: Error) => {
            read.mockRejectedValueOnce(error);
            const action = read === estimateMultisigFee ? 'estimate_multisig_fee' : 'start_multisig_operation';
            return callHandler(handler, { channel: 'tao-wallet', scope: 'popup', action, payload: {} }, sender);
        };
        const silent = Object.assign(new Error('RPC timed out'), { i18nKey: SILENT_NETWORK_ERROR });

        expect(await refused(startMultisigOperation, silent)).toEqual({ ok: false, error: ORDER_DROPPED_ERROR });
        expect(await refused(estimateMultisigFee, silent)).toEqual({
            ok: false,
            error: 'RPC timed out',
            i18nKey: SILENT_NETWORK_ERROR,
        });
        for (const changed of [sessionChanged(), new Error(REVIEW_CHANGED_ERROR), new Error(WALLET_LOCKED_ERROR)]) {
            expect(await refused(startMultisigOperation, changed)).toEqual({ ok: false, error: ORDER_CHANGED_ERROR });
            expect(await refused(estimateMultisigFee, changed)).toMatchObject({ ok: false, error: changed.message });
        }
        const other = { ok: false, error: 'Not a signatory.' };
        expect(await refused(startMultisigOperation, new Error('Not a signatory.'))).toEqual(other);
    });

    it('routes add_watch_only_account to controller', async () => {
        const handler = await loadMessageHandler();
        const sender = { id: 'ext-id', url: 'chrome-extension://ext-id//ui/popup/index.html' };

        const res = await callHandler(
            handler,
            {
                channel: 'tao-wallet',
                scope: 'popup',
                action: 'add_watch_only_account',
                payload: { address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', label: 'My Watch' },
            },
            sender,
        );

        expect(controllerMock.addWatchOnlyAccount).toHaveBeenCalled();
        expect(res).toMatchObject({ ok: true });
    });

    it('routes toggle_pin_account to controller', async () => {
        const handler = await loadMessageHandler();
        const sender = { id: 'ext-id', url: 'chrome-extension://ext-id//ui/popup/index.html' };

        const res = await callHandler(
            handler,
            {
                channel: 'tao-wallet',
                scope: 'popup',
                action: 'toggle_pin_account',
                payload: { address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', pinned: false },
            },
            sender,
        );

        expect(controllerMock.togglePinAccount).toHaveBeenCalled();
        expect(res).toMatchObject({ ok: true });
    });

    it('routes update_origin_accounts to controller', async () => {
        const handler = await loadMessageHandler();
        const sender = { id: 'ext-id', url: 'chrome-extension://ext-id//ui/popup/index.html' };

        const res = await callHandler(
            handler,
            {
                channel: 'tao-wallet',
                scope: 'popup',
                action: 'update_origin_accounts',
                payload: { origin: 'https://app.test', addresses: ['5Addr1'] },
            },
            sender,
        );

        expect(controllerMock.updateOriginAccounts).toHaveBeenCalled();
        expect(res).toMatchObject({ ok: true });
    });

    it('routes export_account_transfer to controller.exportAccountTransfer', async () => {
        const handler = await loadMessageHandler();
        const payload = { address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', password: 'pw' };
        const res = await callHandler(
            handler,
            { channel: 'tao-wallet', scope: 'popup', action: 'export_account_transfer', payload },
            { id: 'ext-id', url: 'chrome-extension://ext-id//ui/popup/index.html' },
        );
        expect(controllerMock.exportAccountTransfer).toHaveBeenCalledWith(payload);
        expect(res).toEqual({
            ok: true,
            data: { envelope: { format: 'taoapp-account-transfer' }, code: '0123456789012345' },
        });
    });

    it('rejects content sender for untrusted extension id', async () => {
        const handler = await loadMessageHandler();
        const res = await callHandler(
            handler,
            {
                channel: 'tao-wallet',
                scope: 'content',
                action: 'page_rpc',
                payload: { origin: 'https://app.example' },
            },
            { id: 'other-id', url: 'https://app.example/page' },
        );

        expect(res).toEqual({
            ok: false,
            error: 'Content message rejected: Untrusted sender.',
            verboseLogging: false,
        });
    });

    it('rejects content sender when URL is missing', async () => {
        const handler = await loadMessageHandler();
        const res = await callHandler(
            handler,
            {
                channel: 'tao-wallet',
                scope: 'content',
                action: 'page_rpc',
                payload: { origin: 'https://app.example' },
            },
            { id: 'ext-id' },
        );

        expect(res).toEqual({
            ok: false,
            error: 'Content message rejected: Missing sender URL.',
            verboseLogging: false,
        });
    });

    it('rejects content sender on origin mismatch', async () => {
        const handler = await loadMessageHandler();
        const res = await callHandler(
            handler,
            {
                channel: 'tao-wallet',
                scope: 'content',
                action: 'page_rpc',
                payload: { origin: 'https://evil.example' },
            },
            { id: 'ext-id', url: 'https://app.example/page' },
        );

        expect(res).toEqual({
            ok: false,
            error: 'Content message rejected: Origin mismatch: sender=https://app.example payload=https://evil.example',
            verboseLogging: false,
        });
    });

    it('routes valid content page_rpc to controller.pageRpc', async () => {
        const handler = await loadMessageHandler();
        (
            controllerMock.pageRpc as unknown as { mockResolvedValueOnce: (value: unknown) => void }
        ).mockResolvedValueOnce({ status: 'approved', result: ['a'] });

        const res = await callHandler(
            handler,
            {
                channel: 'tao-wallet',
                scope: 'content',
                action: 'page_rpc',
                payload: { origin: 'https://app.example', method: 'wallet_getAccounts' },
            },
            { id: 'ext-id', url: 'https://app.example/page' },
        );

        expect(controllerMock.pageRpc).toHaveBeenCalled();
        expect(res).toEqual({
            ok: true,
            data: { result: { status: 'approved', result: ['a'] } },
            verboseLogging: false,
        });
    });

    it('includes the current verbose logging state in content responses', async () => {
        const handler = await loadMessageHandler();
        const { setVerbose } = await import('../../shared/logger');
        setVerbose(true);

        const res = await callHandler(
            handler,
            {
                channel: 'tao-wallet',
                scope: 'content',
                action: 'page_rpc',
                payload: { origin: 'https://app.example', method: 'wallet_getAccounts' },
            },
            { id: 'ext-id', url: 'https://app.example/page' },
        );

        expect(res).toMatchObject({ ok: true, verboseLogging: true });
        setVerbose(false);
    });

    it('returns error for unsupported content action', async () => {
        const handler = await loadMessageHandler();
        const res = await callHandler(
            handler,
            {
                channel: 'tao-wallet',
                scope: 'content',
                action: 'unknown_content_action',
                payload: { origin: 'https://app.example' },
            },
            { id: 'ext-id', url: 'https://app.example/page' },
        );

        expect(res).toEqual({
            ok: false,
            error: 'Unsupported content action: unknown_content_action',
            verboseLogging: false,
        });
    });

    it('extracts error message from Error instance', async () => {
        const handler = await loadMessageHandler();
        controllerMock.init.mockRejectedValueOnce(new Error('Init failed'));
        const res = await callHandler(
            handler,
            { channel: 'tao-wallet', scope: 'popup', action: 'get_state' },
            { id: 'ext-id', url: 'chrome-extension://ext-id/ui/popup/index.html' },
        );
        expect(res).toEqual({ ok: false, error: 'Init failed' });
    });

    it('extracts error message from object with message', async () => {
        const handler = await loadMessageHandler();
        controllerMock.init.mockRejectedValueOnce({ message: 'Object style error' });
        const res = await callHandler(
            handler,
            { channel: 'tao-wallet', scope: 'popup', action: 'get_state' },
            { id: 'ext-id', url: 'chrome-extension://ext-id/ui/popup/index.html' },
        );
        expect(res).toEqual({ ok: false, error: 'Object style error' });
    });

    it('routes decode_call_data to controller.decodeCallData', async () => {
        const handler = await loadMessageHandler();
        const res = await callHandler(
            handler,
            { channel: 'tao-wallet', scope: 'popup', action: 'decode_call_data', payload: { hex: '0x0403' } },
            { id: 'ext-id', url: 'chrome-extension://ext-id//ui/popup/index.html' },
        );
        expect(res).toEqual({ ok: true, data: expect.objectContaining({ section: 'balances' }) });
        expect(controllerMock.decodeCallData).toHaveBeenCalledWith('0x0403');
    });

    it('falls back to generic message for null/undefined errors', async () => {
        const handler = await loadMessageHandler();
        controllerMock.init.mockRejectedValueOnce(undefined);
        const res = await callHandler(
            handler,
            { channel: 'tao-wallet', scope: 'popup', action: 'get_state' },
            { id: 'ext-id', url: 'chrome-extension://ext-id/ui/popup/index.html' },
        );
        expect(res).toEqual({ ok: false, error: 'Unexpected error.' });
    });

    describe('alarm and install lifecycle', () => {
        it('clears the legacy announcement alarm on install (renamed alarm cleanup)', async () => {
            await loadMessageHandler();
            const { clearAlarm } = await import('../../platform/alarms');

            onInstalledListeners[0]();

            await vi.waitFor(() => expect(clearAlarm).toHaveBeenCalledWith(LEGACY_ANNOUNCEMENT_CHECK_ALARM_NAME));
        });

        it('clears the legacy announcement alarm on startup', async () => {
            await loadMessageHandler();
            const { clearAlarm } = await import('../../platform/alarms');

            onStartupListeners[0]();

            await vi.waitFor(() => expect(clearAlarm).toHaveBeenCalledWith(LEGACY_ANNOUNCEMENT_CHECK_ALARM_NAME));
        });

        it('routes the pending-reconcile alarm to controller.handlePendingReconcileAlarm', async () => {
            await loadMessageHandler();

            onAlarmListeners[0]({ name: PENDING_RECONCILE_ALARM_NAME });

            expect(controllerMock.handlePendingReconcileAlarm).toHaveBeenCalledTimes(1);
        });

        it.each([
            [DEV_MODE_ALARM_NAME, 'handleDevModeAlarm'],
            [DEV_MODE_NETWORK_SWITCH_ALARM_NAME, 'handleDevModeNetworkSwitchAlarm'],
        ] as const)('reads the open wallet before it answers %s', async (name, handler) => {
            await loadMessageHandler();
            let read = () => {};
            controllerMock.init.mockReturnValueOnce(new Promise((done) => (read = () => done(undefined))));

            onAlarmListeners[0]({ name });
            await new Promise((settled) => setTimeout(settled));
            expect(controllerMock[handler]).not.toHaveBeenCalled();

            read();
            await vi.waitFor(() => expect(controllerMock[handler]).toHaveBeenCalledTimes(1));
        });

        it('ignores unrelated alarm names for pending reconcile', async () => {
            await loadMessageHandler();

            onAlarmListeners[0]({ name: 'some_other_alarm' });

            expect(controllerMock.handlePendingReconcileAlarm).not.toHaveBeenCalled();
        });
    });
});
