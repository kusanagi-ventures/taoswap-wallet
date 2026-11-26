/**
 * Unit tests for controller-methods (src/background/controller/__tests__/controller-methods.test.ts).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    KIND,
    type EncryptedVault,
    type ProxyRelationship,
    type VaultAccount,
    type VaultPlaintext,
    type VaultUnlockedState,
    type AccountSigningKey,
} from '../../../shared/types';
import { DEFAULT_NETWORK } from '../../../shared/constants';
import { WalletController } from '..';
import { getChainHandle } from '../../chain';
import { _setCache as setProxyFilterCache } from '../../proxy-filter';

const localStore: Record<string, unknown> = {};
const sessionStore: Record<string, unknown> = {};

const renameAccountInVaultMock = vi.fn();
const addLedgerAccountToVaultMock = vi.fn();
const addGeneratedAccountToVaultMock = vi.fn();
const lockVaultWithSessionMock = vi.fn();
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
        createVaultWithGeneratedAccount: vi.fn(async () => ({
            encryptedVault: DUMMY_ENCRYPTED_VAULT,
            vault: makePlainVault([makeAccount('acc_1', '5Gen')]),
            mnemonic: 'test mnemonic',
        })),
        createVaultWithImportedAccount: vi.fn(async () => ({
            encryptedVault: DUMMY_ENCRYPTED_VAULT,
            vault: makePlainVault([makeAccount('acc_1', '5Imp')]),
        })),
        addImportedAccountToVault: vi.fn(async (vault: VaultPlaintext) => vault),
        addGeneratedAccountToVault: (...args: unknown[]) => addGeneratedAccountToVaultMock(...args),
        addMultisigAccountToVault: vi.fn((vault: VaultPlaintext) => vault),
        deriveMultisigAddress: vi.fn(() => '5Multisig'),
        removeAccountFromVault: vi.fn((vault: VaultPlaintext) => ({ ...vault, accounts: [] })),
        updateAutoLockMinutes: vi.fn((vault: VaultPlaintext, m: number) => ({
            ...vault,
            settings: { ...vault.settings, autoLockMinutes: m },
        })),
        revokeOrigin: vi.fn((vault: VaultPlaintext) => ({ ...vault, permissions: {} })),
        lockVaultWithSession: (...args: unknown[]) => lockVaultWithSessionMock(...args),
        unlockVault: (...args: unknown[]) => unlockVaultMock(...args),
        isOriginAllowed: vi.fn(() => false),
        canOriginAccessAddress: vi.fn(() => false),
        allowOriginForAccountIds: vi.fn((vault: VaultPlaintext) => vault),
        getAllowedAccountIdsForOrigin: vi.fn(() => []),
        updateNetwork: vi.fn((vault: VaultPlaintext, network: unknown) => ({
            ...vault,
            settings: { ...vault.settings, network },
            updatedAt: '2026-01-01T00:00:01.000Z',
        })),
        renameAccountInVault: (...args: unknown[]) => renameAccountInVaultMock(...args),
        addLedgerAccountToVault: (...args: unknown[]) => addLedgerAccountToVaultMock(...args),
        createVaultWithLedgerAccount: vi.fn(async () => ({
            encryptedVault: DUMMY_ENCRYPTED_VAULT,
            vault: makePlainVault([]),
        })),
    };
});

const ledgerFetchAccountsMock = vi.fn();
vi.mock('../../ledger/service', () => ({
    ledgerService: {
        fetchAccounts: (...args: unknown[]) => ledgerFetchAccountsMock(...args),
        isPolkadotAppOpen: vi.fn(async () => ({ open: true, version: '1.0.0' })),
        listAuthorizedDevices: vi.fn(async () => []),
    },
}));

vi.mock('../../rpc', () => ({
    wsRpcCall: vi.fn(),
    closeConnection: vi.fn(),
}));

const mockChainHandle = {
    genesisHash: '0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03',
    specVersion: 100,
    getPalletIndex: vi.fn(() => -1),
    decodeCall: vi.fn(),
    getConstant: vi.fn(),
    request: vi.fn(),
    getStorage: vi.fn(),
    runtimeCall: vi.fn(),
};

vi.mock('../../chain', () => ({
    getChainHandle: vi.fn(async () => mockChainHandle),
}));

vi.mock('../../signing', () => ({
    signAndSendExtrinsic: vi.fn(async () => ({ txHash: '0x' })),
    signPayloadUnified: vi.fn(async () => '0xsig'),
    SoftwareSignerAdapter: class {
        readonly isHardware = false;
        async signRaw(_request: unknown, _network: unknown) {
            return '0x';
        }
        async signPayload() {
            return '0x';
        }
    },
    LedgerSignerAdapter: class {
        readonly isHardware = true;
        async signRaw(_request: unknown, _network: unknown) {
            return '0x';
        }
        async signPayload() {
            return '0x';
        }
    },
}));

vi.mock('../../../domain/crypto', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../domain/crypto')>();
    return {
        createUnlockSession: vi.fn(async () => ({ key: {}, salt: new Uint8Array(16), iterations: 600_000 })),
        decryptVaultWithSession: vi.fn(async () => makePlainVault([makeAccount('acc_1', '5Existing')])),
        serializeUnlockSession: vi.fn(async () => ({ key: 'a2V5', salt: 'c2FsdA==', iterations: 600_000 })),
        deserializeUnlockSession: vi.fn(async () => ({ key: {}, salt: new Uint8Array(16), iterations: 600_000 })),
        encryptVaultWithSession: vi.fn(async () => DUMMY_ENCRYPTED_VAULT),
        encryptVault: vi.fn(async () => DUMMY_ENCRYPTED_VAULT),
        decryptVault: vi.fn(async () => makePlainVault([makeAccount('acc_1', '5Existing')])),
        assertNewPassword: actual.assertNewPassword,
        validateNewPasswordStrength: vi.fn(() => ({ valid: true, error: null, requirements: {} })),
        needsIterationUpgrade: vi.fn(() => false),
        upgradeSessionIterations: vi.fn(async () => ({
            encryptedVault: DUMMY_ENCRYPTED_VAULT,
            session: { key: {}, salt: new Uint8Array(16), iterations: 600_000 },
        })),
    };
});

vi.mock('../../../domain/accounts', () => ({
    buildSigningKey: vi.fn((account: VaultAccount): AccountSigningKey => ({
        address: account.address,
        publicKey: new Uint8Array(32),
        secretKey: new Uint8Array(64),
        cryptoType: 'sr25519',
    })),
    deriveAddressFromSecret: vi.fn(async () => '5TestAddress'),
    previewGeneratedAccount: vi.fn(async () => ({ mnemonic: 'test mnemonic', address: '5PreviewAddr' })),
    signPayloadWithKey: vi.fn(async () => '0xsig_payload'),
    signRawWithKey: vi.fn(async () => '0xsig_raw'),
    toPublicAccountInfo: vi.fn((a: VaultAccount) => ({
        id: a.id,
        label: a.label,
        address: a.address,
        createdAt: a.createdAt,
        signer: a.signer.kind === KIND.software ? { kind: KIND.software } : a.signer,
    })),
    toPublicAccounts: vi.fn((accounts: { address: string; label: string }[], genesisHash: string | null = null) =>
        accounts.map((a) => ({ address: a.address, name: a.label, type: 'sr25519', genesisHash })),
    ),
}));

const DUMMY_ENCRYPTED_VAULT: EncryptedVault = {
    version: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
    kdf: { algorithm: 'PBKDF2', hash: 'SHA-256', iterations: 600_000, salt: 'AA==' },
    cipher: { algorithm: 'AES-GCM', iv: 'AA==' },
    ciphertext: 'AA==',
};

function makePlainVault(accounts: VaultAccount[] = []): VaultPlaintext {
    return {
        version: 2,
        updatedAt: '2026-01-01T00:00:00.000Z',
        settings: { autoLockMinutes: 15, network: { ...DEFAULT_NETWORK } },
        accounts,
        permissions: {},
        networkData: {},
    };
}

function makeUnlockedState(accounts: { id: string; label: string; address: string }[] = []): VaultUnlockedState {
    return {
        version: 1,
        updatedAt: '2026-01-01T00:00:00.000Z',
        settings: { autoLockMinutes: 15, network: { ...DEFAULT_NETWORK } },
        accounts: accounts.map((a) => ({
            ...a,
            createdAt: '2026-01-01T00:00:00.000Z',
            signer: { kind: KIND.software },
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

function makeAccount(id: string, address: string, label = 'Account'): VaultAccount {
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

function setupUnlockedController(accounts = [{ id: 'acc_1', label: 'Main', address: '5Existing' }]) {
    const controller = new WalletController();
    (controller as any).initialized = true;
    controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
    controller.vault.unlockedState = makeUnlockedState(accounts);
    controller.vault.unlockSession = { key: {}, salt: new Uint8Array(16), iterations: 600_000 } as any;
    controller.vault.signingKeys = new Map();
    return controller;
}

beforeEach(() => {
    for (const key of Object.keys(localStore)) delete localStore[key];
    for (const key of Object.keys(sessionStore)) delete sessionStore[key];
    renameAccountInVaultMock.mockReset();
    addLedgerAccountToVaultMock.mockReset();
    addGeneratedAccountToVaultMock.mockReset();
    ledgerFetchAccountsMock.mockReset();
    vi.mocked(getChainHandle).mockReset();
    setProxyFilterCache(null);
    lockVaultWithSessionMock.mockReset();
    lockVaultWithSessionMock.mockResolvedValue(DUMMY_ENCRYPTED_VAULT);
    unlockVaultMock.mockReset();
});

describe('WalletController.renameAccount', () => {
    it('renames account and returns updated state', async () => {
        const account = makeAccount('acc_1', '5Existing', 'Main');
        const renamedVault = makePlainVault([{ ...account, label: 'New Name' }]);
        renameAccountInVaultMock.mockReturnValue(renamedVault);

        const controller = setupUnlockedController();
        const state = await controller.renameAccount({ address: '5Existing', newLabel: 'New Name' });

        expect(renameAccountInVaultMock).toHaveBeenCalled();
        expect(state.hasVault).toBe(true);
    });

    it('rejects empty address', async () => {
        const controller = setupUnlockedController();
        await expect(controller.renameAccount({ address: '', newLabel: 'X' })).rejects.toThrow(/address.*required/i);
    });

    it('rejects empty label', async () => {
        const controller = setupUnlockedController();
        await expect(controller.renameAccount({ address: '5Existing', newLabel: '' })).rejects.toThrow(
            /name.*required/i,
        );
    });

    it('throws when wallet is locked', async () => {
        const controller = setupUnlockedController();
        controller.vault.unlockedState = null;
        await expect(controller.renameAccount({ address: '5Existing', newLabel: 'X' })).rejects.toThrow();
    });
});

describe('WalletController.addLedgerAccount', () => {
    const ledgerPayload = {
        address: '5LedgerAddr',
        publicKeyHex: '0xabc',
        derivationPath: "m/44'/354'/0'/0'/0'",
        ledgerAccountIndex: 0,
        ledgerAddressOffset: 0,
    };

    it('adds ledger account via patchAndPersistVault', async () => {
        const ledgerAccount = {
            id: 'acct_ledger',
            label: 'Ledger 0',
            address: '5LedgerAddr',
            createdAt: '2026-01-01T00:00:00.000Z',
            signer: {
                kind: KIND.ledger,
                derivationPath: "m/44'/354'/0'/0'/0'",
                publicKeyHex: '0xabc',
                ledgerAccountIndex: 0,
                ledgerAddressOffset: 0,
            },
        };
        addLedgerAccountToVaultMock.mockReturnValue(
            makePlainVault([makeAccount('acc_1', '5Existing'), ledgerAccount as any]),
        );

        const controller = setupUnlockedController();
        const state = await controller.addLedgerAccount(ledgerPayload);

        expect(addLedgerAccountToVaultMock).toHaveBeenCalled();
        expect(state.hasVault).toBe(true);
    });

    it('rejects empty address', async () => {
        const controller = setupUnlockedController();
        await expect(controller.addLedgerAccount({ ...ledgerPayload, address: '' })).rejects.toThrow(
            /address.*required/i,
        );
    });

    it('rejects empty public key', async () => {
        const controller = setupUnlockedController();
        await expect(controller.addLedgerAccount({ ...ledgerPayload, publicKeyHex: '' })).rejects.toThrow(
            /public key.*required/i,
        );
    });

    it('rejects empty derivation path', async () => {
        const controller = setupUnlockedController();
        await expect(controller.addLedgerAccount({ ...ledgerPayload, derivationPath: '' })).rejects.toThrow(
            /derivation path.*required/i,
        );
    });

    it('upgrades watch-only to ledger replacing entry in unlockedState', async () => {
        const existingAccount = makeAccount('acc_1', '5Existing');
        const watchAccount: VaultAccount = {
            id: 'acct_watch',
            label: 'Watch',
            address: '5LedgerAddr',
            createdAt: '2026-01-01T00:00:00.000Z',
            signer: { kind: KIND.watch_only },
        };
        const upgradedAccount: VaultAccount = {
            ...watchAccount,
            label: 'Ledger 0',
            signer: {
                kind: KIND.ledger,
                derivationPath: "m/44'/354'/0'/0'/0'",
                publicKeyHex: '0xabc',
                ledgerAccountIndex: 0,
                ledgerAddressOffset: 0,
            },
        };
        const vaultWithWatch = makePlainVault([existingAccount, watchAccount]);
        const vaultAfterUpgrade = makePlainVault([existingAccount, upgradedAccount]);

        const { decryptVaultWithSession } = await import('../../../domain/crypto');
        vi.mocked(decryptVaultWithSession).mockResolvedValueOnce(vaultWithWatch);
        addLedgerAccountToVaultMock.mockReturnValue(vaultAfterUpgrade);

        const controller = setupUnlockedController([
            { id: 'acc_1', label: 'Main', address: '5Existing' },
            { id: 'acct_watch', label: 'Watch', address: '5LedgerAddr' },
        ]);
        (controller.vault.unlockedState!.accounts[1] as any).signer = { kind: KIND.watch_only };

        await controller.addLedgerAccount(ledgerPayload);

        const accounts = controller.vault.unlockedState!.accounts;
        expect(accounts).toHaveLength(2);
        expect(accounts[1].signer.kind).toBe('ledger');
        expect(accounts[1].label).toBe('Ledger 0');
        expect(controller.vault.ledgerMetadataCache.has('5LedgerAddr')).toBe(true);
    });
});

describe('WalletController.changePassword', () => {
    it('changes password via upgradeSessionIterations', async () => {
        const { decryptVault } = await import('../../../domain/crypto');
        vi.mocked(decryptVault).mockResolvedValue(makePlainVault([makeAccount('acc_1', '5Existing')]));

        const controller = setupUnlockedController();
        const state = await controller.changePassword({
            currentPassword: 'OldPass1!xx',
            newPassword: 'NewPass1!xx',
        });

        expect(state.hasVault).toBe(true);
        expect(state.isLocked).toBe(false);
    });

    it('rejects empty current password', async () => {
        const controller = setupUnlockedController();
        await expect(
            controller.changePassword({
                currentPassword: '',
                newPassword: 'NewPass1!xx',
            }),
        ).rejects.toThrow(/current password.*required/i);
    });

    it('rejects empty new password', async () => {
        const controller = setupUnlockedController();
        await expect(
            controller.changePassword({
                currentPassword: 'OldPass1!xx',
                newPassword: '',
            }),
        ).rejects.toThrow(/new password.*required/i);
    });

    it('rejects short new password', async () => {
        const controller = setupUnlockedController();
        await expect(
            controller.changePassword({
                currentPassword: 'OldPass1!xx',
                newPassword: 'short',
            }),
        ).rejects.toThrow(/8 characters/i);
    });

    it('rejects password without uppercase', async () => {
        const controller = setupUnlockedController();
        await expect(
            controller.changePassword({
                currentPassword: 'OldPass1!xx',
                newPassword: 'alllower1!',
            }),
        ).rejects.toThrow(/uppercase/i);
    });

    it('rejects password without digit', async () => {
        const controller = setupUnlockedController();
        await expect(
            controller.changePassword({
                currentPassword: 'OldPass1!xx',
                newPassword: 'NoDigits!!',
            }),
        ).rejects.toThrow(/number/i);
    });

    it('rejects password without special character', async () => {
        const controller = setupUnlockedController();
        await expect(
            controller.changePassword({
                currentPassword: 'OldPass1!xx',
                newPassword: 'NoSpecial1',
            }),
        ).rejects.toThrow(/special/i);
    });

    it('rejects when wallet is locked', async () => {
        const controller = setupUnlockedController();
        controller.vault.unlockedState = null;
        await expect(
            controller.changePassword({
                currentPassword: 'OldPass1!xx',
                newPassword: 'NewPass1!xx',
            }),
        ).rejects.toThrow();
    });

    it('rejects wrong current password', async () => {
        const { decryptVault } = await import('../../../domain/crypto');
        vi.mocked(decryptVault).mockRejectedValue(new Error('Invalid password.'));

        const controller = setupUnlockedController();
        await expect(
            controller.changePassword({
                currentPassword: 'WrongPass1!',
                newPassword: 'NewPass1!xx',
            }),
        ).rejects.toThrow(/invalid password/i);
    });
});

describe('WalletController.getPopupState', () => {
    it('returns locked state when unlockedState is null', () => {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = null;

        const state = controller.getPopupState();
        expect(state.isLocked).toBe(true);
        expect(state.hasVault).toBe(true);
        expect(state.accounts).toEqual([]);
    });

    it('returns unlocked state with accounts', () => {
        const controller = setupUnlockedController([
            { id: 'a1', label: 'Acc 1', address: '5Addr1' },
            { id: 'a2', label: 'Acc 2', address: '5Addr2' },
        ]);

        const state = controller.getPopupState();
        expect(state.isLocked).toBe(false);
        expect(state.accounts).toHaveLength(2);
    });

    it('returns proxyFilter only from cache scoped to the current genesisHash', () => {
        const controller = setupUnlockedController([{ id: 'a1', label: 'Acc 1', address: '5Addr1' }]);
        setProxyFilterCache(
            {
                specVersion: 100,
                types: [{ name: 'Any', index: 0, deprecated: false }],
                filters: [{ proxyType: 'Any', mode: 'AllowAll', calls: [] }],
            },
            DEFAULT_NETWORK.genesisHash,
        );

        expect(controller.getPopupState().proxyFilter?.types).toEqual([{ name: 'Any', index: 0, deprecated: false }]);

        setProxyFilterCache(
            {
                specVersion: 100,
                types: [{ name: 'Staking', index: 8, deprecated: false }],
                filters: [{ proxyType: 'Staking', mode: 'Allow', calls: [] }],
            },
            '0xother-chain',
        );

        expect(controller.getPopupState().proxyFilter).toBeUndefined();
    });

    it('returns cached proxyRelationships when locked', () => {
        const cachedRels: ProxyRelationship[] = [
            {
                id: 'rel_1',
                kind: KIND.proxy,
                delegateAddress: '5Delegate',
                realAddress: '5Real',
                proxyType: 'Any',
                delay: 0,
                createdAt: new Date().toISOString(),
                realPaysFee: false,
            },
        ];
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = null;
        (controller.vault as any).proxyRelationshipsCacheByGenesis = {
            [controller.lastNetwork.genesisHash]: cachedRels,
        };
        (controller.vault as any).networkConfigCache = { ...controller.lastNetwork };

        const state = controller.getPopupState();
        expect(state.isLocked).toBe(true);
        expect(state.proxyRelationships).toEqual(cachedRels);
    });

    it('returns no vault when encryptedVault is null', () => {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = null;

        const state = controller.getPopupState();
        expect(state.hasVault).toBe(false);
        expect(state.isLocked).toBe(false);
    });

    it('skips proxy filter runtime load when a valid chain-scoped cache exists', async () => {
        const controller = setupUnlockedController([{ id: 'a1', label: 'Acc 1', address: '5Addr1' }]);
        const { getChainHandle } = await import('../../chain');
        mockChainHandle.genesisHash = DEFAULT_NETWORK.genesisHash;
        mockChainHandle.specVersion = 100;
        setProxyFilterCache(
            {
                specVersion: 100,
                types: [{ name: 'Any', index: 0, deprecated: false }],
                filters: [{ proxyType: 'Any', mode: 'AllowAll', calls: [] }],
            },
            DEFAULT_NETWORK.genesisHash,
        );

        await controller.ensureProxyFilterData();

        expect(getChainHandle).toHaveBeenCalledWith(DEFAULT_NETWORK.rpcEndpoint);
    });
});

describe('WalletController.ledgerFetchAccounts', () => {
    it('separates watch-only from existing addresses', async () => {
        const controller = setupUnlockedController([
            { id: 'a1', label: 'Software', address: '5Software' },
            { id: 'a2', label: 'Watch', address: '5Watch' },
        ]);
        (controller.vault.unlockedState!.accounts[1] as any).signer = { kind: KIND.watch_only };

        ledgerFetchAccountsMock.mockResolvedValue([]);

        await controller.ledgerFetchAccounts({ mode: 'sequential', count: 1 });

        expect(ledgerFetchAccountsMock).toHaveBeenCalledTimes(1);
        const request = ledgerFetchAccountsMock.mock.calls[0][0];
        expect(request.existingAddresses.has('5Software')).toBe(true);
        expect(request.existingAddresses.has('5Watch')).toBe(false);
        expect(request.watchOnlyAddresses.has('5Watch')).toBe(true);
        expect(request.watchOnlyAddresses.has('5Software')).toBe(false);
    });
});
