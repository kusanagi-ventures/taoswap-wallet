/**
 * Unit tests for controller-gaps (src/background/controller/__tests__/controller-gaps.test.ts).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeAddress } from '@polkadot/util-crypto';
import {
    APPROVAL_KIND,
    KIND,
    type ApprovalRequestRecord,
    type EncryptedVault,
    type VaultAccount,
    type VaultPlaintext,
    type VaultUnlockedState,
} from '../../../shared/types';
import {
    DEFAULT_NETWORK,
    DEV_ACCOUNTS_STORAGE_KEY,
    SESSION_KEYS,
    STORAGE_KEYS,
    PENDING_RECONCILE_ALARM_NAME,
    PENDING_RECONCILE_INTERVAL_MINUTES,
} from '../../../shared/constants';
import { APPROVAL_ERROR_MESSAGES, CONTRADICTORY_NODE_ERROR } from '../../../shared/tx-messages';
import { WalletController } from '..';
import { createVaultWithLedgerAccount, allowOriginForAccountIds, unlockVault } from '../../../domain/vault';
import { deriveAddressFromSecret, previewGeneratedAccount } from '../../../domain/accounts';
import {
    fetchAccountTao,
    fetchStakedTaoBatch,
    fetchStakePositions,
    fetchTaoPrice,
    getCachedTaoPrice,
} from '../../balance';
import { getFinalizedBlockHeader } from '../../rpc';
import type { PendingMultisigOp } from '../../../shared/types';
import { focusApprovalWindow, openApprovalWindow } from '../../../platform/windows';
import { createUnlockSession, decryptVault, encryptVault } from '../../../domain/crypto';
import { setSessionStorageValue, setSessionStorageValues } from '../../../platform/storage';
import { showNotification } from '../../../platform/notifications';
import { queryChainProxies } from '../../proxy-chain';
import { scheduleAlarm, clearAlarm } from '../../../platform/alarms';
import * as multisigModule from '../multisig';
import * as announcementModule from '../announcements';

const localStore: Record<string, unknown> = {};
const sessionStore: Record<string, unknown> = {};
const CONNECT_ACCOUNT_ADDRESS = encodeAddress(new Uint8Array(32).fill(21), 42);
const SECOND_CONNECT_ACCOUNT_ADDRESS = encodeAddress(new Uint8Array(32).fill(22), 42);
const SHORT = { side: 'short', netuid: 66, taoValue: 60, rootBacked: false };
const { mockDebug, isRefusedNodeMock, getOrderValidatorNameMock } = vi.hoisted(() => ({
    getOrderValidatorNameMock: vi.fn(),
    mockDebug: vi.fn(),
    isRefusedNodeMock: vi.fn(() => false),
}));

const DUMMY_ENCRYPTED_VAULT: EncryptedVault = {
    version: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
    kdf: { algorithm: 'PBKDF2', hash: 'SHA-256', iterations: 600_000, salt: 'AA==' },
    cipher: { algorithm: 'AES-GCM', iv: 'AA==' },
    ciphertext: 'AA==',
};

function makeAccount(id: string, address: string, label = id): VaultAccount {
    return {
        id,
        label,
        address,
        createdAt: '2026-01-01T00:00:00.000Z',
        signer: {
            kind: KIND.software,
            mnemonic: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
        },
    };
}

function makePlainVault(accounts: VaultAccount[] = []): VaultPlaintext {
    return {
        version: 1,
        updatedAt: '2026-01-01T00:00:00.000Z',
        settings: { autoLockMinutes: 15, network: { ...DEFAULT_NETWORK } },
        accounts,
        permissions: {},
        networkData: {},
    };
}

function makeUnlockedState(accounts: VaultAccount[] = []): VaultUnlockedState {
    return {
        version: 1,
        updatedAt: '2026-01-01T00:00:00.000Z',
        settings: { autoLockMinutes: 15, network: { ...DEFAULT_NETWORK } },
        accounts: accounts.map((account) => ({
            id: account.id,
            label: account.label,
            address: account.address,
            createdAt: account.createdAt,
            signer: account.signer.kind === KIND.software ? { kind: KIND.software } : account.signer,
        })),
        permissions: {},
        proxyRelationships: [],
        pendingAnnouncements: [],
        pendingOperations: [],
        pureProxyMetas: [],
        multisigCallDataCache: {},
        announcementCallDataCache: {},
    };
}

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
    scheduleAlarm: vi.fn(async () => undefined),
    clearAlarm: vi.fn(async () => undefined),
}));

vi.mock('../../../shared/logger', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../shared/logger')>();
    return { ...actual, debug: mockDebug };
});

vi.mock('../../../platform/windows', () => ({
    openApprovalWindow: vi.fn(async () => 123),
    focusApprovalWindow: vi.fn(async () => true),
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
        createVaultWithGeneratedAccount: vi.fn(),
        createVaultWithImportedAccount: vi.fn(),
        createVaultWithLedgerAccount: vi.fn(async () => ({
            encryptedVault: DUMMY_ENCRYPTED_VAULT,
            vault: makePlainVault([
                {
                    id: 'acct_ledger',
                    label: 'Ledger 0',
                    address: '5Ledger',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: {
                        kind: KIND.ledger,
                        derivationPath: "m/44'/354'/0'/0'/0'",
                        publicKeyHex: `0x${'11'.repeat(32)}`,
                        ledgerAccountIndex: 0,
                        ledgerAddressOffset: 0,
                    },
                },
            ]),
        })),
        addImportedAccountToVault: vi.fn(),
        addLedgerAccountToVault: vi.fn(),
        addMultisigAccountToVault: vi.fn((vault: VaultPlaintext) => vault),
        deriveMultisigAddress: vi.fn(() => '5Multisig'),
        removeAccountFromVault: vi.fn(),
        renameAccountInVault: vi.fn(),
        revokeOrigin: vi.fn(),
        updateNetwork: vi.fn(),
        updateAutoLockMinutes: vi.fn(),
        unlockVault: vi.fn(),
        lockVaultWithSession: vi.fn(),
        allowOriginForAccountIds: vi.fn((vault: VaultPlaintext, origin: string, ids: string[], appName?: string) => ({
            ...vault,
            permissions: {
                ...vault.permissions,
                [origin]: {
                    origin,
                    accountIds: ids,
                    updatedAt: '2026-01-01T00:00:01.000Z',
                    appName,
                },
            },
            updatedAt: '2026-01-01T00:00:01.000Z',
        })),
        getAllowedAccountIdsForOrigin: vi.fn(() => []),
        isOriginAllowed: vi.fn(() => false),
        canOriginAccessAddress: vi.fn(() => true),
    };
});

vi.mock('../../../domain/crypto', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../domain/crypto')>();
    return {
        createUnlockSession: vi.fn(async () => ({
            key: {} as CryptoKey,
            salt: new Uint8Array(16),
            iterations: 600_000,
        })),
        decryptVaultWithSession: vi.fn(async () => makePlainVault()),
        serializeUnlockSession: vi.fn(async () => ({ key: 'a2V5', salt: 'c2FsdA==', iterations: 600_000 })),
        deserializeUnlockSession: vi.fn(async () => ({
            key: {} as CryptoKey,
            salt: new Uint8Array(16),
            iterations: 600_000,
        })),
        needsIterationUpgrade: vi.fn(() => false),
        upgradeSessionIterations: vi.fn(async () => ({
            encryptedVault: DUMMY_ENCRYPTED_VAULT,
            session: { key: {} as CryptoKey, salt: new Uint8Array(16), iterations: 600_000 },
        })),
        decryptVault: vi.fn(async () => makePlainVault([makeAccount('acct_1', '5Main')])),
        encryptVault: vi.fn(async () => DUMMY_ENCRYPTED_VAULT),
        encryptVaultWithSession: vi.fn(async () => DUMMY_ENCRYPTED_VAULT),
        assertNewPassword: actual.assertNewPassword,
    };
});

vi.mock('../../../domain/accounts', () => ({
    buildSigningKey: vi.fn((account: { address: string }) => ({
        address: account.address,
        publicKey: new Uint8Array(32),
        secretKey: new Uint8Array(64),
    })),
    deriveAddressFromSecret: vi.fn(async () => '5DerivedAddress'),
    previewGeneratedAccount: vi.fn(async () => ({ mnemonic: 'sample words', address: '5PreviewAddress' })),
    toPublicAccountInfo: vi.fn((account: VaultAccount) => ({
        id: account.id,
        label: account.label,
        address: account.address,
        createdAt: account.createdAt,
        signer: account.signer.kind === KIND.software ? { kind: KIND.software } : account.signer,
    })),
    toPublicAccounts: vi.fn(
        (
            accounts: { address: string; label: string; type: 'sr25519' | 'ed25519' }[],
            genesisHash: string | null = null,
        ) => {
            return accounts.map((account) => ({
                address: account.address,
                name: account.label,
                type: account.type,
                genesisHash,
            }));
        },
    ),
}));

vi.mock('../../balance', () => ({
    fetchAccountTao: vi.fn(async (addrs: string[]) =>
        Object.fromEntries(addrs.map((a) => [a, { free: 10_500_000_000n, reserved: 126_000_000n }])),
    ),
    fetchBalances: vi.fn(async (addrs: string[]) => Object.fromEntries(addrs.map((a) => [a, 10_500_000_000n]))),
    fetchStakedTaoBatch: vi.fn(async (addrs: string[]) => Object.fromEntries(addrs.map((a) => [a, 3.25]))),
    fetchStakePositions: vi.fn(async () => []),
    fetchTaoPrice: vi.fn(async () => 455.1),
    getCachedTaoPrice: vi.fn(() => 455.1),
    getSelectedFiatCurrency: vi.fn(() => 'usd'),
    assertColdkey: vi.fn(),
}));

vi.mock('../../root-rewards', () => ({
    fetchRootRewards: vi.fn(async (addrs: string[]) => Object.fromEntries(addrs.map((a) => [a, 0.5]))),
}));

vi.mock('../../validator-data', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../validator-data')>()),
    getOrderValidatorName: getOrderValidatorNameMock,
}));

vi.mock('../../lending', () => ({
    fetchLendingPositions: vi.fn(async (addrs: string[]) => Object.fromEntries(addrs.map((a) => [a, [SHORT]]))),
}));

vi.mock('../../chain', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../chain')>()),
    isRefusedNode: isRefusedNodeMock,
}));

vi.mock('../../rpc', () => ({
    wsRpcCall: vi.fn(),
    closeConnection: vi.fn(),
    getFinalizedBlockHeader: vi.fn(async () => null),
}));

vi.mock('../../../platform/notifications', () => ({
    showNotification: vi.fn(),
}));

vi.mock('../../proxy-chain', () => ({
    queryChainProxies: vi.fn(async () => []),
}));

vi.mock('../../signing', () => ({
    signPayloadUnified: vi.fn(async () => ({ signature: '0xsig', signedTransaction: '0xtx' })),
    SoftwareSignerAdapter: class {
        readonly isHardware = false;
        async signRaw(_request: unknown, _network: unknown) {
            return '0x';
        }
        async signPayload() {
            return { signature: '0x' };
        }
    },
    LedgerSignerAdapter: class {
        readonly isHardware = true;
        async signRaw(_request: unknown, _network: unknown) {
            return '0x';
        }
        async signPayload() {
            return { signature: '0x' };
        }
    },
}));

function setupInitializedController(): WalletController {
    const controller = new WalletController();
    (controller as unknown as { initialized: boolean }).initialized = true;
    return controller;
}

function pendingConnectRequest(origin = 'https://dapp.example'): ApprovalRequestRecord {
    const now = Date.now();
    return {
        id: 'req_connect',
        kind: APPROVAL_KIND.connect,
        origin,
        status: 'pending',
        approvalWindowId: 456,
        createdAt: now,
        updatedAt: now,
        expiresAt: now + 60_000,
        data: {},
    };
}

describe('WalletController method gaps', () => {
    beforeEach(() => {
        for (const key of Object.keys(localStore)) delete localStore[key];
        for (const key of Object.keys(sessionStore)) delete sessionStore[key];
        vi.clearAllMocks();
    });

    it('deleteWallet commits through the permission coordinator and returns empty state', async () => {
        const controller = setupInitializedController();
        const deleteSpy = vi.spyOn(controller.permissionCoordinator, 'deleteWallet');
        const getStateSpy = vi.spyOn(controller, 'getPopupState');

        const state = await controller.deleteWallet({});

        expect(deleteSpy).toHaveBeenCalled();
        expect(getStateSpy).toHaveBeenCalled();
        expect(state.hasVault).toBe(false);
    });

    it('passes password verification into the same coordinated wallet deletion', async () => {
        const controller = setupInitializedController();
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        const verifySpy = vi.spyOn(controller.vault, 'verifyPassword').mockResolvedValue(undefined);
        const deleteSpy = vi.spyOn(controller.permissionCoordinator, 'deleteWallet').mockResolvedValue(undefined);

        await controller.deleteWallet({ password: 'CurrentPass123' });

        expect(deleteSpy).toHaveBeenCalledWith('CurrentPass123');
        expect(verifySpy).not.toHaveBeenCalled();
    });

    it('keeps deleteWallet successful when lockout cleanup fails after the vault commit', async () => {
        const controller = setupInitializedController();
        vi.spyOn(controller.vault, 'persistLockout').mockRejectedValueOnce(new Error('lockout storage failed'));

        await expect(controller.deleteWallet({})).resolves.toMatchObject({
            hasVault: false,
        });
    });

    it('exportBackup returns encrypted vault envelope', async () => {
        const controller = setupInitializedController();
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        vi.mocked(unlockVault).mockResolvedValue({
            vault: makePlainVault([makeAccount('acct_1', '5Main')]),
            session: { key: {} as CryptoKey, salt: new Uint8Array(16), iterations: 600_000 },
        });

        const backup = await controller.exportBackup({ password: 'StrongPass123' });

        expect(backup.format).toBe('taoapp-wallet-backup');
        expect(backup.accountCount).toBe(1);
        expect(backup.vault).toEqual(DUMMY_ENCRYPTED_VAULT);
    });

    it('exportBackup rejects weak custom password', async () => {
        const controller = setupInitializedController();
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        vi.mocked(unlockVault).mockResolvedValue({
            vault: makePlainVault([makeAccount('acct_1', '5Main')]),
            session: { key: {} as CryptoKey, salt: new Uint8Array(16), iterations: 600_000 },
        });

        await expect(
            controller.exportBackup({
                password: 'StrongPass1!',
                customPassword: 'weak',
            }),
        ).rejects.toThrow(/8 characters/i);
    });

    it('exportBackup throws when vault is unavailable', async () => {
        const controller = setupInitializedController();
        await expect(controller.exportBackup({ password: 'pass' })).rejects.toThrow('Wallet vault not initialized');
    });

    it('restoreBackup restores vault and resets session data', async () => {
        localStore[STORAGE_KEYS.multisigCallCache] = { stale: '0x00' };
        localStore[STORAGE_KEYS.callDataShadow] = { stale: 'ciphertext' };
        localStore[DEV_ACCOUNTS_STORAGE_KEY] = ['alice'];
        const controller = setupInitializedController();
        const replaceSpy = vi.spyOn(controller.permissionCoordinator, 'replaceWalletVault');
        const persistLockoutSpy = vi.spyOn(controller.vault, 'persistLockout').mockResolvedValue(undefined);
        const touchSpy = vi.spyOn(controller.vault, 'touchActivity').mockResolvedValue(undefined);

        const state = await controller.restoreBackup({
            password: 'StrongPass123',
            newPassword: 'NewStrong456!',
            backup: {
                format: 'taoapp-wallet-backup',
                version: 1,
                createdAt: '2026-01-01T00:00:00.000Z',
                accountCount: 1,
                vault: DUMMY_ENCRYPTED_VAULT,
            },
        });

        expect(decryptVault).toHaveBeenCalled();
        expect(replaceSpy).toHaveBeenCalled();
        expect(setSessionStorageValues).toHaveBeenCalledWith(
            expect.objectContaining({
                [SESSION_KEYS.unlockSession]: null,
                [SESSION_KEYS.passwordRememberedAt]: null,
                [SESSION_KEYS.lastNetwork]: controller.vault.requireUnlockedState().settings.network,
            }),
        );
        expect(controller.lastNetwork).toEqual(controller.vault.requireUnlockedState().settings.network);
        expect(localStore[STORAGE_KEYS.multisigCallCache]).toBeUndefined();
        expect(localStore[STORAGE_KEYS.callDataShadow]).toBeUndefined();
        expect(localStore[DEV_ACCOUNTS_STORAGE_KEY]).toBeUndefined();
        expect(persistLockoutSpy).toHaveBeenCalled();
        expect(touchSpy).toHaveBeenCalled();
        expect(state.hasVault).toBe(true);
        expect(state.isLocked).toBe(false);
    });

    it('opens the session of a restored wallet with the password that encrypts it, spaces around it left out', async () => {
        const controller = setupInitializedController();
        await controller.restoreBackup({
            password: 'StrongPass123',
            newPassword: 'NewStrong456! ',
            backup: {
                format: 'taoapp-wallet-backup',
                version: 1,
                createdAt: '2026-01-01T00:00:00.000Z',
                accountCount: 1,
                vault: DUMMY_ENCRYPTED_VAULT,
            },
        });
        expect(vi.mocked(encryptVault).mock.lastCall![1]).toBe('NewStrong456!');
        expect(vi.mocked(createUnlockSession).mock.lastCall![0]).toBe('NewStrong456!');
    });

    it('keeps restoreBackup successful when lockout cleanup fails after the vault commit', async () => {
        const controller = setupInitializedController();
        vi.spyOn(controller.vault, 'persistLockout').mockRejectedValueOnce(new Error('lockout storage failed'));

        await expect(
            controller.restoreBackup({
                password: 'StrongPass123',
                newPassword: 'NewStrong456!',
                backup: {
                    format: 'taoapp-wallet-backup',
                    version: 1,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    accountCount: 1,
                    vault: DUMMY_ENCRYPTED_VAULT,
                },
            }),
        ).resolves.toMatchObject({
            hasVault: true,
            isLocked: false,
        });
    });

    it('restoreBackup rejects weak new password', async () => {
        const controller = setupInitializedController();
        await expect(
            controller.restoreBackup({
                password: 'StrongPass1!',
                newPassword: 'weak',
                backup: {
                    format: 'taoapp-wallet-backup',
                    version: 1,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    accountCount: 1,
                    vault: DUMMY_ENCRYPTED_VAULT,
                },
            }),
        ).rejects.toThrow(/8 characters/i);
    });

    it('restoreBackup rejects invalid backup payload', async () => {
        const controller = setupInitializedController();
        await expect(
            controller.restoreBackup({ password: 'x', newPassword: 'y', backup: null as unknown as never }),
        ).rejects.toThrow('Backup file is invalid.');
    });

    it('restoreBackup with keep-current uses existing session', async () => {
        const controller = setupInitializedController();
        const mockSession = { key: {} as CryptoKey, salt: new Uint8Array(16), iterations: 600_000 };
        controller.vault.unlockSession = mockSession;
        vi.spyOn(controller.vault, 'clearUnlockSession').mockResolvedValue(undefined);
        vi.spyOn(controller.vault, 'persistLockout').mockResolvedValue(undefined);
        vi.spyOn(controller.vault, 'touchActivity').mockResolvedValue(undefined);

        const state = await controller.restoreBackup({
            password: 'StrongPass123',
            backup: {
                format: 'taoapp-wallet-backup',
                version: 1,
                createdAt: '2026-01-01T00:00:00.000Z',
                accountCount: 1,
                vault: DUMMY_ENCRYPTED_VAULT,
            },
        });

        expect(state.hasVault).toBe(true);
        expect(state.isLocked).toBe(false);
        expect(controller.vault.unlockSession).toBe(mockSession);
    });

    it('restoreBackup without newPassword throws when wallet is locked', async () => {
        const controller = setupInitializedController();
        controller.vault.unlockSession = null;

        await expect(
            controller.restoreBackup({
                password: 'StrongPass123',
                backup: {
                    format: 'taoapp-wallet-backup',
                    version: 1,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    accountCount: 1,
                    vault: DUMMY_ENCRYPTED_VAULT,
                },
            }),
        ).rejects.toThrow('Wallet must be unlocked to keep current password.');
    });

    describe('verified pending snapshot reset on wallet swap (SSOT)', () => {
        const validBackup = {
            format: 'taoapp-wallet-backup' as const,
            version: 1 as const,
            createdAt: '2026-01-01T00:00:00.000Z',
            accountCount: 1,
            vault: DUMMY_ENCRYPTED_VAULT,
        };

        function seedVerifiedSnapshot(controller: WalletController): void {
            Object.assign(controller as unknown as Record<string, unknown>, {
                verifiedMultisigOps: { '5Old': [] as PendingMultisigOp[] },
                verifiedOpsCount: 7,
                pendingVerified: true,
                currentBlock: 123,
            });
            (controller as unknown as Record<string, unknown>).optimisticallyRemovedOps = new Map([
                ['5Addr:0xaa', Date.now()],
            ]);
        }

        it('resetTransientControllerState clears the verified pending snapshot', () => {
            const controller = setupUnlockedForReconcile();
            seedVerifiedSnapshot(controller);

            controller.resetTransientControllerState();

            const state = controller.getPopupState();
            expect(state.pendingVerified).toBe(false);
            expect(state.pendingCount).toBe(0);
            expect(state.pendingMultisigOps).toEqual({});
            expect(state.currentBlock).toBe(null);
            expect((controller as unknown as Record<string, unknown>).optimisticallyRemovedOps).toEqual(new Map());
        });

        it('restoreBackup returns a clean snapshot, never the previous wallet counts', async () => {
            const controller = setupInitializedController();
            vi.spyOn(controller.vault, 'clearUnlockSession').mockResolvedValue(undefined);
            vi.spyOn(controller.vault, 'persistLockout').mockResolvedValue(undefined);
            vi.spyOn(controller.vault, 'touchActivity').mockResolvedValue(undefined);
            seedVerifiedSnapshot(controller);

            const state = await controller.restoreBackup({
                password: 'StrongPass123',
                newPassword: 'NewStrong456!',
                backup: validBackup,
            });

            expect(state.pendingVerified).toBe(false);
            expect(state.pendingCount).toBe(0);
            expect(state.pendingMultisigOps).toEqual({});
            expect(state.currentBlock).toBe(null);
        });

        it('restoreBackup folds the WAL shadow into the restored vault (reconcileCallDataShadow)', async () => {
            const controller = setupInitializedController();
            vi.spyOn(controller.vault, 'clearUnlockSession').mockResolvedValue(undefined);
            vi.spyOn(controller.vault, 'persistLockout').mockResolvedValue(undefined);
            vi.spyOn(controller.vault, 'touchActivity').mockResolvedValue(undefined);
            const shadowSpy = vi.spyOn(multisigModule, 'reconcileCallDataShadow').mockResolvedValue(undefined);

            await controller.restoreBackup({
                password: 'StrongPass123',
                newPassword: 'NewStrong456!',
                backup: validBackup,
            });

            expect(shadowSpy).toHaveBeenCalledTimes(1);
        });
    });

    it('getPortfolio returns balances and price', async () => {
        const controller = setupInitializedController();
        controller.vault.unlockedState = makeUnlockedState([makeAccount('acct_1', '5Main')]);

        const portfolio = await controller.getPortfolio({
            address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
        });

        expect(fetchTaoPrice).toHaveBeenCalled();
        expect(portfolio).toMatchObject({
            available: 10.5,
            reserved: 0.126,
            staked: 3.25,
            rewards: 0.5,
            lending: [SHORT],
            taoPriceInFiat: 455.1,
            fiatCurrency: 'usd',
        });
    });

    it('gives the balances without the price of a site that does not answer', async () => {
        const controller = setupInitializedController();
        controller.vault.unlockedState = makeUnlockedState([makeAccount('acct_1', CONNECT_ACCOUNT_ADDRESS)]);
        vi.mocked(fetchTaoPrice).mockReturnValue(new Promise(() => {}));
        vi.mocked(getCachedTaoPrice).mockReturnValue(null);
        vi.mocked(fetchStakePositions).mockResolvedValue([]);
        const address = CONNECT_ACCOUNT_ADDRESS;
        try {
            const answers = await Promise.all([
                controller.getPortfolio({ address }),
                controller.getPortfolioAggregate({ addresses: [address] }),
                controller.getStakePositions({ address }),
            ]);
            for (const answer of answers) expect(answer).toMatchObject({ taoPriceInFiat: null, fiatCurrency: 'usd' });
            expect(answers[0]).toMatchObject({ available: 10.5, staked: 3.25 });
        } finally {
            vi.mocked(fetchTaoPrice).mockImplementation(async () => 455.1);
            vi.mocked(getCachedTaoPrice).mockImplementation(() => 455.1);
        }
    });

    it('sends the price to the popup when it comes, and only when it changed', async () => {
        const controller = setupInitializedController();
        const broadcast = vi.spyOn(controller, 'broadcastState').mockImplementation(() => undefined);

        controller.refreshTaoPrice();
        await Promise.resolve();
        expect(broadcast).not.toHaveBeenCalled();

        vi.mocked(getCachedTaoPrice).mockReturnValueOnce(null);
        controller.refreshTaoPrice();
        await vi.waitFor(() => expect(broadcast).toHaveBeenCalledTimes(1));
    });

    it('getPortfolio throws when wallet is locked', async () => {
        const controller = setupInitializedController();
        await expect(controller.getPortfolio({ address: '5Main' })).rejects.toThrow('Wallet is locked');
    });

    it('getPortfolioAggregate returns accounts with correct available/staked and price', async () => {
        const controller = setupInitializedController();
        controller.vault.unlockedState = makeUnlockedState([makeAccount('acct_1', '5Main')]);

        const result = await controller.getPortfolioAggregate({ addresses: ['5Main'] });

        expect(fetchAccountTao).toHaveBeenCalled();
        expect(fetchStakedTaoBatch).toHaveBeenCalled();
        expect(fetchTaoPrice).toHaveBeenCalled();
        expect(result.accounts).toHaveLength(1);
        expect(result.accounts[0].address).toBe('5Main');
        expect(result.accounts[0].available).toBeCloseTo(10.5, 1);
        expect(result.accounts[0].staked).toBe(3.25);
        expect(result.accounts[0].lending).toEqual([SHORT]);
        expect(result.taoPriceInFiat).toBe(455.1);
        expect(result.fiatCurrency).toBe('usd');
    });

    it('leaves what it could not read unknown, and says the node is out of reach when nothing came', async () => {
        const controller = setupInitializedController();
        controller.vault.unlockedState = makeUnlockedState([makeAccount('acct_1', CONNECT_ACCOUNT_ADDRESS)]);
        const address = CONNECT_ACCOUNT_ADDRESS;
        vi.mocked(fetchStakedTaoBatch).mockResolvedValue({ [address]: null });
        try {
            const partial = await controller.getPortfolio({ address });
            expect(partial).toMatchObject({ available: 10.5, staked: null, source: 'rpc' });
            expect(partial.error).toBeUndefined();

            vi.mocked(fetchAccountTao).mockResolvedValue({ [address]: null });
            const nothing = { available: null, reserved: null, staked: null };
            const error = 'RPC endpoint unavailable.';
            await expect(controller.getPortfolio({ address })).resolves.toMatchObject({ ...nothing, error });
            await expect(controller.getPortfolioAggregate({ addresses: [address] })).resolves.toMatchObject({
                accounts: [nothing],
                error,
            });

            isRefusedNodeMock.mockReturnValue(true);
            const refused = { error: CONTRADICTORY_NODE_ERROR };
            await expect(controller.getPortfolio({ address })).resolves.toMatchObject(refused);
            await expect(controller.getPortfolioAggregate({ addresses: [address] })).resolves.toMatchObject(refused);
        } finally {
            isRefusedNodeMock.mockReturnValue(false);
            vi.mocked(fetchStakedTaoBatch).mockImplementation(async (addrs) =>
                Object.fromEntries(addrs.map((a) => [a, 3.25])),
            );
            vi.mocked(fetchAccountTao).mockImplementation(async (addrs) =>
                Object.fromEntries(addrs.map((a) => [a, { free: 10_500_000_000n, reserved: 126_000_000n }])),
            );
        }
    });

    it('getPortfolioAggregate returns empty for no addresses', async () => {
        const controller = setupInitializedController();
        controller.vault.unlockedState = makeUnlockedState([makeAccount('acct_1', '5Main')]);

        const result = await controller.getPortfolioAggregate({ addresses: [] });
        expect(result.accounts).toEqual([]);
        expect(result.taoPriceInFiat).toBeNull();
        expect(result.fiatCurrency).toBe('usd');
    });

    it('getPortfolioAggregate works without unlocked vault (fallback to lastNetwork)', async () => {
        const controller = setupInitializedController();
        controller.vault.unlockedState = null as unknown as VaultUnlockedState;

        const result = await controller.getPortfolioAggregate({ addresses: ['5Main'] });

        expect(fetchAccountTao).toHaveBeenCalled();
        expect(fetchStakedTaoBatch).toHaveBeenCalled();
        expect(result.accounts).toHaveLength(1);
        expect(result.accounts[0].address).toBe('5Main');
    });

    it('names the validator of an order while the wallet is locked, on the network it was left on', async () => {
        const controller = setupInitializedController();
        controller.vault.unlockedState = null as unknown as VaultUnlockedState;
        controller.lastNetwork = { ...DEFAULT_NETWORK, rpcEndpoint: 'wss://last:443' };
        getOrderValidatorNameMock.mockResolvedValue('Alice');

        expect(await controller.getOrderValidatorName({ hotkey: '5Hot', account: '5Main' })).toBe('Alice');
        expect(getOrderValidatorNameMock).toHaveBeenCalledWith('5Hot', '5Main', 'wss://last:443');
    });

    it('getPortfolioAggregate uses explicit rpcEndpoint from payload when provided', async () => {
        const controller = setupInitializedController();
        controller.vault.unlockedState = makeUnlockedState([makeAccount('acct_1', '5Main')]);

        await controller.getPortfolioAggregate({
            addresses: ['5Main'],
            rpcEndpoint: 'wss://custom-endpoint:443',
        });

        expect(fetchAccountTao).toHaveBeenCalledWith(['5Main'], 'wss://custom-endpoint:443');
        expect(fetchStakedTaoBatch).toHaveBeenCalledWith(['5Main'], 'wss://custom-endpoint:443');
    });

    it('createWalletWithLedgerAccount initializes unlocked wallet state', async () => {
        const controller = setupInitializedController();
        const touchSpy = vi.spyOn(controller.vault, 'touchActivity').mockResolvedValue(undefined);

        const state = await controller.createWalletWithLedgerAccount({
            password: 'StrongPass123',
            address: '5Ledger',
            publicKeyHex: `0x${'11'.repeat(32)}`,
            derivationPath: "m/44'/354'/0'/0'/0'",
            ledgerAccountIndex: 0,
            ledgerAddressOffset: 0,
            label: 'Ledger 0',
        });

        expect(createVaultWithLedgerAccount).toHaveBeenCalled();
        expect(touchSpy).toHaveBeenCalled();
        expect(state.hasVault).toBe(true);
        expect(state.isLocked).toBe(false);
    });

    it('previewGenerateAccount and deriveAddress delegate to domain/accounts', async () => {
        const controller = setupInitializedController();

        const preview = await controller.previewGenerateAccount();
        const derived = await controller.deriveAddress({ mnemonic: 'test words' });

        expect(previewGeneratedAccount).toHaveBeenCalled();
        expect(deriveAddressFromSecret).toHaveBeenCalledWith('test words', 'sr25519', {
            deriveProfileAddress: expect.any(Function),
        });
        expect(preview.address).toBe('5PreviewAddress');
        expect(derived.address).toBe('5DerivedAddress');
    });

    it('getRequest returns existing request and throws for unknown', async () => {
        const controller = setupInitializedController();
        (controller as unknown as { approvalRequests: Record<string, ApprovalRequestRecord> }).approvalRequests = {
            req_connect: pendingConnectRequest(),
        };

        const req = await controller.getRequest({ requestId: 'req_connect' });
        expect(req.id).toBe('req_connect');
        await expect(controller.getRequest({ requestId: 'missing' })).rejects.toThrow('Request not found or expired.');
    });

    it('rejectRequest marks pending request rejected and rejects non-pending', async () => {
        const controller = setupInitializedController();
        const pending = pendingConnectRequest();
        (controller as unknown as { approvalRequests: Record<string, ApprovalRequestRecord> }).approvalRequests = {
            [pending.id]: pending,
        };

        const rejected = await controller.rejectRequest({ requestId: pending.id });
        expect(rejected.status).toBe('rejected');
        expect(rejected.error).toContain('User rejected request');

        (controller as unknown as { approvalRequests: Record<string, ApprovalRequestRecord> }).approvalRequests[
            pending.id
        ] = {
            ...rejected,
            status: 'approved',
        };
        await expect(controller.rejectRequest({ requestId: pending.id })).rejects.toThrow(
            'Approval request is already resolved.',
        );
    });

    it.each([
        ['wallet_enable', { appName: 'Dapp' }],
        ['wallet_getAccounts', undefined],
    ] as const)('%s answers an authorized origin and leaves the auto-lock timer alone', async (method, params) => {
        const controller = setupInitializedController();
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState([makeAccount('acct_1', '5Main')]);
        vi.spyOn(controller.permissionState, 'getEffectiveAccounts').mockReturnValue([
            { address: '5Main', name: 'Main', type: 'sr25519', genesisHash: DEFAULT_NETWORK.genesisHash },
        ]);
        const touchSpy = vi.spyOn(controller.vault, 'touchActivity').mockResolvedValue(undefined);

        const result = await controller.pageRpc({ origin: 'https://dapp.example', method, params });

        expect(result.status).toBe('approved');
        expect(openApprovalWindow).not.toHaveBeenCalled();
        expect(touchSpy).not.toHaveBeenCalled();
    });

    it('wallet_enable reuses pending connect request for same origin', async () => {
        const controller = setupInitializedController();
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState([makeAccount('acct_1', '5Main')]);

        const first = await controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_enable',
            params: {},
        });
        const second = await controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_enable',
            params: {},
        });

        expect(first.status).toBe('pending');
        expect(second.status).toBe('pending');
        expect((second as { requestId: string }).requestId).toBe((first as { requestId: string }).requestId);
        expect(focusApprovalWindow).toHaveBeenCalled();
    });

    it('approveRequest connect flow selects accounts and uses the permission coordinator', async () => {
        const controller = setupInitializedController();
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState([
            makeAccount('acct_1', CONNECT_ACCOUNT_ADDRESS, 'Main'),
            makeAccount('acct_2', SECOND_CONNECT_ACCOUNT_ADDRESS, 'Second'),
        ]);
        controller.vault.unlockSession = { key: {} as CryptoKey, salt: new Uint8Array(16), iterations: 600_000 };
        const mutateSpy = vi.spyOn(controller.permissionCoordinator, 'mutate').mockImplementation(async (patchFn) => {
            const { patched, result } = await patchFn(
                makePlainVault([
                    makeAccount('acct_1', CONNECT_ACCOUNT_ADDRESS, 'Main'),
                    makeAccount('acct_2', SECOND_CONNECT_ACCOUNT_ADDRESS, 'Second'),
                ]),
            );
            controller.vault.unlockedState!.permissions = patched.permissions;
            return result;
        });
        vi.spyOn(controller.vault, 'touchActivity').mockResolvedValue(undefined);

        const request = pendingConnectRequest('https://dapp.example');
        request.data = { appName: 'Dapp' };
        (controller as unknown as { approvalRequests: Record<string, ApprovalRequestRecord> }).approvalRequests = {
            [request.id]: request,
        };

        const approved = await controller.approveRequest({
            requestId: request.id,
            selectedAddresses: [CONNECT_ACCOUNT_ADDRESS],
        });

        expect(allowOriginForAccountIds).toHaveBeenCalledWith(
            expect.any(Object),
            'https://dapp.example',
            ['acct_1'],
            'Dapp',
        );
        expect(mutateSpy).toHaveBeenCalled();
        expect(approved.status).toBe('approved');
    });

    it('rejects a connect selection when the vault contains duplicate logical AccountIds', async () => {
        const controller = setupInitializedController();
        const publicKey = new Uint8Array(32).fill(23);
        const prefix42 = encodeAddress(publicKey, 42);
        const prefix0 = encodeAddress(publicKey, 0);
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState([
            makeAccount('acct_1', prefix42, 'First'),
            makeAccount('acct_2', prefix0, 'Second'),
        ]);
        const mutateSpy = vi.spyOn(controller.permissionCoordinator, 'mutate');
        const request = pendingConnectRequest('https://dapp.example');
        (controller as unknown as { approvalRequests: Record<string, ApprovalRequestRecord> }).approvalRequests = {
            [request.id]: request,
        };

        const result = await controller.approveRequest({
            requestId: request.id,
            selectedAddresses: [prefix42],
        });
        expect(result.status).toBe('error');
        expect(result.error).toBe('Invalid or ambiguous account selection.');
        expect(mutateSpy).not.toHaveBeenCalled();
    });

    it('approveRequest throws for expired or already-resolved request', async () => {
        const controller = setupInitializedController();
        controller.vault.unlockedState = makeUnlockedState([makeAccount('acct_1', '5Main')]);
        const now = Date.now();
        (controller as unknown as { approvalRequests: Record<string, ApprovalRequestRecord> }).approvalRequests = {
            expired: {
                ...pendingConnectRequest(),
                id: 'expired',
                expiresAt: now - 1,
            },
            resolved: {
                ...pendingConnectRequest(),
                id: 'resolved',
                status: 'approved',
                expiresAt: now + 60_000,
            },
        };

        await expect(controller.approveRequest({ requestId: 'expired', selectedAddresses: ['5Main'] })).rejects.toThrow(
            'Approval request has expired.',
        );
        await expect(
            controller.approveRequest({ requestId: 'resolved', selectedAddresses: ['5Main'] }),
        ).rejects.toThrow('Approval request is already resolved.');
    });

    it('handleAutoLockAlarm clears remembered password and delegates to vault', async () => {
        const controller = setupInitializedController();
        (controller as unknown as { passwordRememberedAt: number | null }).passwordRememberedAt = Date.now();
        const alarmSpy = vi.spyOn(controller.vault, 'handleAutoLockAlarm').mockResolvedValue(undefined);
        const publicKey = new Uint8Array(32).fill(7);
        const secretKey = new Uint8Array(64).fill(9);
        controller.enabledDevAccounts.add('alice');
        controller.devSigningKeys.set('dev-address', {
            address: 'dev-address',
            publicKey,
            secretKey,
            cryptoType: 'sr25519',
        });

        await controller.handleAutoLockAlarm();

        expect(alarmSpy).toHaveBeenCalled();
        expect(setSessionStorageValue).toHaveBeenCalledWith(SESSION_KEYS.passwordRememberedAt, null);
        expect(controller.enabledDevAccounts.size).toBe(0);
        expect(controller.devSigningKeys.size).toBe(0);
        expect([...publicKey]).toEqual(new Array(32).fill(0));
        expect([...secretKey]).toEqual(new Array(64).fill(0));
    });

    it('createAdapterFromUnlockedState rejects multisig account', () => {
        const controller = setupInitializedController();
        const state = makeUnlockedState();
        state.accounts.push({
            id: 'acct_multi',
            label: 'Multisig',
            address: '5DNf7FXA6mY7SrdvR7LQxsd16z83JWHfJfydy5JkfD8YV6X4',
            createdAt: '2026-01-01T00:00:00.000Z',
            signer: { kind: KIND.multisig, signatories: ['5Main', '5Second'], threshold: 2 },
        });
        const createAdapter = (
            controller as unknown as {
                createAdapterFromUnlockedState: (s: VaultUnlockedState, address: string) => unknown;
            }
        ).createAdapterFromUnlockedState;

        expect(() => createAdapter.call(controller, state, '5DNf7FXA6mY7SrdvR7LQxsd16z83JWHfJfydy5JkfD8YV6X4')).toThrow(
            APPROVAL_ERROR_MESSAGES.accountCannotSign,
        );
    });

    it('createAdapterFromVault rejects a watch-only account', () => {
        const controller = setupInitializedController();
        const vault = {
            accounts: [
                {
                    id: 'acct_watch',
                    label: 'Watcher',
                    address: '5DNf7FXA6mY7SrdvR7LQxsd16z83JWHfJfydy5JkfD8YV6X4',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.watch_only },
                },
            ],
        } as unknown as { accounts: VaultAccount[] };

        expect(() =>
            controller.createAdapterFromVault(vault, '5DNf7FXA6mY7SrdvR7LQxsd16z83JWHfJfydy5JkfD8YV6X4'),
        ).toThrow(APPROVAL_ERROR_MESSAGES.accountCannotSign);
    });

    function setupUnlockedForReconcile(): WalletController {
        const controller = setupInitializedController();
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState([]);
        controller.vault.unlockSession = { key: {} as CryptoKey, salt: new Uint8Array(16), iterations: 600_000 };
        return controller;
    }

    it('reconcileActivePending coalesces concurrent calls into a single rerun', async () => {
        const controller = setupUnlockedForReconcile();
        vi.mocked(getFinalizedBlockHeader).mockClear();

        // Two overlapping calls: the second must be folded into one rerun, not a third pass.
        const first = controller.reconcileActivePending();
        const second = controller.reconcileActivePending();
        await Promise.all([first, second]);

        expect(vi.mocked(getFinalizedBlockHeader)).toHaveBeenCalledTimes(2);
    });

    it('reconcileActivePending marks the snapshot verified after a completed pass', async () => {
        const controller = setupUnlockedForReconcile();
        vi.mocked(getFinalizedBlockHeader).mockResolvedValueOnce({ number: 100, hash: '0xfin' });
        expect(controller.getPopupState().pendingVerified).toBe(false);

        await controller.reconcileActivePending();

        expect(controller.getPopupState().pendingVerified).toBe(true);
    });

    it('getPopupState exposes the verified pending snapshot fields', () => {
        const controller = setupUnlockedForReconcile();
        const ops: Record<string, PendingMultisigOp[]> = { '5Multisig': [] };
        Object.assign(controller as unknown as Record<string, unknown>, {
            verifiedMultisigOps: ops,
            verifiedOpsCount: 3,
            pendingVerified: true,
            currentBlock: 4242,
        });

        const state = controller.getPopupState();

        expect(state.pendingCount).toBe(3);
        expect(state.pendingVerified).toBe(true);
        expect(state.pendingMultisigOps).toEqual(ops);
        expect(state.currentBlock).toBe(4242);
    });

    it('reconcileActivePending discards results when the network switches mid-run', async () => {
        const controller = setupUnlockedForReconcile();
        // Simulate a network switch happening while multisig ops are being fetched: the
        // captured genesisHash no longer matches, so the pass must persist/verify nothing.
        vi.spyOn(multisigModule, 'getAllMultisigPendingOps').mockImplementationOnce(async () => {
            controller.vault.unlockedState!.settings.network.genesisHash = '0xswitched-mid-run';
            return {};
        });

        await controller.reconcileActivePending();

        expect(controller.getPopupState().pendingVerified).toBe(false);
    });

    it('pendingVerified stays false when no finalized head is available on first pass', async () => {
        const controller = setupUnlockedForReconcile();
        vi.mocked(getFinalizedBlockHeader).mockResolvedValueOnce(null);

        await controller.reconcileActivePending();

        expect(controller.getPopupState().pendingVerified).toBe(false);
    });

    it('pendingVerified remains true on subsequent passes without finalized head', async () => {
        const controller = setupUnlockedForReconcile();
        // First pass with finalized
        vi.mocked(getFinalizedBlockHeader).mockResolvedValueOnce({ number: 100, hash: '0xfin' });
        await controller.reconcileActivePending();
        expect(controller.getPopupState().pendingVerified).toBe(true);

        // Second pass without finalized
        vi.mocked(getFinalizedBlockHeader).mockResolvedValueOnce(null);
        await controller.reconcileActivePending();
        expect(controller.getPopupState().pendingVerified).toBe(true);
    });

    it('reconciles the deduplicated union of canonical and stored-only delegates with one finalized snapshot', async () => {
        const controller = setupUnlockedForReconcile();
        const finalized = { number: 100, hash: '0xfin' };
        vi.mocked(getFinalizedBlockHeader).mockResolvedValueOnce(finalized);
        const pureAccount = {
            id: 'pure1',
            label: 'Pure',
            address: '5PureAddr',
            createdAt: '2026-01-01T00:00:00.000Z',
            signer: { kind: KIND.pure_proxy },
        };
        const controllerAccount = {
            id: 'ctrl1',
            label: 'Ctrl',
            address: '5CtrlAddr',
            createdAt: '2026-01-01T00:00:00.000Z',
            signer: { kind: KIND.software },
        };
        const state = makeUnlockedState([pureAccount, controllerAccount] as unknown as VaultAccount[]);
        state.proxyRelationships = [
            { kind: KIND.pure_proxy, realAddress: '5PureAddr', delegateAddress: '5CtrlAddr' } as never,
        ];
        state.pendingAnnouncements = [
            {
                id: 'stored-only',
                realAddress: '5CtrlAddr',
                delegateAddress: '5ExternalDelegate',
                callHash: '0xstored',
                callDataHex: '',
                description: '',
                announcedAtBlock: 90,
                delay: 10,
                proxyType: 'Any',
                status: 'pending',
                createdAt: '2026-01-01T00:00:00.000Z',
                confirmedOnChain: true,
            },
        ];
        controller.vault.unlockedState = state;

        const spy = vi.spyOn(announcementModule, 'reconcileAnnouncementsForDelegate').mockResolvedValue({
            announcements: [],
            removedIds: [],
            currentBlock: 100,
        });
        await controller.reconcileActivePending();

        expect(getFinalizedBlockHeader).toHaveBeenCalledTimes(1);
        expect(spy).toHaveBeenCalledTimes(2);
        expect(spy).toHaveBeenCalledWith(
            controller,
            expect.objectContaining({ delegateAddress: '5CtrlAddr', discoverUnknown: true }),
            finalized,
            expect.any(Function),
        );
        expect(spy).toHaveBeenCalledWith(
            controller,
            {
                delegateAddress: '5ExternalDelegate',
                exactAnnouncementIds: ['stored-only'],
                discoverUnknown: false,
            },
            finalized,
            expect.any(Function),
        );
    });

    it('stops before announcement fan-out when the network generation changes during finalized-head lookup', async () => {
        const controller = setupUnlockedForReconcile();
        vi.mocked(getFinalizedBlockHeader).mockImplementationOnce(async () => {
            controller.networkSwitchGen += 1;
            return { number: 100, hash: '0xfin' };
        });
        const reconcileSpy = vi.spyOn(announcementModule, 'reconcileAnnouncementsForDelegate');
        const patchSpy = vi.spyOn(controller.vault, 'patchAndPersistVault');
        const broadcastSpy = vi.spyOn(controller, 'broadcastState').mockImplementation(() => undefined);

        await controller.reconcileActivePending();

        expect(reconcileSpy).not.toHaveBeenCalled();
        expect(patchSpy).not.toHaveBeenCalled();
        expect(broadcastSpy).not.toHaveBeenCalled();
        expect(controller.getPopupState().pendingVerified).toBe(false);
    });

    it('passes a live generation guard that blocks vault writes and publication after fan-out starts', async () => {
        const controller = setupUnlockedForReconcile();
        vi.mocked(getFinalizedBlockHeader).mockResolvedValueOnce({ number: 100, hash: '0xfin' });
        controller.vault.unlockedState!.pendingAnnouncements = [
            {
                id: 'stored-only',
                realAddress: '5RealOnly',
                delegateAddress: '5ExternalDelegate',
                callHash: '0xstored',
                callDataHex: '',
                description: '',
                announcedAtBlock: 90,
                delay: 10,
                proxyType: 'Any',
                status: 'pending',
                createdAt: '2026-01-01T00:00:00.000Z',
                confirmedOnChain: true,
            },
        ];
        const patchSpy = vi.spyOn(controller.vault, 'patchAndPersistVault').mockResolvedValue(undefined as never);
        vi.spyOn(announcementModule, 'reconcileAnnouncementsForDelegate').mockImplementationOnce(
            async (_ctx, _target, _finalized, isCurrentNetwork) => {
                controller.networkSwitchGen += 1;
                if (!isCurrentNetwork || isCurrentNetwork()) {
                    await controller.vault.patchAndPersistVault((vault) => ({ patched: vault, result: undefined }));
                }
                return { announcements: [], removedIds: [], currentBlock: 100 };
            },
        );
        const multisigSpy = vi.spyOn(multisigModule, 'getAllMultisigPendingOps');
        const broadcastSpy = vi.spyOn(controller, 'broadcastState').mockImplementation(() => undefined);

        await controller.reconcileActivePending();

        expect(patchSpy).not.toHaveBeenCalled();
        expect(multisigSpy).not.toHaveBeenCalled();
        expect(broadcastSpy).not.toHaveBeenCalled();
        expect(controller.getPopupState().pendingVerified).toBe(false);
    });

    it('fails closed when any announcement target rejects and still logs and re-arms the pass', async () => {
        const controller = setupUnlockedForReconcile();
        controller.vault.unlockedState = makeUnlockedState([
            makeAccount('ok', '5OkDelegate'),
            makeAccount('fail', '5FailDelegate'),
        ]);
        vi.mocked(getFinalizedBlockHeader).mockResolvedValueOnce({ number: 100, hash: '0xfin' });
        const targetFailure = new Error('announcement target failed');
        const reconcileSpy = vi
            .spyOn(announcementModule, 'reconcileAnnouncementsForDelegate')
            .mockImplementation(async (_ctx, target) => {
                if (target.delegateAddress === '5FailDelegate') throw targetFailure;
                return { announcements: [], removedIds: [], currentBlock: 100 };
            });
        const recoverySpy = vi.spyOn(
            controller as unknown as { recoverPureProxySetups: (hash: string) => Promise<void> },
            'recoverPureProxySetups',
        );
        const multisigSpy = vi.spyOn(multisigModule, 'getAllMultisigPendingOps');
        const broadcastSpy = vi.spyOn(controller, 'broadcastState').mockImplementation(() => undefined);
        const alarmSpy = vi.spyOn(controller, 'ensurePendingReconcileAlarm');

        await controller.reconcileActivePending();

        expect(reconcileSpy).toHaveBeenCalledTimes(2);
        expect(recoverySpy).not.toHaveBeenCalled();
        expect(multisigSpy).not.toHaveBeenCalled();
        expect(controller.getPopupState().pendingVerified).toBe(false);
        expect(controller.getPopupState().currentBlock).toBeNull();
        expect(broadcastSpy).not.toHaveBeenCalled();
        expect(mockDebug).toHaveBeenCalledWith('[controller]', 'reconcileActivePending failed', targetFailure.message);
        expect(alarmSpy).toHaveBeenCalledTimes(1);
    });

    describe('buildVerifiedSnapshot (retention + optimistic filter)', () => {
        const OP_A: PendingMultisigOp = {
            callHash: '0xaa',
            approvals: ['5Sig'],
            depositor: '5Sig',
            callDataHex: '',
            when: { height: 100, index: 0 },
        } as unknown as PendingMultisigOp;
        const OP_B: PendingMultisigOp = {
            callHash: '0xbb',
            approvals: ['5Sig'],
            depositor: '5Sig',
            callDataHex: '',
            when: { height: 200, index: 0 },
        } as unknown as PendingMultisigOp;

        it('retains previous ops for addresses whose RPC read failed', async () => {
            const controller = setupUnlockedForReconcile();
            const multisigAccount = {
                id: 'ms1',
                label: 'Ms1',
                address: '5MsAddr',
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: KIND.multisig, signatories: ['5Sig'], threshold: 1 },
            };
            controller.vault.unlockedState = makeUnlockedState([multisigAccount as unknown as VaultAccount]);

            // First pass returns ops
            vi.spyOn(multisigModule, 'getAllMultisigPendingOps').mockResolvedValueOnce({ '5MsAddr': [OP_A] });
            await controller.reconcileActivePending();
            expect(controller.getPopupState().pendingMultisigOps!['5MsAddr']).toEqual([OP_A]);

            // Second pass: RPC fails for that address (empty map from getAllMultisigPendingOps)
            vi.spyOn(multisigModule, 'getAllMultisigPendingOps').mockResolvedValueOnce({});
            await controller.reconcileActivePending();
            // Retained from previous pass
            expect(controller.getPopupState().pendingMultisigOps!['5MsAddr']).toEqual([OP_A]);
        });

        it('fetches ops for ALL multisig accounts, not just actionable', async () => {
            const controller = setupUnlockedForReconcile();
            const readOnlyMultisig = {
                id: 'ms-readonly',
                label: 'ReadOnly',
                address: '5ReadOnly',
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: KIND.multisig, signatories: ['5External'], threshold: 2 },
            };
            controller.vault.unlockedState = makeUnlockedState([readOnlyMultisig as unknown as VaultAccount]);
            const spy = vi.spyOn(multisigModule, 'getAllMultisigPendingOps').mockResolvedValueOnce({
                '5ReadOnly': [OP_B],
            });

            await controller.reconcileActivePending();

            expect(spy).toHaveBeenCalledWith(expect.anything(), { multisigAddresses: ['5ReadOnly'] });
            expect(controller.getPopupState().pendingMultisigOps!['5ReadOnly']).toEqual([OP_B]);
        });

        it('counts only actionable ops for pendingCount (not read-only multisigs)', async () => {
            const controller = setupUnlockedForReconcile();
            const readOnlyMultisig = {
                id: 'ms-readonly',
                label: 'ReadOnly',
                address: '5ReadOnly',
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: KIND.multisig, signatories: ['5External'], threshold: 2 },
            };
            controller.vault.unlockedState = makeUnlockedState([readOnlyMultisig as unknown as VaultAccount]);
            vi.spyOn(multisigModule, 'getAllMultisigPendingOps').mockResolvedValueOnce({
                '5ReadOnly': [OP_B],
            });

            await controller.reconcileActivePending();

            // No local signatory matches → count is 0 even though ops exist in snapshot
            expect(controller.getPopupState().pendingCount).toBe(0);
        });

        it('filters out optimistically removed ops from the snapshot', async () => {
            const controller = setupUnlockedForReconcile();
            const multisigAccount = {
                id: 'ms1',
                label: 'Ms1',
                address: '5MsAddr',
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: KIND.multisig, signatories: ['5Sig'], threshold: 1 },
            };
            controller.vault.unlockedState = makeUnlockedState([multisigAccount as unknown as VaultAccount]);

            // Seed an optimistic removal
            (controller as unknown as Record<string, unknown>).optimisticallyRemovedOps = new Map([
                ['5MsAddr:0xaa', Date.now()],
            ]);

            vi.spyOn(multisigModule, 'getAllMultisigPendingOps').mockResolvedValueOnce({
                '5MsAddr': [OP_A, OP_B],
            });

            await controller.reconcileActivePending();

            // OP_A hidden, OP_B visible
            expect(controller.getPopupState().pendingMultisigOps!['5MsAddr']).toEqual([OP_B]);
        });

        it('clears optimistic removal entry once chain confirms op is gone', async () => {
            const controller = setupUnlockedForReconcile();
            const multisigAccount = {
                id: 'ms1',
                label: 'Ms1',
                address: '5MsAddr',
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: KIND.multisig, signatories: ['5Sig'], threshold: 1 },
            };
            controller.vault.unlockedState = makeUnlockedState([multisigAccount as unknown as VaultAccount]);

            (controller as unknown as Record<string, unknown>).optimisticallyRemovedOps = new Map([
                ['5MsAddr:0xaa', Date.now()],
            ]);

            // Chain no longer has OP_A → confirms removal
            vi.spyOn(multisigModule, 'getAllMultisigPendingOps').mockResolvedValueOnce({
                '5MsAddr': [OP_B],
            });

            await controller.reconcileActivePending();

            const removals = (controller as unknown as { optimisticallyRemovedOps: Map<string, number> })
                .optimisticallyRemovedOps;
            expect(removals.has('5MsAddr:0xaa')).toBe(false);
        });
    });

    describe('passive reconcile cooldown + scoped reconcile', () => {
        const SCOPED_OP: PendingMultisigOp = {
            callHash: '0xaa',
            approvals: ['5Sig'],
            depositor: '5Sig',
            callDataHex: '',
            when: { height: 100, index: 0 },
        } as unknown as PendingMultisigOp;
        const OTHER_OP: PendingMultisigOp = {
            callHash: '0xbb',
            approvals: ['5Sig'],
            depositor: '5Sig',
            callDataHex: '',
            when: { height: 200, index: 0 },
        } as unknown as PendingMultisigOp;

        it('skips a passive trigger while the previous successful pass is within the cooldown', async () => {
            const controller = setupUnlockedForReconcile();

            // First passive pass runs (cooldown reference starts at 0) and records success time.
            await controller.reconcileActivePending('passive');
            vi.mocked(getFinalizedBlockHeader).mockClear();

            // Second passive trigger right after: inside the cooldown window → skipped entirely.
            await controller.reconcileActivePending('passive');
            expect(vi.mocked(getFinalizedBlockHeader)).not.toHaveBeenCalled();

            // A mutation trigger is never throttled by the passive cooldown.
            await controller.reconcileActivePending('mutation');
            expect(vi.mocked(getFinalizedBlockHeader)).toHaveBeenCalledTimes(1);
        });

        it('passive trigger joins an in-flight pass without scheduling a rerun', async () => {
            const controller = setupUnlockedForReconcile();
            vi.mocked(getFinalizedBlockHeader).mockClear();

            // Mutation starts the pass; passive joins it. Unlike mutation+mutation (which
            // schedules one rerun → two passes), passive must NOT schedule a rerun.
            const first = controller.reconcileActivePending('mutation');
            const second = controller.reconcileActivePending('passive');
            await Promise.all([first, second]);

            expect(vi.mocked(getFinalizedBlockHeader)).toHaveBeenCalledTimes(1);
        });

        it('re-arms the reconcile alarm even when the pass throws (finally, not success-only)', async () => {
            const controller = setupUnlockedForReconcile();
            const alarmSpy = vi.spyOn(controller, 'ensurePendingReconcileAlarm');
            vi.mocked(getFinalizedBlockHeader).mockRejectedValueOnce(new Error('rpc timeout'));

            await controller.reconcileActivePending('mutation');

            expect(alarmSpy).toHaveBeenCalled();
            // A failed pass must not verify the snapshot nor start the cooldown, so a
            // later passive trigger can still retry.
            expect(controller.getPopupState().pendingVerified).toBe(false);
        });

        it('reconcileMultisigPending refreshes only the given multisig and merges the snapshot', async () => {
            const controller = setupUnlockedForReconcile();
            const multisigAccount = {
                id: 'ms1',
                label: 'Ms1',
                address: '5MsAddr',
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: KIND.multisig, signatories: ['5Sig'], threshold: 1 },
            };
            controller.vault.unlockedState = makeUnlockedState([multisigAccount as unknown as VaultAccount]);
            // Seed an unrelated address in the snapshot that must survive the scoped merge.
            Object.assign(controller as unknown as Record<string, unknown>, {
                verifiedMultisigOps: { '5Other': [OTHER_OP] },
                pendingVerified: true,
            });

            const spy = vi
                .spyOn(multisigModule, 'getAllMultisigPendingOps')
                .mockResolvedValueOnce({ '5MsAddr': [SCOPED_OP] });

            await controller.reconcileMultisigPending('5MsAddr');

            expect(spy).toHaveBeenCalledWith(expect.anything(), { multisigAddresses: ['5MsAddr'] });
            const ops = controller.getPopupState().pendingMultisigOps!;
            expect(ops['5MsAddr']).toEqual([SCOPED_OP]);
            expect(ops['5Other']).toEqual([OTHER_OP]);
        });

        it('reconcileMultisigPending is a no-op for a non-multisig address', async () => {
            const controller = setupUnlockedForReconcile();
            controller.vault.unlockedState = makeUnlockedState([makeAccount('acct_1', '5Main')]);
            const spy = vi.spyOn(multisigModule, 'getAllMultisigPendingOps');

            await controller.reconcileMultisigPending('5Main');

            expect(spy).not.toHaveBeenCalled();
        });
    });

    it('cacheCallData updates verifiedMultisigOps and broadcasts', async () => {
        const controller = setupUnlockedForReconcile();
        const multisigAccount = {
            id: 'ms1',
            label: 'Ms1',
            address: '5MsAddr',
            createdAt: '2026-01-01T00:00:00.000Z',
            signer: { kind: KIND.multisig, signatories: ['5Sig'], threshold: 1 },
        };
        controller.vault.unlockedState = makeUnlockedState([multisigAccount as unknown as VaultAccount]);

        // Seed a verified snapshot so cacheCallData can update it
        Object.assign(controller as unknown as Record<string, unknown>, {
            verifiedMultisigOps: { '5MsAddr': [] as PendingMultisigOp[] },
            verifiedOpsCount: 0,
            pendingVerified: true,
        });

        const updatedOps: PendingMultisigOp[] = [
            { callHash: '0xcc', approvals: ['5Sig'], depositor: '5Sig', callDataHex: '0x1234' } as never,
        ];
        vi.spyOn(multisigModule, 'cacheCallData').mockResolvedValueOnce(updatedOps);
        const broadcastSpy = vi.spyOn(controller as unknown as { broadcastState: () => void }, 'broadcastState');

        await controller.cacheCallData({ multisigAddress: '5MsAddr', callHash: '0xcc', callDataHex: '0x1234' });

        expect(controller.getPopupState().pendingMultisigOps!['5MsAddr']).toEqual(updatedOps);
        expect(broadcastSpy).toHaveBeenCalled();
    });

    describe('ensurePendingReconcileAlarm predicate', () => {
        function stubConnected(controller: WalletController, count: number): void {
            vi.spyOn(
                (controller as unknown as { broadcaster: { connectedCount: number } }).broadcaster,
                'connectedCount',
                'get',
            ).mockReturnValue(count);
        }

        it('arms the alarm while a popup is connected', () => {
            const controller = setupUnlockedForReconcile();
            stubConnected(controller, 1);
            controller.ensurePendingReconcileAlarm();
            expect(scheduleAlarm).toHaveBeenCalledWith(
                PENDING_RECONCILE_ALARM_NAME,
                PENDING_RECONCILE_INTERVAL_MINUTES,
            );
            expect(clearAlarm).not.toHaveBeenCalled();
        });

        it('arms the alarm when an announcement is maturing (no popup)', () => {
            const controller = setupUnlockedForReconcile();
            stubConnected(controller, 0);
            controller.vault.unlockedState!.pendingAnnouncements = [
                { id: 'a1', status: 'pending', delegateAddress: '5Outside' } as never,
            ];
            controller.ensurePendingReconcileAlarm();
            expect(scheduleAlarm).toHaveBeenCalled();
        });

        it('arms the alarm when a pure-proxy setup is in progress (no popup)', () => {
            const controller = setupUnlockedForReconcile();
            stubConnected(controller, 0);
            controller.vault.unlockedState!.pendingOperations = [
                { id: 'op1', kind: KIND.pure_proxy_setup, data: {} } as never,
            ];
            controller.ensurePendingReconcileAlarm();
            expect(scheduleAlarm).toHaveBeenCalled();
        });

        it('clears the alarm when idle with nothing pending', () => {
            const controller = setupUnlockedForReconcile();
            stubConnected(controller, 0);
            controller.ensurePendingReconcileAlarm();
            expect(clearAlarm).toHaveBeenCalledWith(PENDING_RECONCILE_ALARM_NAME);
            expect(scheduleAlarm).not.toHaveBeenCalled();
        });

        it('leaves the alarm of a locked wallet as its lock set it, whatever connects', () => {
            const controller = setupInitializedController();
            controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
            controller.vault.unlockedState = null as unknown as VaultUnlockedState;
            stubConnected(controller, 1);

            controller.ensurePendingReconcileAlarm();

            expect(clearAlarm).not.toHaveBeenCalled();
            expect(scheduleAlarm).not.toHaveBeenCalled();
        });
    });

    // The refresh of an open popup outlived the lock, and told of a transaction nobody had announced.
    describe('the reminder of a locked wallet', () => {
        const MINE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
        const announced = (delegateAddress: string, delay: number, announcedAtBlock = 0) =>
            ({
                id: `${delegateAddress}${delay}`,
                delegateAddress,
                delay,
                announcedAtBlock,
                status: 'pending',
                createdAt: new Date().toISOString(),
            }) as never;
        /** The wallet unlocked long enough to note `announcements`, then what a worker born after its lock does on the alarm. */
        async function wakeLocked(
            announcements: never[],
            {
                currentBlock = null,
                readHoursAgo = 0,
                lock,
            }: { currentBlock?: number | null; readHoursAgo?: number; lock?: 'lock' | 'handleAutoLockAlarm' } = {},
        ): Promise<void> {
            const unlocked = setupUnlockedForReconcile();
            unlocked.blockTimeSeconds = 12;
            Object.assign(unlocked, { currentBlock, currentBlockReadAt: Date.now() - readHoursAgo * 3_600_000 });
            unlocked.vault.unlockedState!.accounts = [makeAccount('mine', MINE)] as never;
            unlocked.vault.unlockedState!.pendingAnnouncements = announcements;
            if (lock) await unlocked[lock]();
            else unlocked.ensurePendingReconcileAlarm();
            vi.mocked(scheduleAlarm).mockClear();
            await alarmOfLocked();
        }
        async function alarmOfLocked(): Promise<void> {
            const controller = setupInitializedController();
            controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
            controller.vault.unlockedState = null as unknown as VaultUnlockedState;
            await controller.handlePendingReconcileAlarm();
        }
        const minutesArmed = () => vi.mocked(scheduleAlarm).mock.calls.map(([, minutes]) => Math.round(minutes));

        it('says nothing and sleeps when nothing was announced from this wallet', async () => {
            await wakeLocked([announced('5Outside', 10)]);
            expect(minutesArmed()).toEqual([]);
            expect(showNotification).not.toHaveBeenCalled();
        });

        it('waits for the first of its transactions, then tells of it once', async () => {
            await wakeLocked([announced(MINE, 7199), announced(MINE, 299)]);
            expect(minutesArmed()).toEqual([60]);
            expect(showNotification).not.toHaveBeenCalled();

            vi.useFakeTimers({ now: Date.now() + 61 * 60_000 });
            await alarmOfLocked();
            await alarmOfLocked();
            vi.useRealTimers();
            expect(showNotification).toHaveBeenCalledTimes(1);
        });

        it('counts from the block of the announcement, not from when this wallet found it', async () => {
            await wakeLocked([announced(MINE, 7199, 1_000)], { currentBlock: 1_000 + 7200 - 300 });
            expect(minutesArmed()).toEqual([60]);
        });

        it('counts from when that block was read: the computer may have slept since', async () => {
            const slept = { currentBlock: 1_000, readHoursAgo: 10, lock: 'handleAutoLockAlarm' as const };
            await wakeLocked([announced(MINE, 7199, 1_000)], slept);
            expect(minutesArmed()).toEqual([14 * 60]);
        });

        // The refresh that would have noted either may be under way when the wallet locks, its alarm spent.
        it.each(['lock', 'handleAutoLockAlarm'] as const)(
            'knows at the lock (%s) what was announced last, and what was withdrawn',
            async (lock) => {
                await wakeLocked([announced(MINE, 299)], { lock });
                expect(minutesArmed()).toEqual([60]);
                vi.mocked(scheduleAlarm).mockClear();
                await wakeLocked([], { lock });
                expect(minutesArmed()).toEqual([]);
            },
        );
    });

    describe('handlePendingReconcileAlarm', () => {
        it('reconciles when unlocked (init-first, cold-wake safe)', async () => {
            const controller = setupUnlockedForReconcile();
            vi.mocked(getFinalizedBlockHeader).mockClear();

            await controller.handlePendingReconcileAlarm();

            expect(getFinalizedBlockHeader).toHaveBeenCalled();
            expect(showNotification).not.toHaveBeenCalled();
        });

        it('nudges once with a notification when locked and does not reconcile', async () => {
            localStore[STORAGE_KEYS.announcementReadyAt] = Date.now() - 1;
            const controller = setupInitializedController();
            controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
            controller.vault.unlockedState = null as unknown as VaultUnlockedState;
            vi.mocked(getFinalizedBlockHeader).mockClear();

            await controller.handlePendingReconcileAlarm();

            expect(showNotification).toHaveBeenCalledTimes(1);
            expect(getFinalizedBlockHeader).not.toHaveBeenCalled();
        });

        it('does nothing when there is no vault', async () => {
            const controller = setupInitializedController();
            vi.mocked(getFinalizedBlockHeader).mockClear();

            await controller.handlePendingReconcileAlarm();

            expect(showNotification).not.toHaveBeenCalled();
            expect(getFinalizedBlockHeader).not.toHaveBeenCalled();
        });
    });

    describe('maybeNotifyAnnouncements', () => {
        const MINE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
        const OUTSIDE = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
        function stubConnected(controller: WalletController, count: number): void {
            vi.spyOn(
                (controller as unknown as { broadcaster: { connectedCount: number } }).broadcaster,
                'connectedCount',
                'get',
            ).mockReturnValue(count);
        }
        function notify(
            controller: WalletController,
            prev: [string, string][],
            next: { id: string; status: string; delegateAddress?: string }[],
        ) {
            controller.vault.unlockedState!.accounts = [{ address: MINE }] as never;
            (
                controller as unknown as {
                    maybeNotifyAnnouncements: (p: Map<string, string>, n: unknown[]) => void;
                }
            ).maybeNotifyAnnouncements(
                new Map(prev),
                next.map((announcement) => ({ delegateAddress: MINE, ...announcement })),
            );
        }

        it('notifies once on a pending->ready transition when no popup is connected', () => {
            const controller = setupUnlockedForReconcile();
            stubConnected(controller, 0);
            notify(controller, [['a1', 'pending']], [{ id: 'a1', status: 'ready' }]);
            expect(showNotification).toHaveBeenCalledTimes(1);
        });

        it('does not notify while a popup is connected', () => {
            const controller = setupUnlockedForReconcile();
            stubConnected(controller, 1);
            notify(controller, [['a1', 'pending']], [{ id: 'a1', status: 'ready' }]);
            expect(showNotification).not.toHaveBeenCalled();
        });

        it('records notified ids even when popup is connected (prevents re-nag after close)', () => {
            const controller = setupUnlockedForReconcile();
            stubConnected(controller, 1);
            notify(controller, [['a1', 'pending']], [{ id: 'a1', status: 'ready' }]);
            // Despite no notification shown, the ID must be recorded
            const ids = (controller as unknown as { notifiedAnnouncementIds: Set<string> }).notifiedAnnouncementIds;
            expect(ids.has('a1')).toBe(true);
            // Now simulate popup closed → still no notification (already recorded)
            stubConnected(controller, 0);
            vi.mocked(showNotification).mockClear();
            notify(controller, [['a1', 'pending']], [{ id: 'a1', status: 'ready' }]);
            expect(showNotification).not.toHaveBeenCalled();
        });

        it('does not notify when the announcement was already ready', () => {
            const controller = setupUnlockedForReconcile();
            stubConnected(controller, 0);
            notify(controller, [['a1', 'ready']], [{ id: 'a1', status: 'ready' }]);
            expect(showNotification).not.toHaveBeenCalled();
        });

        it("warns of another account's call when it is found, never as the user's own when its delay ends", () => {
            const controller = setupUnlockedForReconcile();
            stubConnected(controller, 0);
            notify(controller, [], [{ id: 'theirs', status: 'pending', delegateAddress: OUTSIDE }]);
            expect(showNotification).toHaveBeenCalledTimes(1);
            expect(showNotification).toHaveBeenCalledWith(
                'ann-found',
                expect.any(String),
                expect.stringContaining('Another account announced'),
            );
            notify(controller, [['theirs', 'pending']], [{ id: 'theirs', status: 'ready', delegateAddress: OUTSIDE }]);
            expect(showNotification).toHaveBeenCalledTimes(1);
        });

        it('does not re-notify an already-notified announcement', () => {
            const controller = setupUnlockedForReconcile();
            stubConnected(controller, 0);
            notify(controller, [['a1', 'pending']], [{ id: 'a1', status: 'ready' }]);
            notify(controller, [['a1', 'pending']], [{ id: 'a1', status: 'ready' }]);
            expect(showNotification).toHaveBeenCalledTimes(1);
        });
    });

    it('assertShownNetwork refuses what was reviewed on another network', () => {
        const controller = setupUnlockedForReconcile();
        const { genesisHash } = controller.vault.unlockedState!.settings.network;
        expect(() => controller.assertShownNetwork(genesisHash)).not.toThrow();
        expect(() => controller.assertShownNetwork('0xother')).toThrow('accounts:messageAuthority.changed');
        expect(() => controller.assertShownNetwork(undefined)).toThrow('accounts:messageAuthority.changed');
    });

    it.each([
        ['waiting_user', true],
        ['in_block', true],
        ['done', false],
        ['error', false],
    ])('isOrderUnderWay says of an order at %s: %s', (phase, isUnderWay) => {
        const controller = setupUnlockedForReconcile();
        controller.txOperations = { op1: { operationId: 'op1', phase } as never };
        expect([controller.isOrderUnderWay('op1'), controller.isOrderUnderWay('op2')]).toEqual([isUnderWay, false]);
    });

    describe('recoverPureProxySetups', () => {
        function seedSetupOp(controller: WalletController): void {
            controller.vault.unlockedState!.pendingOperations = [
                {
                    id: 'op1',
                    kind: KIND.pure_proxy_setup,
                    data: { pureAddress: '5Pure', multisigAddress: '5Ms', controllerAddress: '5Owner', meta: {} },
                } as never,
            ];
        }

        it('materializes the account and clears the op when the multisig is a delegate on-chain', async () => {
            const controller = setupUnlockedForReconcile();
            seedSetupOp(controller);
            vi.mocked(queryChainProxies).mockResolvedValueOnce([{ delegate: '5Ms' } as never]);
            const patchSpy = vi
                .spyOn(controller.vault, 'patchAndPersistVault')
                .mockResolvedValue(undefined as unknown as never);

            await (
                controller as unknown as { recoverPureProxySetups: (h: string) => Promise<void> }
            ).recoverPureProxySetups('0xfinalized');

            expect(queryChainProxies).toHaveBeenCalledWith(expect.any(String), '5Pure', '0xfinalized');
            expect(patchSpy).toHaveBeenCalled();
        });

        it('clears the op when its creator handed the account to another', async () => {
            const controller = setupUnlockedForReconcile();
            seedSetupOp(controller);
            vi.mocked(queryChainProxies).mockResolvedValueOnce([{ delegate: '5Other' } as never]);
            const patchSpy = vi
                .spyOn(controller.vault, 'patchAndPersistVault')
                .mockResolvedValue(undefined as unknown as never);

            await (
                controller as unknown as { recoverPureProxySetups: (h: string) => Promise<void> }
            ).recoverPureProxySetups('0xfinalized');

            expect(patchSpy).toHaveBeenCalled();
        });

        it.each([
            ['its creator still controls it alone', [{ delegate: '5Owner' }]],
            ['the chain names no delegate yet', []],
        ])('leaves the op untouched while %s', async (_, delegates) => {
            const controller = setupUnlockedForReconcile();
            seedSetupOp(controller);
            vi.mocked(queryChainProxies).mockResolvedValueOnce(delegates as never);
            const patchSpy = vi
                .spyOn(controller.vault, 'patchAndPersistVault')
                .mockResolvedValue(undefined as unknown as never);

            await (
                controller as unknown as { recoverPureProxySetups: (h: string) => Promise<void> }
            ).recoverPureProxySetups('0xfinalized');

            expect(patchSpy).not.toHaveBeenCalled();
        });

        it('skips vault writes when network switches during RPC round-trip', async () => {
            const controller = setupUnlockedForReconcile();
            seedSetupOp(controller);
            const originalGenesis = controller.vault.unlockedState!.settings.network.genesisHash;

            vi.mocked(queryChainProxies).mockImplementation(async () => {
                // Simulate network switch during the async RPC call
                controller.vault.unlockedState!.settings.network.genesisHash = '0x_switched_network';
                return [{ delegate: '5Ms' } as never];
            });
            const patchSpy = vi
                .spyOn(controller.vault, 'patchAndPersistVault')
                .mockResolvedValue(undefined as unknown as never);

            await (
                controller as unknown as { recoverPureProxySetups: (h: string) => Promise<void> }
            ).recoverPureProxySetups('0xfinalized');

            expect(patchSpy).not.toHaveBeenCalled();

            // Restore for subsequent tests
            controller.vault.unlockedState!.settings.network.genesisHash = originalGenesis;
        });
    });
});
