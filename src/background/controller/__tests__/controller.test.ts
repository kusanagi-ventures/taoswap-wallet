/**
 * Unit tests for controller (src/background/controller/__tests__/controller.test.ts).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeAddress } from '@polkadot/util-crypto';
import {
    APPROVAL_KIND,
    KIND,
    type ApprovalRequestRecord,
    type EncryptedVault,
    type VaultPlaintext,
    type VaultUnlockedState,
} from '../../../shared/types';
import { isAlarmArmed, scheduleAlarm } from '../../../platform/alarms';
import {
    AUTO_LOCK_ALARM_NAME,
    DEFAULT_MIN_STAKE_RAO,
    DEFAULT_NETWORK,
    DEV_ACCOUNTS_STORAGE_KEY,
    DEV_MODE_ALARM_NAME,
    DEV_MODE_NETWORK_SWITCH_ALARM_NAME,
    DEV_MODE_NETWORK_SWITCH_DELAY_MINUTES,
    NETWORK_PRESETS,
    SESSION_KEYS,
    STORAGE_KEYS,
} from '../../../shared/constants';
import { WalletController } from '..';
import { createUnlockSession, encryptVault, serializeUnlockSession } from '../../../domain/crypto';
import {
    canOriginAccessAddress,
    allowOriginForAccountIds,
    getAllowedAccountIdsForOrigin,
    isOriginAllowed,
    revokeOrigin,
} from '../../../domain/vault';
import {
    getLocalStorageValue,
    getSessionStorageValue,
    removeLocalStorageValue,
    setSessionStorageValues,
} from '../../../platform/storage';
import { closeApprovalWindow, focusApprovalWindow, openApprovalWindow } from '../../../platform/windows';
import { closeConnection, wsRpcCall } from '../../rpc';
import { fetchTaoPrice } from '../../balance';
import * as passkeyOps from '../passkey';
import * as settingsOps from '../settings';
import * as walletOps from '../wallet';
import { LEDGER_ERROR } from '../../../shared/ledger-errors';
import { PermissionStorageError } from '../../permissions/store';
import { APPROVAL_ERROR_MESSAGES } from '../../../shared/tx-messages';

const localStore: Record<string, unknown> = {};
const sessionStore: Record<string, unknown> = {};

const unlockVaultMock = vi.fn();

vi.mock('../../../platform/browser', () => ({
    webext: {
        storage: {
            local: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
            session: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
        },
        alarms: { create: vi.fn(), clear: vi.fn() },
        windows: { create: vi.fn() },
        runtime: { getURL: vi.fn(), onConnect: { addListener: vi.fn() } },
    },
}));

vi.mock('../../../platform/alarms', () => ({
    isAlarmArmed: vi.fn(async () => false),
    scheduleAlarm: vi.fn(async () => undefined),
    clearAlarm: vi.fn(async () => undefined),
}));

vi.mock('../../../platform/windows', () => ({
    openApprovalWindow: vi.fn(async () => 123),
    focusApprovalWindow: vi.fn(async () => false),
    closeApprovalWindow: vi.fn(async () => undefined),
}));

vi.mock('../../../platform/storage', () => ({
    getLocalStorageValue: vi.fn(async (key: string) => (localStore[key] as unknown) ?? null),
    setLocalStorageValue: vi.fn(async (key: string, value: unknown) => {
        localStore[key] = value;
    }),
    removeLocalStorageValue: vi.fn(async (key: string) => {
        delete localStore[key];
    }),
    getSessionStorageValue: vi.fn(async (key: string) => (sessionStore[key] as unknown) ?? null),
    setSessionStorageValue: vi.fn(async (key: string, value: unknown) => {
        sessionStore[key] = value;
    }),
    setSessionStorageValues: vi.fn(async (values: Record<string, unknown>) => {
        Object.assign(sessionStore, values);
    }),
}));

vi.mock('../../../domain/vault', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../domain/vault')>();
    return {
        ...actual,
        addImportedAccountToVault: vi.fn(),
        addMultisigAccountToVault: vi.fn((vault) => vault),
        deriveMultisigAddress: vi.fn(() => '5Multisig'),
        allowOriginForAccountIds: vi.fn(),
        canOriginAccessAddress: vi.fn(),
        createVaultWithGeneratedAccount: vi.fn(),
        createVaultWithImportedAccount: vi.fn(),
        getAllowedAccountIdsForOrigin: vi.fn(),
        isOriginAllowed: vi.fn(),
        lockVaultWithSession: vi.fn(),
        removeAccountFromVault: vi.fn(),
        revokeOrigin: vi.fn(),
        unlockVault: (...args: unknown[]) => unlockVaultMock(...args),
        updateAutoLockMinutes: vi.fn(),
        updateNetwork: vi.fn((vault, network) => ({
            ...vault,
            settings: { ...vault.settings, network },
            updatedAt: '2026-01-01T00:00:01.000Z',
        })),
    };
});

vi.mock('../../balance', () => ({
    fetchAccountTao: vi.fn(async () => ({})),
    fetchBalances: vi.fn(async () => ({})),
    fetchStakedTaoBatch: vi.fn(async () => ({})),
    fetchTaoPrice: vi.fn(async () => null),
    getCachedTaoPrice: vi.fn(() => null),
    getSelectedFiatCurrency: vi.fn(() => 'usd'),
    loadSelectedFiatCurrency: vi.fn(async () => undefined),
    setSelectedFiatCurrency: vi.fn(async () => undefined),
    fetchSupportedFiatCurrencies: vi.fn(async () => ['usd']),
    assertColdkey: vi.fn(),
}));

vi.mock('../../rpc', () => ({
    wsRpcCall: vi.fn(async () => null),
    closeConnection: vi.fn(),
}));

const DUMMY_ENCRYPTED_VAULT: EncryptedVault = {
    version: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
    kdf: {
        algorithm: 'PBKDF2',
        hash: 'SHA-256',
        iterations: 600_000,
        salt: 'AA==',
    },
    cipher: {
        algorithm: 'AES-GCM',
        iv: 'AA==',
    },
    ciphertext: 'AA==',
};

function makeUnlockedState(): VaultUnlockedState {
    return {
        version: 1,
        updatedAt: '2026-01-01T00:00:00.000Z',
        settings: {
            autoLockMinutes: 15,
            network: { ...DEFAULT_NETWORK },
        },
        accounts: [],
        permissions: {},
        proxyRelationships: [],
        pendingAnnouncements: [],
        pendingOperations: [],
        pureProxyMetas: [],
        multisigCallDataCache: {},
        announcementCallDataCache: {},
    };
}

function makePlainVault(): VaultPlaintext {
    return {
        version: 2,
        updatedAt: '2026-01-01T00:00:00.000Z',
        settings: {
            autoLockMinutes: 15,
            network: { ...DEFAULT_NETWORK },
        },
        accounts: [],
        permissions: {},
        networkData: {},
    };
}

async function flushMicrotasks(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
}

beforeEach(() => {
    for (const key of Object.keys(localStore)) delete localStore[key];
    for (const key of Object.keys(sessionStore)) delete sessionStore[key];
    unlockVaultMock.mockReset();
    vi.mocked(getLocalStorageValue).mockClear();
    vi.mocked(getSessionStorageValue).mockClear();
    vi.mocked(removeLocalStorageValue).mockClear();
    vi.mocked(openApprovalWindow).mockReset();
    vi.mocked(openApprovalWindow).mockResolvedValue(123);
    vi.mocked(closeApprovalWindow).mockReset();
    vi.mocked(closeApprovalWindow).mockResolvedValue(undefined);
    vi.mocked(focusApprovalWindow).mockReset();
    vi.mocked(focusApprovalWindow).mockResolvedValue(false);
});

describe('WalletController lockout persistence', () => {
    it('persists unlock lockout to session and enforces it after controller restart', async () => {
        localStore[STORAGE_KEYS.encryptedVault] = DUMMY_ENCRYPTED_VAULT;
        unlockVaultMock.mockRejectedValue(new Error('Invalid password.'));

        const first = new WalletController();
        await first.init();

        for (let i = 0; i < 5; i++) {
            await expect(first.unlock({ password: 'wrong-password' })).rejects.toThrow();
        }

        await flushMicrotasks();

        const persisted = sessionStore[SESSION_KEYS.unlockLockout] as { count: number; lockedUntil: number };
        expect(persisted.count).toBe(5);
        expect(persisted.lockedUntil).toBeGreaterThan(Date.now());

        const restarted = new WalletController();
        await restarted.init();

        await expect(restarted.unlock({ password: 'anything' })).rejects.toThrow(
            'Too many failed unlock attempts. Try again later.',
        );
        expect(unlockVaultMock).toHaveBeenCalledTimes(5);
    });
});

describe('wallet unlock maintenance', () => {
    it('keeps unlock successful when the deferred iteration upgrade fails', async () => {
        const controller = new WalletController();
        (controller as unknown as { initialized: boolean }).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState();
        const session = { key: {} as CryptoKey, salt: new Uint8Array(16), iterations: 600_000 };
        const vault = makePlainVault();

        vi.spyOn(controller.vault, 'unlockWithPasswordAndLockout').mockResolvedValue({ vault, session });
        vi.spyOn(controller.permissionCoordinator, 'activateUnlockedVault').mockResolvedValue(undefined);
        vi.spyOn(controller.permissionCoordinator, 'healDanglingPermissionIds').mockResolvedValue(undefined);
        vi.spyOn(controller.vault, 'upgradeIterationsAfterPermissionReconciliation').mockRejectedValue(
            new Error('storage unavailable'),
        );
        vi.spyOn(controller.vault, 'touchActivityAfterCommit').mockResolvedValue(undefined);

        await expect(walletOps.unlock(controller, { password: 'CorrectPass123' })).resolves.toEqual(
            expect.objectContaining({ hasVault: true, isLocked: false }),
        );
    });
});

// The alarm of an ending rings once, and does nothing to a locked wallet: a lock comes after 15 minutes, the ending after 4 hours.
describe.each(['unlock', 'unlockPasskey', 'restoreBackup'] as const)('the developer mode at %s', (by) => {
    const testnet = NETWORK_PRESETS.find(({ id }) => id === 'testnet')!;
    const enabled = (hoursAgo: number) => ({
        developerMode: true,
        devModeAutoDisableHours: 4,
        devModeEnabledAt: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(),
        network: testnet,
    });

    async function opened(settings: object, end = async () => {}) {
        const controller = new WalletController();
        await controller.init();
        const state = makeUnlockedState();
        state.settings = { ...state.settings, ...settings };
        const open = async () => {
            controller.vault.unlockedState = state;
            return controller.getPopupState();
        };
        vi.spyOn(walletOps, 'unlock').mockImplementation(open);
        vi.spyOn(walletOps, 'restoreBackup').mockImplementation(open);
        vi.spyOn(passkeyOps, 'unlockPasskey').mockImplementation(open);
        const ended = vi.spyOn(settingsOps, 'handleDevModeAlarm').mockReset().mockImplementation(end);
        vi.mocked(scheduleAlarm).mockClear();
        const { devModeExpiredNotice: told } = await controller[by]({} as never);
        await new Promise((settled) => setTimeout(settled));
        const alarms = Object.fromEntries(vi.mocked(scheduleAlarm).mock.calls);
        return {
            ended: ended.mock.calls.length,
            modeEndsIn: alarms[DEV_MODE_ALARM_NAME],
            networkEndsIn: alarms[DEV_MODE_NETWORK_SWITCH_ALARM_NAME],
            told,
        };
    }

    it.each([
        ['ends past its hours', enabled(5), { ended: 1 }],
        ['goes on until then', enabled(1), { ended: 0, modeEndsIn: 180 }],
        [
            'gives the network it chose the delay it had, and says so',
            { network: testnet },
            { ended: 0, networkEndsIn: DEV_MODE_NETWORK_SWITCH_DELAY_MINUTES, told: true },
        ],
        ['has nothing to end', {}, { ended: 0 }],
    ])('%s', async (_, settings, expected) => {
        await expect(opened(settings)).resolves.toEqual({
            modeEndsIn: undefined,
            networkEndsIn: undefined,
            told: false,
            ...expected,
        });
    });

    it('leaves that network until the alarm that was set for it', async () => {
        vi.mocked(isAlarmArmed).mockResolvedValueOnce(true);
        await expect(opened({ network: testnet })).resolves.toMatchObject({
            ended: 0,
            networkEndsIn: undefined,
            told: true,
        });
    });

    it.each([
        ['waits for no ending', () => new Promise<void>(() => {})],
        ['opens though the ending fails', () => Promise.reject(new Error('quota'))],
    ])('%s', async (_, end) => {
        await expect(opened(enabled(5), end)).resolves.toMatchObject({ ended: 1 });
    });
});

describe('WalletController updateNetwork validation', () => {
    it('rejects unsupported endpoint protocols before mutating vault', async () => {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.unlockedState = makeUnlockedState();
        const patchSpy = vi.spyOn(controller.vault, 'patchAndPersistVault').mockResolvedValue(undefined as any);

        await expect(
            controller.updateNetwork({
                name: 'Bad',
                rpcEndpoint: 'ftp://example.com:9944',
                genesisHash: '',
                chainId: 'bad',
            }),
        ).rejects.toThrow('RPC endpoint must use ws:// or wss:// protocol.');

        expect(patchSpy).not.toHaveBeenCalled();
    });

    it('accepts ws and wss endpoints', async () => {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.unlockedState = makeUnlockedState();
        const patchSpy = vi.spyOn(controller.vault, 'patchAndPersistVault').mockResolvedValue(undefined as any);

        const endpoints = ['ws://127.0.0.1:9944', 'wss://entrypoint-finney.opentensor.ai:443'];

        for (const rpcEndpoint of endpoints) {
            await expect(
                controller.updateNetwork({
                    name: 'Custom',
                    rpcEndpoint,
                    genesisHash: `0x${'ab'.repeat(32)}`,
                    chainId: 'custom',
                }),
            ).resolves.toBeDefined();
        }

        expect(patchSpy).toHaveBeenCalledTimes(endpoints.length);
    });
});

describe('updateNetwork genesis hash resolution', () => {
    const VALID_HASH = `0x${'ab'.repeat(32)}`;

    beforeEach(() => {
        vi.mocked(wsRpcCall).mockReset();
        vi.mocked(closeConnection).mockReset();
        vi.mocked(wsRpcCall).mockImplementation(async (_endpoint, method) => {
            if (method === 'chain_getBlockHash') return VALID_HASH;
            return null;
        });
    });

    function makeResolveController() {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.unlockedState = makeUnlockedState();
        vi.spyOn(controller.vault, 'patchAndPersistVault').mockResolvedValue(undefined as any);
        return controller;
    }

    it('resolves genesis hash via wsRpcCall when payload hash is empty', async () => {
        const controller = makeResolveController();
        const endpoint = 'wss://resolve-test-1.example.com:443';
        await expect(
            controller.updateNetwork({
                name: 'Test',
                rpcEndpoint: endpoint,
                genesisHash: '',
                chainId: 'test',
            }),
        ).resolves.toBeDefined();

        expect(wsRpcCall).toHaveBeenCalledWith(endpoint, 'chain_getBlockHash', [0], 15_000);
    });

    it('drops the previous chain\u2019s minimum when the network changes', async () => {
        // A minimum learned on one chain says nothing about another runtime, so a switch must not
        // leave the dust rule judging by it.
        const controller = makeResolveController();
        localStore[STORAGE_KEYS.minStakeRao] = { value: '9000000', genesisHash: 'chain-a' };

        await controller.updateNetwork({
            name: 'Chain B',
            rpcEndpoint: 'wss://chain-b.example.com:443',
            genesisHash: 'chain-b',
            chainId: 'test',
        });

        expect(controller.getPopupState().minStakeRao).toBe(DEFAULT_MIN_STAKE_RAO);
    });

    it('uses cached genesis hash on second call', async () => {
        const controller = makeResolveController();
        const endpoint = 'wss://cache-test-1.example.com:443';

        await controller.updateNetwork({
            name: 'Test',
            rpcEndpoint: endpoint,
            genesisHash: '',
            chainId: 'test',
        });

        vi.mocked(wsRpcCall).mockClear();
        await expect(
            controller.updateNetwork({
                name: 'Test',
                rpcEndpoint: endpoint,
                genesisHash: '',
                chainId: 'test',
            }),
        ).resolves.toBeDefined();
        expect(wsRpcCall).not.toHaveBeenCalledWith(
            expect.anything(),
            'chain_getBlockHash',
            expect.anything(),
            expect.anything(),
        );
    });

    it('rejects when wsRpcCall fails', async () => {
        vi.mocked(wsRpcCall).mockRejectedValue(new Error('connection failed'));
        const controller = makeResolveController();
        await expect(
            controller.updateNetwork({
                name: 'Test',
                rpcEndpoint: 'wss://error-test-1.example.com:443',
                genesisHash: '',
                chainId: 'test',
            }),
        ).rejects.toThrow('Could not verify network identity. Check the RPC endpoint and try again.');
    });

    it('rejects on timeout', async () => {
        vi.useFakeTimers();
        vi.mocked(wsRpcCall).mockImplementation(
            () =>
                new Promise((_, reject) => {
                    setTimeout(() => reject(new Error('RPC chain_getBlockHash timed out after 15s')), 15_000);
                }),
        );
        const controller = makeResolveController();
        const promise = controller.updateNetwork({
            name: 'Test',
            rpcEndpoint: 'wss://timeout-test-1.example.com:443',
            genesisHash: '',
            chainId: 'test',
        });

        const rejection = expect(promise).rejects.toThrow(
            'Could not verify network identity. Check the RPC endpoint and try again.',
        );
        await vi.advanceTimersByTimeAsync(15_000);
        await rejection;
        vi.useRealTimers();
    });
});

describe('updateNetwork fire-and-forget chain sync', () => {
    const VALID_HASH = `0x${'ab'.repeat(32)}`;
    const PAYLOAD = {
        name: 'Test',
        rpcEndpoint: 'wss://ff-test.example.com:443',
        genesisHash: VALID_HASH,
        chainId: 'test',
    };

    beforeEach(() => {
        vi.useRealTimers();
        vi.mocked(wsRpcCall).mockReset().mockResolvedValue(null);
        vi.mocked(closeConnection).mockReset();
    });

    function makeFireForgetController() {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.unlockedState = makeUnlockedState();
        vi.spyOn(controller.vault, 'patchAndPersistVault').mockResolvedValue(undefined as any);
        vi.spyOn(controller as any, 'reconcileActivePending').mockResolvedValue(undefined);
        vi.spyOn(controller as any, 'resetVerifiedPendingSnapshot').mockImplementation(() => {});
        return controller;
    }

    it('resolves before runChainSync completes', async () => {
        const controller = makeFireForgetController();

        let chainSyncDone = false;
        let resolveChainSync!: () => void;
        const chainSyncPromise = new Promise<void>((r) => (resolveChainSync = r));
        vi.spyOn(controller as any, 'runChainSync').mockImplementation(async () => {
            await chainSyncPromise;
            chainSyncDone = true;
        });
        vi.spyOn(controller, 'broadcastState').mockImplementation(() => {});

        const result = await controller.updateNetwork(PAYLOAD);

        expect(result).toBeDefined();
        expect(chainSyncDone).toBe(false);

        resolveChainSync();
        await vi.waitFor(() => expect(chainSyncDone).toBe(true));
    });

    it('broadcasts state immediately and again after background chain sync completes', async () => {
        const controller = makeFireForgetController();

        let resolveChainSync!: () => void;
        vi.spyOn(controller as any, 'runChainSync').mockImplementation(
            () => new Promise<void>((r) => (resolveChainSync = r)),
        );
        const broadcastSpy = vi.spyOn(controller, 'broadcastState').mockImplementation(() => {});

        await controller.updateNetwork(PAYLOAD);
        expect(broadcastSpy).toHaveBeenCalledTimes(1);

        resolveChainSync();
        await vi.waitFor(() => expect(broadcastSpy).toHaveBeenCalledTimes(2));
    });

    it('broadcasts state immediately and again even when runChainSync throws', async () => {
        const controller = makeFireForgetController();

        let rejectChainSync!: (err: Error) => void;
        vi.spyOn(controller as any, 'runChainSync').mockImplementation(
            () => new Promise<void>((_, reject) => (rejectChainSync = reject)),
        );
        const broadcastSpy = vi.spyOn(controller, 'broadcastState').mockImplementation(() => {});

        await controller.updateNetwork(PAYLOAD);
        expect(broadcastSpy).toHaveBeenCalledTimes(1);

        rejectChainSync(new Error('chain sync failed'));
        await vi.waitFor(() => expect(broadcastSpy).toHaveBeenCalledTimes(2));
    });
});

describe('updateNetwork generation guard (rapid switching)', () => {
    const VALID_HASH = `0x${'ab'.repeat(32)}`;
    const PAYLOAD_A = {
        name: 'Net-A',
        rpcEndpoint: 'wss://a.example.com:443',
        genesisHash: VALID_HASH,
        chainId: 'a',
    };
    const PAYLOAD_B = {
        name: 'Net-B',
        rpcEndpoint: 'wss://b.example.com:443',
        genesisHash: `0x${'cd'.repeat(32)}`,
        chainId: 'b',
    };

    beforeEach(() => {
        vi.useRealTimers();
        vi.mocked(wsRpcCall).mockReset().mockResolvedValue(null);
        vi.mocked(closeConnection).mockReset();
    });

    it('skips reset/broadcast/fire-and-forget when a newer switch superseded', async () => {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.unlockedState = makeUnlockedState();
        vi.spyOn(controller.vault, 'patchAndPersistVault').mockResolvedValue(undefined as any);

        const broadcastSpy = vi.spyOn(controller, 'broadcastState').mockImplementation(() => {});
        const resetSpy = vi.spyOn(controller as any, 'resetVerifiedPendingSnapshot').mockImplementation(() => {});
        const chainSyncSpy = vi.spyOn(controller as any, 'runChainSync').mockResolvedValue(undefined);
        const reconcileSpy = vi.spyOn(controller as any, 'reconcileActivePending').mockResolvedValue(undefined);

        let resolveA!: () => void;
        const settingsUpdateA = new Promise<void>((r) => (resolveA = r));
        let callCount = 0;
        vi.spyOn(settingsOps, 'updateNetwork').mockImplementation(async (_ctx, _payload) => {
            callCount++;
            if (callCount === 1) await settingsUpdateA;
            return controller.getPopupState();
        });

        const promiseA = controller.updateNetwork(PAYLOAD_A);
        const promiseB = controller.updateNetwork(PAYLOAD_B);

        // B completes first (its settingsOps.updateNetwork resolves immediately).
        // B triggers: 1x immediate broadcast + 1x background sync broadcast = 2 total.
        await promiseB;
        await vi.waitFor(() => expect(broadcastSpy).toHaveBeenCalledTimes(2));
        expect(resetSpy).toHaveBeenCalledTimes(1);
        expect(chainSyncSpy).toHaveBeenCalledTimes(1);
        expect(reconcileSpy).toHaveBeenCalledTimes(1);

        // Now resolve A's long vault persist — its post-patch logic should be skipped
        resolveA();
        await promiseA;

        // A should NOT have called broadcast/reset/chainSync/reconcile again
        expect(broadcastSpy).toHaveBeenCalledTimes(2);
        expect(resetSpy).toHaveBeenCalledTimes(1);
        expect(chainSyncSpy).toHaveBeenCalledTimes(1);
        expect(reconcileSpy).toHaveBeenCalledTimes(1);
    });

    it('exposes networkSwitchGen so settingsOps.updateNetwork can detect superseded calls', async () => {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.unlockedState = makeUnlockedState();
        vi.spyOn(controller.vault, 'patchAndPersistVault').mockResolvedValue(undefined as any);
        vi.spyOn(controller, 'broadcastState').mockImplementation(() => {});
        vi.spyOn(controller as any, 'resetVerifiedPendingSnapshot').mockImplementation(() => {});
        vi.spyOn(controller as any, 'runChainSync').mockResolvedValue(undefined);
        vi.spyOn(controller as any, 'reconcileActivePending').mockResolvedValue(undefined);

        const capturedGens: { atEntry: number; atCheck: number }[] = [];
        let resolveA!: () => void;
        const settingsUpdateA = new Promise<void>((r) => (resolveA = r));
        let callCount = 0;
        vi.spyOn(settingsOps, 'updateNetwork').mockImplementation(async (ctx) => {
            const atEntry = ctx.networkSwitchGen;
            callCount++;
            if (callCount === 1) await settingsUpdateA;
            capturedGens.push({ atEntry, atCheck: ctx.networkSwitchGen });
            return controller.getPopupState();
        });

        const promiseA = controller.updateNetwork(PAYLOAD_A);
        const promiseB = controller.updateNetwork(PAYLOAD_B);

        await promiseB;
        resolveA();
        await promiseA;

        // B: gen at entry (2) matches gen at check (2) → not stale
        // A: gen at entry (1) does NOT match gen at check (2) → stale
        expect(capturedGens).toEqual([
            { atEntry: 2, atCheck: 2 },
            { atEntry: 1, atCheck: 2 },
        ]);
    });
});

describe('WalletController init single-flight', () => {
    it('runs initialization storage bootstrap once for concurrent callers', async () => {
        localStore[STORAGE_KEYS.encryptedVault] = DUMMY_ENCRYPTED_VAULT;
        const controller = new WalletController();

        await Promise.all([controller.init(), controller.init(), controller.init()]);

        expect(getLocalStorageValue).toHaveBeenCalledTimes(12);
        expect(getSessionStorageValue).toHaveBeenCalledTimes(10);
        // The chain minimum is restored here, because a chain sync is the only other thing that
        // sets it and the service worker restarts far more often than it syncs. With nothing
        // cached it falls back to the runtime's own value, so the dust rule is never left with
        // nothing to judge by while the endpoint is unreachable.
        expect(getLocalStorageValue).toHaveBeenCalledWith(STORAGE_KEYS.minStakeRao);
        expect(controller.getPopupState().minStakeRao).toBe(DEFAULT_MIN_STAKE_RAO);
    });

    it('reuses a remembered minimum only on the chain it came from', async () => {
        // Another runtime may set another minimum, so a value remembered elsewhere is not reused.
        localStore[STORAGE_KEYS.encryptedVault] = DUMMY_ENCRYPTED_VAULT;
        localStore[STORAGE_KEYS.minStakeRao] = { value: '5000000', genesisHash: 'other-chain' };

        const controller = new WalletController();
        await controller.init();

        expect(controller.getPopupState().minStakeRao).toBe(DEFAULT_MIN_STAKE_RAO);
        expect(getSessionStorageValue).toHaveBeenCalledWith(SESSION_KEYS.unlockLockout);
        expect(getSessionStorageValue).toHaveBeenCalledWith(SESSION_KEYS.unlockSession);
        expect(getSessionStorageValue).toHaveBeenCalledWith(SESSION_KEYS.approvalRequests);
        expect(getSessionStorageValue).toHaveBeenCalledWith(SESSION_KEYS.txOperations);
        expect(getSessionStorageValue).toHaveBeenCalledWith(SESSION_KEYS.passwordRememberedAt);
        expect(getSessionStorageValue).toHaveBeenCalledWith(SESSION_KEYS.lastNetwork);
        expect(getSessionStorageValue).toHaveBeenCalledWith(SESSION_KEYS.devModeExpiredNotice);
        expect(getSessionStorageValue).toHaveBeenCalledWith(SESSION_KEYS.deferredAnnouncements);
        expect(getSessionStorageValue).toHaveBeenCalledWith(SESSION_KEYS.deferredMultisigCallData);
        expect(getSessionStorageValue).toHaveBeenCalledWith(SESSION_KEYS.deferredPureProxies);
        expect(removeLocalStorageValue).toHaveBeenCalledTimes(2);
        expect(removeLocalStorageValue).not.toHaveBeenCalledWith(DEV_ACCOUNTS_STORAGE_KEY);
    });

    it('starts without waiting for the price of a site that does not answer', async () => {
        localStore[STORAGE_KEYS.encryptedVault] = DUMMY_ENCRYPTED_VAULT;
        vi.mocked(fetchTaoPrice).mockReturnValueOnce(new Promise(() => {}));
        const controller = new WalletController();

        await controller.init();

        expect(fetchTaoPrice).toHaveBeenCalled();
        expect(controller.getPopupState().taoPriceInFiat).toBeNull();
    });

    it('allows re-running init after a failed attempt', async () => {
        vi.mocked(getLocalStorageValue)
            .mockRejectedValueOnce(new Error('bootstrap failed'))
            .mockImplementation(async (key: string) => (localStore[key] as unknown) ?? null);
        localStore[STORAGE_KEYS.encryptedVault] = DUMMY_ENCRYPTED_VAULT;

        const controller = new WalletController();
        await expect(controller.init()).rejects.toThrow('bootstrap failed');
        await expect(controller.init()).resolves.toBeUndefined();
        expect(() => controller.getPopupState()).not.toThrow();
    });

    it('reapplies a persisted wallet lifecycle barrier before exposing locked session state', async () => {
        const now = Date.now();
        localStore[STORAGE_KEYS.encryptedVault] = DUMMY_ENCRYPTED_VAULT;
        localStore[STORAGE_KEYS.permissionState] = {
            version: 2,
            revision: 0,
            sites: {},
            pending: {
                version: 1,
                operationId: 'permission-replacement',
                baseRevision: 0,
                targetRevision: 1,
                restrictiveSites: {},
                revocations: [],
                approvalPolicy: 'all_pending',
                baseVaultFingerprint: `0x${'11'.repeat(32)}`,
                targetVaultFingerprint: `0x${'22'.repeat(32)}`,
            },
        };
        sessionStore[SESSION_KEYS.approvalRequests] = {
            stale: {
                id: 'stale',
                kind: APPROVAL_KIND.sign_raw,
                origin: 'https://old-wallet.example',
                status: 'approved',
                approvalWindowId: null,
                createdAt: now,
                updatedAt: now,
                expiresAt: now + 60_000,
                data: { request: { address: encodeAddress(new Uint8Array(32), 42), data: '0x00' } },
                result: { signature: '0xdead' },
            },
        };
        sessionStore[SESSION_KEYS.txOperations] = {
            staleTx: {
                operationId: 'staleTx',
                kind: 'approval',
                signerKind: KIND.software,
                phase: 'done',
                createdAt: now,
                updatedAt: now,
            },
        };
        vi.mocked(setSessionStorageValues).mockRejectedValueOnce(new Error('session storage unavailable'));

        const controller = new WalletController();
        await controller.init();

        expect(controller.vault.isLocked).toBe(true);
        expect(controller.approvalRequests).toEqual({});
        expect(controller.txOperations).toEqual({});

        const restarted = new WalletController();
        await restarted.init();

        expect(restarted.approvalRequests).toEqual({});
        expect(restarted.txOperations).toEqual({});
        expect(sessionStore[SESSION_KEYS.approvalRequests]).toEqual({});
        expect(sessionStore[SESSION_KEYS.txOperations]).toEqual({});
    });
});

describe('WalletController unlock session persistence', () => {
    it('restores unlocked state from session storage after controller restart', async () => {
        const password = 'StrongPass1!';
        const encryptedVault = await encryptVault(makePlainVault(), password);
        const session = await createUnlockSession(password, encryptedVault);
        const serialized = await serializeUnlockSession(session);

        localStore[STORAGE_KEYS.encryptedVault] = encryptedVault;
        sessionStore[SESSION_KEYS.unlockSession] = {
            ...serialized,
            expiresAt: Date.now() + 10 * 60_000,
        };

        const controller = new WalletController();
        await controller.init();

        const state = controller.getPopupState();
        expect(state.hasVault).toBe(true);
        expect(state.isLocked).toBe(false);
        expect(state.autoLockMinutes).toBe(15);
    });

    it('keeps the lock where it was through what the wallet writes by itself', async () => {
        const password = 'StrongPass1!';
        const encryptedVault = await encryptVault(makePlainVault(), password);
        const session = await createUnlockSession(password, encryptedVault);
        const expiresAt = Date.now() + 4 * 60_000;
        localStore[STORAGE_KEYS.encryptedVault] = encryptedVault;
        sessionStore[SESSION_KEYS.unlockSession] = { ...(await serializeUnlockSession(session)), expiresAt };

        const controller = new WalletController();
        await controller.init();
        const genesisHash = controller.vault.requireUnlockedState().settings.network.genesisHash;
        vi.mocked(scheduleAlarm).mockClear();
        // What the periodic proxy sync ends in, due at any worker start: a page's message starts one.
        await controller.vault.recordRegularProxySyncAttempts(genesisHash, ['5Real']);

        expect(scheduleAlarm).not.toHaveBeenCalledWith(AUTO_LOCK_ALARM_NAME, expect.anything());
        expect(sessionStore[SESSION_KEYS.unlockSession]).toMatchObject({ expiresAt });
    });
});

describe('WalletController approval lifecycle', () => {
    it('keeps a persisted rejection successful when closing the approval window fails', async () => {
        const controller = new WalletController();
        (controller as unknown as { initialized: boolean }).initialized = true;
        const request: ApprovalRequestRecord = {
            id: 'req-reject-window-failure',
            kind: APPROVAL_KIND.connect,
            origin: 'https://dapp.example',
            status: 'pending',
            approvalWindowId: 123,
            createdAt: Date.now(),
            updatedAt: Date.now(),
            expiresAt: Date.now() + 60_000,
            data: { appName: 'Example dApp' },
        };
        controller.approvalRequests = { [request.id]: request };
        vi.mocked(closeApprovalWindow).mockRejectedValueOnce(new Error('window unavailable'));

        await expect(controller.rejectRequest({ requestId: request.id })).resolves.toMatchObject({
            id: request.id,
            status: 'rejected',
            approvalWindowId: null,
        });
        expect(controller.approvalRequests[request.id]?.status).toBe('rejected');
    });

    it('keeps connect approval pending when permission persistence fails before commit', async () => {
        const controller = new WalletController();
        (controller as unknown as { initialized: boolean }).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        const address = encodeAddress(new Uint8Array(32).fill(2), 42);
        controller.vault.unlockedState = {
            ...makeUnlockedState(),
            accounts: [
                {
                    id: 'account-1',
                    label: 'Account',
                    address,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software },
                },
            ],
        };
        const request: ApprovalRequestRecord = {
            id: 'req-connect-storage-failure',
            kind: APPROVAL_KIND.connect,
            origin: 'https://dapp.example',
            status: 'pending',
            approvalWindowId: 123,
            createdAt: Date.now(),
            updatedAt: Date.now(),
            expiresAt: Date.now() + 60_000,
            data: { appName: 'Example dApp' },
        };
        controller.approvalRequests = { [request.id]: request };
        vi.spyOn(controller.permissionCoordinator, 'mutate').mockRejectedValueOnce(
            new PermissionStorageError('Permission change was not saved.'),
        );

        await expect(
            controller.approveRequest({
                requestId: request.id,
                selectedAddresses: [address],
            }),
        ).rejects.toBeInstanceOf(PermissionStorageError);

        expect(controller.approvalRequests[request.id]).toEqual(request);
        expect(closeApprovalWindow).not.toHaveBeenCalledWith(123);
    });

    it('disconnects the same logical account through an alternate SS58 prefix', async () => {
        const controller = new WalletController();
        (controller as unknown as { initialized: boolean }).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        const publicKey = new Uint8Array(32).fill(3);
        const walletAddress = encodeAddress(publicKey, 42);
        const alternateAddress = encodeAddress(publicKey, 0);
        const state = {
            ...makeUnlockedState(),
            accounts: [
                {
                    id: 'account-1',
                    label: 'Account',
                    address: walletAddress,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software },
                },
            ],
            permissions: {
                'https://dapp.example': {
                    origin: 'https://dapp.example',
                    accountIds: ['account-1'],
                    updatedAt: '2026-01-01T00:00:00.000Z',
                },
            },
        } satisfies VaultUnlockedState;
        controller.vault.unlockedState = state;
        vi.mocked(isOriginAllowed).mockReturnValue(true);
        vi.mocked(getAllowedAccountIdsForOrigin).mockReturnValue(['account-1']);
        vi.mocked(revokeOrigin).mockImplementation((vault) => ({ ...vault, permissions: {} }));
        const mutate = vi.spyOn(controller.permissionCoordinator, 'mutate').mockImplementation(async (patch) => {
            const { patched, result } = await patch({ ...state, networkData: {} } as unknown as VaultPlaintext);
            controller.vault.unlockedState = { ...state, permissions: patched.permissions };
            return result;
        });

        const result = await controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_disconnectAccounts',
            params: { addresses: [alternateAddress] },
        });

        expect(result).toEqual({ status: 'approved', result: true });
        expect(mutate).toHaveBeenCalledTimes(1);
        expect(controller.vault.unlockedState.permissions).toEqual({});
    });

    it('removes both accounts when a site disconnects them one after the other without waiting', async () => {
        const controller = new WalletController();
        (controller as unknown as { initialized: boolean }).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        const origin = 'https://dapp.example';
        const [first, second, third] = [5, 6, 7].map((fill) => encodeAddress(new Uint8Array(32).fill(fill), 42));
        const state = {
            ...makeUnlockedState(),
            accounts: [first, second, third].map((address, index) => ({
                id: `account-${index + 1}`,
                label: 'Account',
                address,
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: KIND.software },
            })),
            permissions: {
                [origin]: {
                    origin,
                    accountIds: ['account-1', 'account-2', 'account-3'],
                    updatedAt: '2026-01-01T00:00:00.000Z',
                },
            },
        } satisfies VaultUnlockedState;
        controller.vault.unlockedState = state;
        vi.mocked(isOriginAllowed).mockReturnValue(true);
        vi.mocked(getAllowedAccountIdsForOrigin).mockImplementation((vault) => vault.permissions[origin].accountIds);
        vi.mocked(allowOriginForAccountIds).mockImplementation((vault, _origin, accountIds) => ({
            ...vault,
            permissions: { [origin]: { ...vault.permissions[origin], accountIds } },
        }));
        let queue = Promise.resolve();
        vi.spyOn(controller.permissionCoordinator, 'mutate').mockImplementation((patch) => {
            const turn = queue.then(async () => {
                await new Promise((resolve) => setTimeout(resolve));
                const live = controller.vault.unlockedState!;
                const { patched, result } = await patch({ ...live, networkData: {} } as unknown as VaultPlaintext);
                controller.vault.unlockedState = { ...live, permissions: patched.permissions };
                return result;
            });
            queue = turn.then(() => undefined);
            return turn;
        });
        const disconnect = (address: string) =>
            controller.pageRpc({ origin, method: 'wallet_disconnectAccounts', params: { addresses: [address] } });

        await Promise.all([disconnect(first), disconnect(second)]);

        expect(controller.vault.unlockedState.permissions[origin].accountIds).toEqual(['account-3']);
    });

    it('rejects disconnect when two wallet rows have the same logical AccountId', async () => {
        const controller = new WalletController();
        (controller as unknown as { initialized: boolean }).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        const publicKey = new Uint8Array(32).fill(4);
        const firstAddress = encodeAddress(publicKey, 42);
        const secondAddress = encodeAddress(publicKey, 0);
        controller.vault.unlockedState = {
            ...makeUnlockedState(),
            accounts: [
                {
                    id: 'account-1',
                    label: 'First',
                    address: firstAddress,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software },
                },
                {
                    id: 'account-2',
                    label: 'Second',
                    address: secondAddress,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software },
                },
            ],
            permissions: {
                'https://dapp.example': {
                    origin: 'https://dapp.example',
                    accountIds: ['account-1', 'account-2'],
                    updatedAt: '2026-01-01T00:00:00.000Z',
                },
            },
        };
        const mutate = vi.spyOn(controller.permissionCoordinator, 'mutate');

        const result = await controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_disconnectAccounts',
            params: { addresses: [firstAddress] },
        });

        expect(result.status).toBe('error');
        expect(mutate).not.toHaveBeenCalled();
    });

    it('returns terminal error immediately when approval window fails to open', async () => {
        localStore[STORAGE_KEYS.encryptedVault] = DUMMY_ENCRYPTED_VAULT;
        vi.mocked(openApprovalWindow).mockRejectedValueOnce(new Error('popup blocked'));
        const controller = new WalletController();
        await controller.init();

        const result = await controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_enable',
            params: { appName: 'Example dApp' },
        });

        expect(result.status).toBe('error');
        if (result.status === 'error') {
            expect(result.error).toBe('Failed to open approval window.');
        }
    });

    it('closes a newly opened approval window when wallet lifecycle reset removes the request', async () => {
        localStore[STORAGE_KEYS.encryptedVault] = DUMMY_ENCRYPTED_VAULT;
        let resolveWindow!: (windowId: number) => void;
        let markWindowOpening!: () => void;
        const windowOpening = new Promise<void>((resolve) => {
            markWindowOpening = resolve;
        });
        vi.mocked(openApprovalWindow).mockImplementationOnce(() => {
            markWindowOpening();
            return new Promise<number>((resolve) => {
                resolveWindow = resolve;
            });
        });
        const controller = new WalletController();
        await controller.init();

        const enabling = controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_enable',
            params: { appName: 'Example dApp' },
        });
        await windowOpening;
        expect(Object.keys(controller.approvalRequests)).toHaveLength(1);

        await controller.approvalStore.resetForWalletLifecycle();
        resolveWindow(777);
        await enabling;

        expect(closeApprovalWindow).toHaveBeenCalledWith(777);
        expect(controller.approvalRequests).toEqual({});
    });

    it('marks pending request as rejected when approval window is closed', async () => {
        localStore[STORAGE_KEYS.encryptedVault] = DUMMY_ENCRYPTED_VAULT;
        vi.mocked(openApprovalWindow).mockResolvedValueOnce(777);
        const controller = new WalletController();
        await controller.init();

        const created = await controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_enable',
            params: { appName: 'Example dApp' },
        });
        expect(created.status).toBe('pending');
        const requestId = (created as { requestId: string }).requestId;

        await controller.handleApprovalWindowClosed(777);

        const polled = await controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_pollRequest',
            params: { requestId },
        });
        expect(polled.status).toBe('rejected');
        if (polled.status === 'rejected') {
            expect(polled.error).toBe('User closed approval window.');
        }
    });

    it('wallet_pollRequest rejects polling from different origin', async () => {
        localStore[STORAGE_KEYS.encryptedVault] = DUMMY_ENCRYPTED_VAULT;
        vi.mocked(openApprovalWindow).mockResolvedValueOnce(777);
        const controller = new WalletController();
        await controller.init();

        const created = await controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_enable',
            params: { appName: 'Example dApp' },
        });
        const requestId = (created as { requestId: string }).requestId;

        const polled = await controller.pageRpc({
            origin: 'https://evil.example',
            method: 'wallet_pollRequest',
            params: { requestId },
        });
        expect(polled.status).toBe('error');
        if (polled.status === 'error') {
            expect(polled.error).toBe('Request not found or expired.');
        }
    });

    it('reopenRequest focuses existing pending window instead of opening duplicates', async () => {
        localStore[STORAGE_KEYS.encryptedVault] = DUMMY_ENCRYPTED_VAULT;
        vi.mocked(openApprovalWindow).mockResolvedValueOnce(123);
        vi.mocked(focusApprovalWindow).mockResolvedValueOnce(true);
        const controller = new WalletController();
        await controller.init();

        const created = await controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_enable',
            params: { appName: 'Example dApp' },
        });
        const requestId = (created as { requestId: string }).requestId;

        await controller.reopenRequest({ requestId });

        expect(focusApprovalWindow).toHaveBeenCalledWith(123);
        expect(openApprovalWindow).toHaveBeenCalledTimes(1);
    });

    it('reopenRequest opens a new window when old one is gone', async () => {
        localStore[STORAGE_KEYS.encryptedVault] = DUMMY_ENCRYPTED_VAULT;
        vi.mocked(openApprovalWindow).mockResolvedValueOnce(100).mockResolvedValueOnce(200);
        vi.mocked(focusApprovalWindow).mockResolvedValueOnce(false);
        const controller = new WalletController();
        await controller.init();

        const created = await controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_enable',
            params: { appName: 'Example dApp' },
        });
        const requestId = (created as { requestId: string }).requestId;
        const reopened = await controller.reopenRequest({ requestId });

        expect(openApprovalWindow).toHaveBeenCalledTimes(2);
        expect(reopened.approvalWindowId).toBe(200);
    });

    it('closes a reopened window when wallet lifecycle reset removes the request', async () => {
        localStore[STORAGE_KEYS.encryptedVault] = DUMMY_ENCRYPTED_VAULT;
        let resolveReopenedWindow!: (windowId: number) => void;
        let markReopenStarted!: () => void;
        const reopenStarted = new Promise<void>((resolve) => {
            markReopenStarted = resolve;
        });
        vi.mocked(openApprovalWindow)
            .mockResolvedValueOnce(100)
            .mockImplementationOnce(() => {
                markReopenStarted();
                return new Promise<number>((resolve) => {
                    resolveReopenedWindow = resolve;
                });
            });
        vi.mocked(focusApprovalWindow).mockResolvedValueOnce(false);
        const controller = new WalletController();
        await controller.init();

        const created = await controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_enable',
            params: { appName: 'Example dApp' },
        });
        const requestId = (created as { requestId: string }).requestId;
        const reopening = controller.reopenRequest({ requestId });
        await reopenStarted;

        await controller.approvalStore.resetForWalletLifecycle();
        resolveReopenedWindow(200);

        await expect(reopening).rejects.toThrow('Failed to open approval window.');
        expect(closeApprovalWindow).toHaveBeenCalledWith(200);
        expect(controller.approvalRequests).toEqual({});
    });

    it('reopenRequest expires stale pending request deterministically', async () => {
        localStore[STORAGE_KEYS.encryptedVault] = DUMMY_ENCRYPTED_VAULT;
        vi.mocked(openApprovalWindow).mockResolvedValueOnce(999);
        const controller = new WalletController();
        await controller.init();

        const created = await controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_enable',
            params: { appName: 'Example dApp' },
        });
        const requestId = (created as { requestId: string }).requestId;
        const map = (controller as unknown as { approvalRequests: Record<string, ApprovalRequestRecord> })
            .approvalRequests;
        map[requestId] = {
            ...map[requestId],
            expiresAt: Date.now() - 1,
        };

        await expect(controller.reopenRequest({ requestId })).rejects.toThrow('Request expired.');

        const polled = await controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_pollRequest',
            params: { requestId },
        });
        expect(polled.status).toBe('error');
        if (polled.status === 'error') {
            expect(polled.error).toBe('Request expired.');
        }
    });

    it('skips password for sign approvals when wallet is already unlocked', async () => {
        vi.mocked(isOriginAllowed).mockReturnValue(true);
        vi.mocked(canOriginAccessAddress).mockReturnValue(true);

        const now = Date.now();
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = {
            ...makeUnlockedState(),
            accounts: [
                {
                    id: 'acc_1',
                    label: 'Main',
                    address: 'ADDR_A',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software },
                },
            ],
            permissions: {
                'https://dapp.example': {
                    origin: 'https://dapp.example',
                    accountIds: ['acc_1'],
                    updatedAt: '2026-01-01T00:00:00.000Z',
                },
            },
        };
        controller.vault.signingKeys = new Map();
        (controller as any).approvalRequests = {
            req_sign_1: {
                id: 'req_sign_1',
                kind: APPROVAL_KIND.sign_raw,
                origin: 'https://dapp.example',
                status: 'pending',
                approvalWindowId: 77,
                createdAt: now,
                updatedAt: now,
                expiresAt: now + 60_000,
                data: {
                    request: {
                        address: 'ADDR_A',
                        data: '0x1234',
                        type: 'bytes',
                    },
                },
            },
        };

        const result = await controller.approveRequest({ requestId: 'req_sign_1' });
        if (result.status === 'error') {
            expect(result.error).not.toBe('Password is required.');
        }
    });

    it('keeps ledger sign request pending on action-required ledger errors', async () => {
        vi.mocked(isOriginAllowed).mockReturnValue(true);
        vi.mocked(canOriginAccessAddress).mockReturnValue(true);

        const now = Date.now();
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = {
            ...makeUnlockedState(),
            accounts: [
                {
                    id: 'acc_ledger',
                    label: 'Ledger',
                    address: 'ADDR_LEDGER',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: {
                        kind: KIND.ledger,
                        publicKeyHex: `0x${'11'.repeat(32)}`,
                        derivationPath: `m/44'/354'/0'/0'/0'`,
                        ledgerAccountIndex: 0,
                        ledgerAddressOffset: 0,
                    },
                },
            ],
            permissions: {
                'https://dapp.example': {
                    origin: 'https://dapp.example',
                    accountIds: ['acc_ledger'],
                    updatedAt: '2026-01-01T00:00:00.000Z',
                },
            },
        };
        controller.vault.signingKeys = new Map();
        (controller as any).approvalRequests = {
            req_ledger_1: {
                id: 'req_ledger_1',
                kind: APPROVAL_KIND.sign_raw,
                origin: 'https://dapp.example',
                status: 'pending',
                approvalWindowId: 91,
                createdAt: now,
                updatedAt: now,
                expiresAt: now + 60_000,
                data: {
                    verificationContext: DEFAULT_NETWORK,
                    request: {
                        address: 'ADDR_LEDGER',
                        data: '0x1234',
                        type: 'bytes',
                    },
                },
            },
        };

        vi.spyOn(controller as any, 'createAdapterFromUnlockedState').mockReturnValue({
            isHardware: true,
            signRaw: vi.fn(async () => {
                throw Object.assign(new Error('Ledger is busy with another request.'), {
                    code: LEDGER_ERROR.DEVICE_BUSY,
                    errorCode: LEDGER_ERROR.DEVICE_BUSY,
                });
            }),
            signPayload: vi.fn(async () => '0xsig'),
        });

        await expect(controller.approveRequest({ requestId: 'req_ledger_1' })).rejects.toMatchObject({
            code: LEDGER_ERROR.DEVICE_BUSY,
        });

        const record = (controller as any).approvalRequests.req_ledger_1 as ApprovalRequestRecord;
        expect(record.status).toBe('pending');
        expect(record.approvalWindowId).toBe(91);
    });
});

describe('Custom Extrinsic dev mode guards', () => {
    it('rejects estimateCustomExtrinsicFee when developer mode is off', async () => {
        localStore[STORAGE_KEYS.encryptedVault] = DUMMY_ENCRYPTED_VAULT;
        const controller = new WalletController();
        await controller.init();

        const state = makeUnlockedState();
        state.settings.developerMode = false;
        vi.spyOn((controller as any).vault, 'requireUnlockedState').mockReturnValue(state);
        (controller as any).initialized = true;

        await expect(
            controller.estimateCustomExtrinsicFee({ fromAddress: '5GrwvaEF', callDataHex: '0x0400' }),
        ).rejects.toThrow('Developer Mode is not enabled.');
    });

    it('rejects submitCustomExtrinsic when developer mode is off', async () => {
        localStore[STORAGE_KEYS.encryptedVault] = DUMMY_ENCRYPTED_VAULT;
        const controller = new WalletController();
        await controller.init();

        const state = makeUnlockedState();
        state.settings.developerMode = false;
        vi.spyOn((controller as any).vault, 'requireUnlockedState').mockReturnValue(state);
        (controller as any).initialized = true;

        await expect(
            controller.submitCustomExtrinsic({ fromAddress: '5GrwvaEF', callDataHex: '0x0400', password: 'test' }),
        ).rejects.toThrow('Developer Mode is not enabled.');
    });

    it('rejects invalid hex in estimateCustomExtrinsicFee', async () => {
        localStore[STORAGE_KEYS.encryptedVault] = DUMMY_ENCRYPTED_VAULT;
        const controller = new WalletController();
        await controller.init();

        const state = makeUnlockedState();
        state.settings.developerMode = true;
        vi.spyOn((controller as any).vault, 'requireUnlockedState').mockReturnValue(state);
        (controller as any).initialized = true;

        await expect(
            controller.estimateCustomExtrinsicFee({ fromAddress: '5GrwvaEF', callDataHex: 'not-hex' }),
        ).rejects.toThrow('Invalid hex format');

        await expect(
            controller.estimateCustomExtrinsicFee({ fromAddress: '5GrwvaEF', callDataHex: '0x0' }),
        ).rejects.toThrow('too short');

        await expect(
            controller.estimateCustomExtrinsicFee({ fromAddress: '5GrwvaEF', callDataHex: '0x12345' }),
        ).rejects.toThrow('even length');
    });

    it('rejects multisig account in submitCustomExtrinsic', async () => {
        localStore[STORAGE_KEYS.encryptedVault] = DUMMY_ENCRYPTED_VAULT;
        const controller = new WalletController();
        await controller.init();

        const state = makeUnlockedState();
        state.settings.developerMode = true;
        state.accounts = [
            {
                id: 'acc_ms',
                address: '5Multisig',
                label: 'My Multisig',
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: KIND.multisig, signatories: ['5A', '5B'], threshold: 2 },
            },
        ];
        vi.spyOn((controller as any).vault, 'requireUnlockedState').mockReturnValue(state);
        (controller as any).initialized = true;

        await expect(
            controller.submitCustomExtrinsic({ fromAddress: '5Multisig', callDataHex: '0x0400', password: 'test' }),
        ).rejects.toThrow('Multisig accounts cannot submit');
    });

    it('rejects watch-only account in submitCustomExtrinsic', async () => {
        localStore[STORAGE_KEYS.encryptedVault] = DUMMY_ENCRYPTED_VAULT;
        const controller = new WalletController();
        await controller.init();

        const state = makeUnlockedState();
        state.settings.developerMode = true;
        state.accounts = [
            {
                id: 'acc_watch',
                address: '5Watch',
                label: 'Watch',
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: KIND.watch_only },
            },
        ];
        vi.spyOn((controller as any).vault, 'requireUnlockedState').mockReturnValue(state);
        (controller as any).initialized = true;

        await expect(
            controller.submitCustomExtrinsic({ fromAddress: '5Watch', callDataHex: '0x0400', password: 'test' }),
        ).rejects.toThrow(APPROVAL_ERROR_MESSAGES.watchOnlyCannotSign);
    });
});

describe('Developer Mode network reset on disable', () => {
    const TESTNET_PRESET = NETWORK_PRESETS.find((p) => p.id === 'testnet')!;

    it('resets to default network when disabling dev mode on Testnet', async () => {
        const controller = new WalletController();
        (controller as any).initialized = true;
        const state = makeUnlockedState();
        state.settings.network = {
            name: TESTNET_PRESET.label,
            rpcEndpoint: TESTNET_PRESET.rpcEndpoint,
            genesisHash: TESTNET_PRESET.genesisHash,
            chainId: TESTNET_PRESET.chainId,
        };
        controller.vault.unlockedState = state;
        vi.spyOn(controller.permissionCoordinator, 'mutate').mockImplementation(async (patch) => {
            const { patched, result } = await patch(state as unknown as VaultPlaintext);
            controller.vault.unlockedState = patched as unknown as VaultUnlockedState;
            return result;
        });
        vi.spyOn(controller, 'getPopupState').mockReturnValue({} as any);
        vi.spyOn(controller, 'syncDevModeBadge').mockImplementation(() => {});
        vi.spyOn(controller, 'syncVerboseLogging').mockImplementation(() => {});
        const updateNetworkSpy = vi.spyOn(controller, 'updateNetwork').mockResolvedValue({} as any);

        await controller.updateDeveloperMode({ enabled: false });

        expect(updateNetworkSpy).toHaveBeenCalledWith(
            expect.objectContaining({
                rpcEndpoint: DEFAULT_NETWORK.rpcEndpoint,
            }),
        );
    });

    it('preserves network when disabling dev mode on a standard Finney preset', async () => {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.unlockedState = makeUnlockedState();
        vi.spyOn(controller.permissionCoordinator, 'mutate').mockImplementation(async (patch) => {
            const { patched, result } = await patch(controller.vault.unlockedState as unknown as VaultPlaintext);
            controller.vault.unlockedState = patched as unknown as VaultUnlockedState;
            return result;
        });
        vi.spyOn(controller, 'getPopupState').mockReturnValue({} as any);
        vi.spyOn(controller, 'syncDevModeBadge').mockImplementation(() => {});
        vi.spyOn(controller, 'syncVerboseLogging').mockImplementation(() => {});
        const updateNetworkSpy = vi.spyOn(controller, 'updateNetwork').mockResolvedValue({} as any);

        await controller.updateDeveloperMode({ enabled: false });

        expect(updateNetworkSpy).not.toHaveBeenCalled();
    });

    it('zeroizes Developer Mode keys when wallet lifecycle state is reset', () => {
        const controller = new WalletController();
        const publicKey = new Uint8Array(32).fill(7);
        const secretKey = new Uint8Array(64).fill(9);
        controller.enabledDevAccounts.add('alice');
        controller.devSigningKeys.set('dev-address', {
            address: 'dev-address',
            publicKey,
            secretKey,
            cryptoType: 'sr25519',
        });

        controller.resetTransientControllerState();

        expect(controller.enabledDevAccounts.size).toBe(0);
        expect(controller.devSigningKeys.size).toBe(0);
        expect([...publicKey]).toEqual(new Array(32).fill(0));
        expect([...secretKey]).toEqual(new Array(64).fill(0));
    });
});
