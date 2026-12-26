import { CRYPTO_PROFILES, type CryptoProfile } from '../../../domain/subtensor-crypto/types';
/**
 * Unit tests for controller-coverage (src/background/controller/__tests__/controller-coverage.test.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeAddress, decodeAddress } from '@polkadot/util-crypto';
import {
    KIND,
    type EncryptedVault,
    type VaultAccount,
    type VaultPlaintext,
    type VaultUnlockedState,
    type AccountSigningKey,
    type ProxyRelationship,
} from '../../../shared/types';
import {
    DEFAULT_NETWORK,
    SESSION_KEYS,
    TESTNET_GENESIS_HASH,
    TX_NOTIFY_RATE_LIMIT_MAX_EVENTS,
} from '../../../shared/constants';
import { APPROVAL_ERROR_MESSAGES } from '../../../shared/tx-messages';
import { WalletController } from '..';
import { resolveLockedDeviceSigner } from '../approval';
import { openApprovalWindow, focusApprovalWindow } from '../../../platform/windows';
import { setSessionStorageValue } from '../../../platform/storage';
import { getChainHandle } from '../../chain';

const localStore: Record<string, unknown> = {};
const sessionStore: Record<string, unknown> = {};

const createVaultWithGeneratedAccountMock = vi.fn();
const createVaultWithImportedAccountMock = vi.fn();
const addImportedAccountToVaultMock = vi.fn();
const removeAccountFromVaultMock = vi.fn();
const updateAutoLockMinutesMock = vi.fn();
const revokeOriginMock = vi.fn();
const lockVaultWithSessionMock = vi.fn();
const unlockVaultMock = vi.fn();
const isOriginAllowedMock = vi.fn();
const canOriginAccessAddressMock = vi.fn();
const allowOriginForAccountIdsMock = vi.fn();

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
        createVaultWithGeneratedAccount: (...args: unknown[]) => createVaultWithGeneratedAccountMock(...args),
        createVaultWithImportedAccount: (...args: unknown[]) => createVaultWithImportedAccountMock(...args),
        addImportedAccountToVault: (...args: unknown[]) => addImportedAccountToVaultMock(...args),
        addMultisigAccountToVault: vi.fn((vault: VaultPlaintext) => vault),
        deriveMultisigAddress: vi.fn(() => '5Multisig'),
        removeAccountFromVault: (...args: unknown[]) => removeAccountFromVaultMock(...args),
        updateAutoLockMinutes: (...args: unknown[]) => updateAutoLockMinutesMock(...args),
        revokeOrigin: (...args: unknown[]) => revokeOriginMock(...args),
        lockVaultWithSession: (...args: unknown[]) => lockVaultWithSessionMock(...args),
        unlockVault: (...args: unknown[]) => unlockVaultMock(...args),
        isOriginAllowed: (...args: unknown[]) => isOriginAllowedMock(...args),
        canOriginAccessAddress: (...args: unknown[]) => canOriginAccessAddressMock(...args),
        allowOriginForAccountIds: (...args: unknown[]) => allowOriginForAccountIdsMock(...args),
        getAllowedAccountIdsForOrigin: vi.fn(() => []),
        updateNetwork: vi.fn((vault: VaultPlaintext, network: unknown) => ({
            ...vault,
            settings: { ...vault.settings, network },
            updatedAt: '2026-01-01T00:00:01.000Z',
        })),
    };
});

const estimateProxyTransferFeeMock = vi.fn();
const queryChainProxiesMock = vi.fn();
const signAndSendExtrinsicMock = vi.fn();
const signPayloadUnifiedMock = vi.fn();
const persistAnnouncementFromApprovalMock = vi.fn();

vi.mock('../extrinsic', async (importOriginal) => {
    const mod = await importOriginal<typeof import('../extrinsic')>();
    return {
        ...mod,
        persistAnnouncementFromApproval: (...args: unknown[]) => persistAnnouncementFromApprovalMock(...args),
    };
});

vi.mock('../../rpc', () => ({
    wsRpcCall: vi.fn(),
    closeConnection: vi.fn(),
}));

const mockChainHandle = {
    buildCall: vi.fn(() => new Uint8Array([5, 3])),
    decodeCall: vi.fn(() => ({ palletName: 'Balances', methodName: 'transfer_keep_alive', args: {} })),
    decodeCallRecursive: vi.fn(() => ({
        palletName: 'Balances',
        methodName: 'transfer_keep_alive',
        args: {},
    })),
    getSignerPayload: vi.fn(async (_call: unknown, address: string) => ({ payload: { address } })),
    getFeeEstimate: vi.fn(async () => 1000n),
    endpoint: 'wss://test',
    genesisHash: '0x',
    specVersion: 1,
    transactionVersion: 1,
    getMetadataHex: vi.fn(() => '0x'),
    buildBatchAll: vi.fn(),
    flattenBatch: vi.fn(),
    getConstant: vi.fn(),
    decodeCallFromPayload: vi.fn(),
    decodeModuleError: vi.fn(),
    assembleSignedExtrinsic: vi.fn(),
    getNonce: vi.fn(),
    ensureAlive: vi.fn(),
    submitExtrinsic: vi.fn(),
    submitAndWatch: vi.fn(),
    subscribe: vi.fn(),
    getStorage: vi.fn(),
    buildStorageKey: vi.fn(() => '0xconsent'),
    getBlockEvents: vi.fn(async () => []),
    runtimeCall: vi.fn(),
    request: vi.fn(),
    getMetadataAtBlock: vi.fn(async () => '0x'),
    getPalletIndex: vi.fn(() => 0),
    disconnect: vi.fn(),
};

vi.mock('../../chain', () => ({
    getChainHandle: vi.fn(() => Promise.resolve(mockChainHandle)),
    CallDecodeError: class extends Error {},
    PALLETS: { Balances: 'Balances', Proxy: 'Proxy' },
    CALLS: {
        Balances: { transfer_keep_alive: 'transfer_keep_alive', transfer_all: 'transfer_all' },
        Proxy: { proxy: 'proxy', announce: 'announce' },
    },
}));

let wrapForProxyOverride: { request: unknown; announceMetadata?: unknown } | null = null;
let wrapForMultisigOverride: { request: unknown; callDataHex?: string } | null = null;
let signPlanOverride: unknown = null;
const cacheMultisigCallDataMock = vi.fn();
const assertNothingLostMock = vi.fn(async (..._args: unknown[]) => undefined);

vi.mock('../../proxy-chain', async (importOriginal) => {
    const mod = await importOriginal<typeof import('../../proxy-chain')>();
    return {
        ...mod,
        estimateProxyTransferFee: (...args: unknown[]) => estimateProxyTransferFeeMock(...args),
        queryChainProxies: (...args: unknown[]) => queryChainProxiesMock(...args),
        assertNothingLost: (...args: unknown[]) => assertNothingLostMock(...args),
        maybeWrapForProxy: (...args: Parameters<typeof mod.maybeWrapForProxy>) =>
            wrapForProxyOverride ? Promise.resolve(wrapForProxyOverride) : mod.maybeWrapForProxy(...args),
        maybeWrapForMultisig: (...args: Parameters<typeof mod.maybeWrapForMultisig>) =>
            wrapForMultisigOverride ? Promise.resolve(wrapForMultisigOverride) : mod.maybeWrapForMultisig(...args),
    };
});

vi.mock('../multisig', async (importOriginal) => {
    const mod = await importOriginal<typeof import('../multisig')>();
    return {
        ...mod,
        cacheMultisigCallData: (...args: unknown[]) => cacheMultisigCallDataMock(...args),
    };
});

vi.mock('../../../domain/proxy-signing-plan', async (importOriginal) => {
    const mod = await importOriginal<typeof import('../../../domain/proxy-signing-plan')>();
    return {
        ...mod,
        resolveSignPayloadExecution: (...args: Parameters<typeof mod.resolveSignPayloadExecution>) =>
            signPlanOverride ?? mod.resolveSignPayloadExecution(...args),
    };
});

vi.mock('../../signing/engine-papi', () => ({
    signAndSendExtrinsic: (...args: unknown[]) => signAndSendExtrinsicMock(...args),
}));

vi.mock('../../signing', () => ({
    signAndSendExtrinsic: (...args: unknown[]) => signAndSendExtrinsicMock(...args),
    signPayloadUnified: (...args: unknown[]) => signPayloadUnifiedMock(...args),
    SoftwareSignerAdapter: class {
        constructor(
            _account: unknown,
            _key: unknown,
            _context: unknown,
            readonly resolveContext?: (...args: any[]) => Promise<unknown>,
        ) {}
        readonly isHardware = false;
        async signRaw(_request: unknown, _network: unknown) {
            return '0xsig_raw';
        }
        async signPayload() {
            return '0xsig_payload';
        }
    },
    LedgerSignerAdapter: class MockLedgerSignerAdapter {
        readonly isHardware = true;
        async signRaw(_request: unknown, _network: unknown) {
            return '0xsig_raw_ledger';
        }
        async signPayload() {
            return '0xsig_payload_ledger';
        }
        static fromPublicMetadata() {
            return new MockLedgerSignerAdapter();
        }
    },
}));

const { qrAdapterInstances } = vi.hoisted(() => ({ qrAdapterInstances: [] as any[] }));

vi.mock('../../qr-signer/adapter', () => ({
    QrSignerAdapter: class MockQrSignerAdapter {
        readonly isHardware = false;
        readonly signerKind = 'qr_signer';
        readonly signingTimeoutMs = 300_000;
        pendingUosPayload: Uint8Array | null = null;
        payloadReady: Promise<void>;
        private resolvePayloadReady: (() => void) | undefined;

        constructor(readonly cryptoType: string) {
            this.payloadReady = new Promise<void>((resolve) => {
                this.resolvePayloadReady = resolve;
            });
            qrAdapterInstances.push(this);
        }

        private rejectScan: ((error: Error) => void) | undefined;
        signRaw = () => new Promise<string>((_, reject) => (this.rejectScan = reject));

        cancel = vi.fn(() => {
            this.rejectScan?.(new Error('QR signing was cancelled.'));
            this.resolvePayloadReady?.();
            this.pendingUosPayload = null;
            this.payloadReady = new Promise<void>((resolve) => {
                this.resolvePayloadReady = resolve;
            });
        });
    },
}));

vi.mock('../../../domain/crypto', () => ({
    createUnlockSession: vi.fn(async () => ({ key: {}, salt: new Uint8Array(16), iterations: 600_000 })),
    decryptVaultWithSession: vi.fn(async (_enc: unknown, _session: unknown) =>
        makePlainVault([makeAccount('acc_1', '5Existing')]),
    ),
    serializeUnlockSession: vi.fn(async () => ({ key: 'a2V5', salt: 'c2FsdA==', iterations: 600_000 })),
    deserializeUnlockSession: vi.fn(async () => ({ key: {}, salt: new Uint8Array(16), iterations: 600_000 })),
    encryptVaultWithSession: vi.fn(async () => DUMMY_ENCRYPTED_VAULT),
    encryptVault: vi.fn(async () => DUMMY_ENCRYPTED_VAULT),
    generateTransferCode: vi.fn(() => '4821093755126604'),
    decryptVault: vi.fn(async () => makePlainVault()),
    assertNewPassword: vi.fn(),
    validateNewPasswordStrength: vi.fn(() => ({ valid: true, error: null, requirements: {} })),
    needsIterationUpgrade: vi.fn(() => false),
    upgradeSessionIterations: vi.fn(async () => ({
        encryptedVault: DUMMY_ENCRYPTED_VAULT,
        session: { key: {}, salt: new Uint8Array(16), iterations: 600_000 },
    })),
}));

vi.mock('../../../domain/accounts', () => ({
    buildSigningKey: vi.fn((account: VaultAccount): AccountSigningKey => ({
        address: account.address,
        publicKey: new Uint8Array(32),
        secretKey: new Uint8Array(64),
        cryptoType: 'sr25519',
    })),
    deriveAddressFromSecret: vi.fn(async () => '5TestAddress'),
    exportedSecret: vi.fn((secret: string) => `exported ${secret}`),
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

const ADDRESS_A = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const ADDRESS_B = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';

function authorizeOrigin(controller: WalletController, address = ADDRESS_A, signerKind?: string): void {
    vi.spyOn(controller.permissionState, 'getEffectiveAccounts').mockReturnValue([
        {
            address,
            name: 'Authorized account',
            type: signerKind === KIND.ledger ? 'ed25519' : 'sr25519',
            genesisHash: null,
            ...(signerKind ? { signerKind } : {}),
        },
    ]);
    isOriginAllowedMock.mockReturnValue(true);
    canOriginAccessAddressMock.mockReturnValue(true);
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

beforeEach(() => {
    for (const key of Object.keys(localStore)) delete localStore[key];
    for (const key of Object.keys(sessionStore)) delete sessionStore[key];
    createVaultWithGeneratedAccountMock.mockReset();
    createVaultWithImportedAccountMock.mockReset();
    addImportedAccountToVaultMock.mockReset();
    removeAccountFromVaultMock.mockReset();
    updateAutoLockMinutesMock.mockReset();
    revokeOriginMock.mockReset();
    lockVaultWithSessionMock.mockReset();
    unlockVaultMock.mockReset();
    isOriginAllowedMock.mockReset();
    canOriginAccessAddressMock.mockReset();
    allowOriginForAccountIdsMock.mockReset();
    vi.mocked(openApprovalWindow).mockReset();
    vi.mocked(openApprovalWindow).mockResolvedValue(123);
    vi.mocked(focusApprovalWindow).mockReset();
    vi.mocked(focusApprovalWindow).mockResolvedValue(false);
    vi.mocked(setSessionStorageValue).mockClear();
    estimateProxyTransferFeeMock.mockReset();
    queryChainProxiesMock.mockReset();
    queryChainProxiesMock.mockResolvedValue([]);
    signAndSendExtrinsicMock.mockReset();
    signPayloadUnifiedMock.mockReset();
    cacheMultisigCallDataMock.mockReset();
    persistAnnouncementFromApprovalMock.mockReset();
    qrAdapterInstances.length = 0;
    wrapForProxyOverride = null;
    wrapForMultisigOverride = null;
    signPlanOverride = null;
    vi.mocked(getChainHandle).mockResolvedValue(mockChainHandle as never);
});

describe('deferred queues (session persistence)', () => {
    const DEFERRED_ANNOUNCEMENT = {
        meta: {
            callHash: '0x' + '22'.repeat(32),
            callDataHex: '0x0503001122',
            delay: 5,
            realAddress: '5RealAddress',
            delegateAddress: '5DelegateAddress',
            proxyType: 'Any',
        },
        rpcEndpoint: 'wss://test-endpoint',
    };
    const DEFERRED_CALL_DATA = {
        multisigAddress: '5MultisigAddress',
        innerCallHex: '0x0503001122',
        genesisHash: DEFAULT_NETWORK.genesisHash,
    };

    function makeQueueController(): WalletController {
        const controller = new WalletController();
        (controller as any).initialized = true;
        return controller;
    }

    it('persists an enqueued announcement to session storage', async () => {
        const controller = makeQueueController();

        await controller.enqueueDeferredAnnouncement(DEFERRED_ANNOUNCEMENT);

        expect(controller.deferredAnnouncements).toEqual([DEFERRED_ANNOUNCEMENT]);
        expect(sessionStore[SESSION_KEYS.deferredAnnouncements]).toEqual([DEFERRED_ANNOUNCEMENT]);
    });

    it('persists enqueued multisig call data to session storage', async () => {
        const controller = makeQueueController();

        await controller.enqueueDeferredMultisigCallData(DEFERRED_CALL_DATA);

        expect(controller.deferredMultisigCallData).toEqual([DEFERRED_CALL_DATA]);
        expect(sessionStore[SESSION_KEYS.deferredMultisigCallData]).toEqual([DEFERRED_CALL_DATA]);
    });

    it('restores both queues from session storage on init and drops malformed items', async () => {
        sessionStore[SESSION_KEYS.deferredAnnouncements] = [DEFERRED_ANNOUNCEMENT, { bogus: true }];
        sessionStore[SESSION_KEYS.deferredMultisigCallData] = [DEFERRED_CALL_DATA, { bogus: true }];

        const controller = new WalletController();
        await controller.init();

        expect(controller.deferredAnnouncements).toEqual([DEFERRED_ANNOUNCEMENT]);
        expect(controller.deferredMultisigCallData).toEqual([DEFERRED_CALL_DATA]);
    });

    it('flushes deferred call data and clears the persisted queue when unlocked', async () => {
        const controller = makeQueueController();
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState();
        controller.vault.unlockSession = { key: {}, salt: new Uint8Array(16), iterations: 600_000 } as any;
        lockVaultWithSessionMock.mockResolvedValue(DUMMY_ENCRYPTED_VAULT);
        await controller.enqueueDeferredMultisigCallData(DEFERRED_CALL_DATA);

        await (controller as any).flushDeferredMultisigCallData();

        expect(controller.deferredMultisigCallData).toEqual([]);
        expect(sessionStore[SESSION_KEYS.deferredMultisigCallData]).toEqual([]);
    });

    it('re-queues deferred call data when the flush write fails', async () => {
        const controller = makeQueueController();
        await controller.enqueueDeferredMultisigCallData(DEFERRED_CALL_DATA);

        await (controller as any).flushDeferredMultisigCallData();

        expect(controller.deferredMultisigCallData).toEqual([DEFERRED_CALL_DATA]);
        expect(sessionStore[SESSION_KEYS.deferredMultisigCallData]).toEqual([DEFERRED_CALL_DATA]);
    });
});

describe('WalletController.createWallet (generate)', () => {
    it('creates a generated vault and returns mnemonic', async () => {
        const account = makeAccount('acc_1', '5GenAddr', 'Generated');
        const vault = makePlainVault([account]);

        createVaultWithGeneratedAccountMock.mockResolvedValue({
            encryptedVault: DUMMY_ENCRYPTED_VAULT,
            vault,
            mnemonic: 'test mnemonic words',
        });

        const controller = new WalletController();
        await controller.init();

        const result = await controller.createWallet({
            mode: 'generate',
            password: 'StrongPass1!',
            label: 'My wallet',
        });

        expect(result.mnemonic).toBe('test mnemonic words');
        expect(createVaultWithGeneratedAccountMock).toHaveBeenCalledWith('StrongPass1!', 'My wallet', 'sr25519', {
            deriveProfileAddress: expect.any(Function),
        });

        const state = controller.getPopupState();
        expect(state.hasVault).toBe(true);
        expect(state.isLocked).toBe(false);
    });
});

describe('WalletController.createWallet over a wallet', () => {
    it.each([
        { mode: 'generate', password: 'StrongPass1!' },
        { mode: 'import', password: 'StrongPass1!', mnemonic: 'test seed phrase words' },
    ] as const)('refuses to $mode a second one, whose keys would replace the first', async (payload) => {
        const vault = makePlainVault([makeAccount('acc_2', '5Second')]);
        const second = { ...DUMMY_ENCRYPTED_VAULT, data: 'second' };
        createVaultWithGeneratedAccountMock.mockResolvedValue({ encryptedVault: second, vault, mnemonic: 'words' });
        createVaultWithImportedAccountMock.mockResolvedValue({ encryptedVault: second, vault });
        const controller = new WalletController();
        await controller.init();
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;

        await expect(controller.createWallet(payload)).rejects.toThrow('Wallet already exists');

        expect(controller.vault.encryptedVault).toBe(DUMMY_ENCRYPTED_VAULT);
    });
});

describe('WalletController.createWallet (import)', () => {
    it('creates a vault from imported mnemonic', async () => {
        const account = makeAccount('acc_1', '5ImpAddr', 'Imported');
        const vault = makePlainVault([account]);

        createVaultWithImportedAccountMock.mockResolvedValue({
            encryptedVault: DUMMY_ENCRYPTED_VAULT,
            vault,
        });

        const controller = new WalletController();
        await controller.init();

        const result = await controller.createWallet({
            mode: 'import',
            password: 'StrongPass1!',
            mnemonic: 'test seed phrase words',
        });

        expect(result.mnemonic).toBeUndefined();
        expect(createVaultWithImportedAccountMock).toHaveBeenCalledWith(
            'test seed phrase words',
            'StrongPass1!',
            undefined,
            'sr25519',
            { deriveProfileAddress: expect.any(Function) },
        );
    });

    it('rejects empty password', async () => {
        const controller = new WalletController();
        await controller.init();

        await expect(
            controller.createWallet({
                mode: 'generate',
                password: '',
            }),
        ).rejects.toThrow(/password is required/i);
    });
});

describe('WalletController.addImportedAccount', () => {
    it('adds account and returns updated state', async () => {
        const existing = makeAccount('acc_1', '5Existing');
        const newAccount = makeAccount('acc_2', '5NewAddr', 'Imported 2');
        const patchedVault = makePlainVault([existing, newAccount]);

        addImportedAccountToVaultMock.mockResolvedValue(patchedVault);
        lockVaultWithSessionMock.mockResolvedValue(DUMMY_ENCRYPTED_VAULT);

        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState([{ id: 'acc_1', label: 'Account', address: '5Existing' }]);
        controller.vault.unlockSession = { key: {}, salt: new Uint8Array(16), iterations: 600_000 } as any;
        controller.vault.signingKeys = new Map();

        await controller.addImportedAccount({ mnemonic: 'test mnemonic words' });

        expect(addImportedAccountToVaultMock).toHaveBeenCalled();
        const state = controller.getPopupState();
        expect(state.accounts).toHaveLength(2);
    });

    it('rejects empty mnemonic', async () => {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState();

        await expect(controller.addImportedAccount({ mnemonic: '' })).rejects.toThrow(/mnemonic is required/i);
    });
});

describe('WalletController.removeAccount', () => {
    it('removes account and zeroes signing key', async () => {
        const acct2 = makeAccount('acc_2', '5Addr2', 'Account 2');
        const patchedVault = makePlainVault([acct2]);

        removeAccountFromVaultMock.mockReturnValue(patchedVault);
        lockVaultWithSessionMock.mockResolvedValue(DUMMY_ENCRYPTED_VAULT);

        const secretKey = new Uint8Array(64).fill(0xab);
        const publicKey = new Uint8Array(32).fill(0xcd);

        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState([
            { id: 'acc_1', label: 'Account 1', address: '5Addr1' },
            { id: 'acc_2', label: 'Account 2', address: '5Addr2' },
        ]);
        controller.vault.unlockSession = { key: {}, salt: new Uint8Array(16), iterations: 600_000 } as any;
        controller.vault.signingKeys = new Map([
            ['5Addr1', { address: '5Addr1', publicKey, secretKey, cryptoType: 'sr25519' as const }],
            [
                '5Addr2',
                {
                    address: '5Addr2',
                    publicKey: new Uint8Array(32),
                    secretKey: new Uint8Array(64),
                    cryptoType: 'sr25519' as const,
                },
            ],
        ]);

        await controller.removeAccount({ address: '5Addr1' });

        expect(secretKey.every((b) => b === 0)).toBe(true);
        expect(publicKey.every((b) => b === 0)).toBe(true);
        expect(controller.vault.signingKeys.has('5Addr1')).toBe(false);
        expect(controller.vault.signingKeys.has('5Addr2')).toBe(true);
    });

    it('rejects empty address', async () => {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState();

        await expect(controller.removeAccount({ address: '' })).rejects.toThrow(/address is required/i);
    });
});

describe('WalletController.updateAutoLock', () => {
    it('updates auto-lock minutes through vault patch', async () => {
        const patchedVault = makePlainVault();
        patchedVault.settings.autoLockMinutes = 30;

        updateAutoLockMinutesMock.mockReturnValue(patchedVault);
        lockVaultWithSessionMock.mockResolvedValue(DUMMY_ENCRYPTED_VAULT);

        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState();
        controller.vault.unlockSession = { key: {}, salt: new Uint8Array(16), iterations: 600_000 } as any;
        controller.vault.signingKeys = new Map();

        const state = await controller.updateAutoLock({ minutes: 30 });

        expect(updateAutoLockMinutesMock).toHaveBeenCalled();
        expect(state.autoLockMinutes).toBe(30);
    });
});

describe('WalletController.revokeOrigin', () => {
    it('revokes origin permissions and returns updated state', async () => {
        const patchedVault = makePlainVault();

        revokeOriginMock.mockReturnValue(patchedVault);
        lockVaultWithSessionMock.mockResolvedValue(DUMMY_ENCRYPTED_VAULT);

        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = {
            ...makeUnlockedState(),
            permissions: {
                'https://dapp.example': {
                    origin: 'https://dapp.example',
                    accountIds: ['acc_1'],
                    updatedAt: '2026-01-01T00:00:00.000Z',
                },
            },
        };
        controller.vault.unlockSession = { key: {}, salt: new Uint8Array(16), iterations: 600_000 } as any;
        controller.vault.signingKeys = new Map();

        const state = await controller.revokeOrigin({ origin: 'https://dapp.example' });

        expect(revokeOriginMock).toHaveBeenCalled();
        expect(state.permissions).toHaveLength(0);
    });

    it('rejects empty origin', async () => {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState();

        await expect(controller.revokeOrigin({ origin: '' })).rejects.toThrow(/origin is required/i);
    });
});

describe('WalletController.pageRpc sign flows', () => {
    it('wallet_signRaw rejects when origin is not authorized (unlocked state)', async () => {
        isOriginAllowedMock.mockReturnValue(false);

        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState();
        (controller as any).approvalRequests = {};

        const result = await controller.pageRpc({
            origin: 'https://evil.example',
            method: 'wallet_signRaw',
            params: { address: '5Addr1', data: '0xdeadbeef', type: 'bytes' },
        });

        expect(result.status).toBe('rejected');
        expect((result as any).error).toBe('Origin is not authorized. Call enable() first.');
        expect(Object.keys((controller as any).approvalRequests).length).toBe(0);
    });

    it('wallet_signPayload rejects when origin is not authorized', async () => {
        isOriginAllowedMock.mockReturnValue(false);

        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState();
        (controller as any).approvalRequests = {};

        const result = await controller.pageRpc({
            origin: 'https://evil.example',
            method: 'wallet_signPayload',
            params: {
                address: '5Addr1',
                blockHash: '0x' + 'ab'.repeat(32),
                era: '0x00',
                genesisHash: '0x' + 'cd'.repeat(32),
                method: '0x0501',
            },
        });

        expect(result.status).toBe('rejected');
        expect((result as any).error).toBe('Origin is not authorized. Call enable() first.');
        expect(Object.keys((controller as any).approvalRequests).length).toBe(0);
    });

    it('wallet_signRaw creates approval request when origin is allowed', async () => {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState();
        (controller as any).approvalRequests = {};
        authorizeOrigin(controller);

        const result = await controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_signRaw',
            params: { address: ADDRESS_A, data: '0xdeadbeef', type: 'bytes' },
        });

        expect(result.status).toBe('pending');
    });

    it.each(
        (Object.keys(CRYPTO_PROFILES) as CryptoProfile[]).filter(
            (profile) => CRYPTO_PROFILES[profile].message === null,
        ),
    )('wallet_signRaw rejects %s without approval or unlocking', async (profile) => {
        for (const locked of [false, true]) {
            const controller = new WalletController();
            (controller as any).initialized = true;
            controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
            const state = makeUnlockedState([{ id: 'pq', label: 'PQ', address: ADDRESS_A }]);
            state.accounts[0].cryptoType = profile;
            controller.vault.unlockedState = locked ? null : state;
            (controller as any).approvalRequests = {};
            authorizeOrigin(controller);
            vi.mocked(controller.permissionState.getEffectiveAccounts).mockReturnValue([
                { address: ADDRESS_A, name: 'PQ', type: profile, genesisHash: null, signerKind: KIND.software },
            ]);
            const unlockCalls = unlockVaultMock.mock.calls.length;
            const windows = vi.mocked(openApprovalWindow).mock.calls.length;
            expect(
                await controller.pageRpc({
                    origin: `https://${profile}-${locked}.example`,
                    method: 'wallet_signRaw',
                    params: { address: ADDRESS_A, data: '0xdeadbeef', type: 'bytes' },
                }),
            ).toEqual({ status: 'error', error: 'Post-quantum arbitrary message signing is not supported.' });
            expect(Object.keys((controller as any).approvalRequests)).toHaveLength(0);
            expect(unlockVaultMock).toHaveBeenCalledTimes(unlockCalls);
            expect(openApprovalWindow).toHaveBeenCalledTimes(windows);
        }
    });

    it('rate-limits wallet_signRaw after SIGN_RATE_LIMIT_MAX_REQUESTS requests from same origin', async () => {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState();
        (controller as any).approvalRequests = {};
        authorizeOrigin(controller);

        const origin = 'https://rate-limit-test.example';
        for (let i = 0; i < 10; i++) {
            const result = await controller.pageRpc({
                origin,
                method: 'wallet_signRaw',
                params: { address: ADDRESS_A, data: '0xdeadbeef', type: 'bytes' },
            });
            expect(result.status).toBe('pending');
        }

        const limitedResult = await controller.pageRpc({
            origin,
            method: 'wallet_signRaw',
            params: { address: ADDRESS_A, data: '0xdeadbeef', type: 'bytes' },
        });
        expect(limitedResult.status).toBe('error');
        expect((limitedResult as { status: string; error: string }).error).toContain('Too many signing requests');
    });

    it('rate-limit is per-origin — different origins are independent', async () => {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState();
        (controller as any).approvalRequests = {};
        authorizeOrigin(controller);

        const result = await controller.pageRpc({
            origin: 'https://other-origin.example',
            method: 'wallet_signRaw',
            params: { address: ADDRESS_A, data: '0xdeadbeef', type: 'bytes' },
        });
        expect(result.status).toBe('pending');
    });

    it('wallet_signRaw rejects when wallet is locked and origin has no cached accounts', async () => {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = null;
        (controller as any).approvalRequests = {};

        const result = await controller.pageRpc({
            origin: 'https://evil.example',
            method: 'wallet_signRaw',
            params: { address: '5Addr1', data: '0xdeadbeef', type: 'bytes' },
        });

        expect(result.status).toBe('rejected');
        expect((result as any).error).toBe('Origin is not authorized. Call enable() first.');
    });

    it('wallet_signPayload rejects when wallet is locked and origin has no cached accounts', async () => {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = null;
        (controller as any).approvalRequests = {};

        const result = await controller.pageRpc({
            origin: 'https://evil.example',
            method: 'wallet_signPayload',
            params: {
                address: '5Addr1',
                blockHash: '0x' + 'ab'.repeat(32),
                era: '0x00',
                genesisHash: '0x' + 'cd'.repeat(32),
                method: '0x0501',
            },
        });

        expect(result.status).toBe('rejected');
        expect((result as any).error).toBe('Origin is not authorized. Call enable() first.');
    });

    it('wallet_signRaw creates approval when wallet is locked and origin is cached', async () => {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = null;
        (controller as any).approvalRequests = {};
        authorizeOrigin(controller);

        const result = await controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_signRaw',
            params: { address: ADDRESS_A, data: '0xdeadbeef', type: 'bytes' },
        });

        expect(result.status).toBe('pending');
    });

    it('stores ledger signerKind for locked sign_payload requests from cached authorized accounts', async () => {
        const ledgerAddress = ADDRESS_B;

        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = null;
        (controller as any).approvalRequests = {};
        authorizeOrigin(controller, ledgerAddress, KIND.ledger);

        const result = await controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_signPayload',
            params: {
                address: ledgerAddress,
                blockHash: '0x' + 'ab'.repeat(32),
                era: '0x00',
                genesisHash: '0x' + 'cd'.repeat(32),
                method: '0x0501',
            },
        });

        expect(result.status).toBe('pending');
        const requests = (controller as any).approvalRequests;
        const ids = Object.keys(requests);
        expect(ids.length).toBe(1);
        expect(requests[ids[0]].data.signerKind).toBe('ledger');
    });

    it('approves locked ledger sign_payload without password via cached account metadata', async () => {
        const ledgerAddress = ADDRESS_B;

        signPayloadUnifiedMock.mockResolvedValue({ signature: '0xledger_sig', signedTransaction: '0xtx' });

        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = null;
        controller.vault.ledgerMetadataCache.set(ledgerAddress, {
            kind: KIND.ledger,
            publicKeyHex: '0x' + 'ab'.repeat(32),
            derivationPath: "m/44'/354'/0'/0'/0'",
            ledgerAccountIndex: 0,
            ledgerAddressOffset: 0,
        });
        (controller as any).approvalRequests = {};
        authorizeOrigin(controller, ledgerAddress, KIND.ledger);

        const pageResult = await controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_signPayload',
            params: {
                address: ledgerAddress,
                blockHash: '0x' + 'ab'.repeat(32),
                era: '0x00',
                genesisHash: DEFAULT_NETWORK.genesisHash,
                method: '0x0501',
                specVersion: '0x00000001',
                transactionVersion: '0x00000001',
            },
        });

        expect(pageResult.status).toBe('pending');
        const requests = (controller as any).approvalRequests as Record<
            string,
            { id: string; data: { signerKind: string } }
        >;
        const requestId = Object.keys(requests)[0];
        expect(requests[requestId].data.signerKind).toBe(KIND.ledger);

        const approvedResult = await controller.approveRequest({ requestId });
        expect(approvedResult.status).toBe('approved');
    });

    it('approves locked ledger sign_payload without password when ledgerMetadataCache is empty but accountsPublicCache has Ledger signer', async () => {
        const ledgerAddress = ADDRESS_B;

        signPayloadUnifiedMock.mockResolvedValue({ signature: '0xledger_sig', signedTransaction: '0xtx' });

        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = null;
        controller.vault.ledgerMetadataCache.clear();
        controller.vault.accountsPublicCache = [
            {
                id: 'acc_ledger',
                label: 'Ledger',
                address: ledgerAddress,
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: {
                    kind: KIND.ledger,
                    publicKeyHex: '0x' + 'ab'.repeat(32),
                    derivationPath: "m/44'/354'/0'/0'/0'",
                    ledgerAccountIndex: 0,
                    ledgerAddressOffset: 0,
                },
            },
        ];
        (controller as any).approvalRequests = {};
        authorizeOrigin(controller, ledgerAddress, KIND.ledger);

        const pageResult = await controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_signPayload',
            params: {
                address: ledgerAddress,
                blockHash: '0x' + 'ab'.repeat(32),
                era: '0x00',
                genesisHash: DEFAULT_NETWORK.genesisHash,
                method: '0x0501',
                specVersion: '0x00000001',
                transactionVersion: '0x00000001',
            },
        });

        expect(pageResult.status).toBe('pending');
        const requests = (controller as any).approvalRequests as Record<
            string,
            { id: string; data: { signerKind: string } }
        >;
        const requestId = Object.keys(requests)[0];
        expect(requests[requestId].data.signerKind).toBe(KIND.ledger);

        const approvedResult = await controller.approveRequest({ requestId });
        expect(approvedResult.status).toBe('approved');
    });

    it('wallet_getAccounts returns error when wallet is locked', async () => {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = null;
        (controller as any).approvalRequests = {};

        const result = await controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_getAccounts',
        });

        expect(result.status).toBe('error');
        if (result.status === 'error') {
            expect(result.error).toMatch(/locked/i);
        }
    });

    it('unsupported RPC method returns error', async () => {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState();
        (controller as any).approvalRequests = {};

        const result = await controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_unknown' as any,
        });

        expect(result.status).toBe('error');
        if (result.status === 'error') {
            expect(result.error).toMatch(/unsupported method/i);
        }
    });

    it('pageRpc returns error when vault is not initialized', async () => {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = null;
        controller.vault.unlockedState = null;
        (controller as any).approvalRequests = {};

        const result = await controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_enable',
        });

        expect(result.status).toBe('error');
        if (result.status === 'error') {
            expect(result.error).toMatch(/not initialized/i);
        }
    });

    it('wallet_notify_tx_submitted rejects for unauthorized origin', async () => {
        isOriginAllowedMock.mockReturnValue(false);
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState();

        await expect(
            controller.pageRpc({
                origin: 'https://evil.example',
                method: 'wallet_notify_tx_submitted',
                params: {
                    txHash: `0x${'ab'.repeat(32)}`,
                    phase: 'submitted',
                },
            }),
        ).rejects.toThrow('Origin is not authorized. Call enable() first.');
    });

    it('wallet_notify_tx_submitted tracks submitted -> finalized lifecycle by txHash', async () => {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState([{ id: 'acc_1', label: 'Main', address: ADDRESS_B }]);
        authorizeOrigin(controller, ADDRESS_B);
        controller.lastCleanupAt = Date.now();
        controller.lastTxOperationCleanupAt = Date.now();

        const txHash = `0x${'12'.repeat(32)}`;
        const writesBeforeSubmit = vi.mocked(setSessionStorageValue).mock.calls.length;
        const submitted = await controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_notify_tx_submitted',
            params: {
                txHash,
                phase: 'submitted',
                address: ADDRESS_B,
                kind: 'transfer',
            },
        });
        expect(submitted.status).toBe('approved');
        if (submitted.status !== 'approved') return;
        const operationId = (submitted.result as { operationId: string }).operationId;

        const statusAfterSubmit = await controller.getTxOperationStatus({ operationId });
        expect(statusAfterSubmit?.phase).toBe('submitting');
        expect(statusAfterSubmit?.finalizationStatus).toBe('submitted');
        expect(statusAfterSubmit?.txHash).toBe(txHash);
        expect(vi.mocked(setSessionStorageValue).mock.calls.length - writesBeforeSubmit).toBe(1);

        const finalized = await controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_notify_tx_submitted',
            params: {
                txHash,
                phase: 'finalized',
                address: ADDRESS_B,
            },
        });
        expect(finalized.status).toBe('approved');
        if (finalized.status !== 'approved') return;
        const finalizedOperationId = (finalized.result as { operationId: string }).operationId;
        expect(finalizedOperationId).toBe(operationId);

        const statusAfterFinalize = await controller.getTxOperationStatus({ operationId });
        expect(statusAfterFinalize?.phase).toBe('done');
        expect(statusAfterFinalize?.finalizationStatus).toBe('finalized');
    });

    it('wallet_notify_tx_submitted enforces per-origin rate limit', async () => {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState();
        authorizeOrigin(controller);

        for (let i = 0; i < TX_NOTIFY_RATE_LIMIT_MAX_EVENTS; i += 1) {
            const suffix = i.toString(16).padStart(2, '0');
            const hash = `0x${suffix.repeat(32)}`;
            const res = await controller.pageRpc({
                origin: 'https://dapp.example',
                method: 'wallet_notify_tx_submitted',
                params: { txHash: hash, phase: 'submitted' },
            });
            expect(res.status).toBe('approved');
        }

        await expect(
            controller.pageRpc({
                origin: 'https://dapp.example',
                method: 'wallet_notify_tx_submitted',
                params: {
                    txHash: `0x${'ff'.repeat(32)}`,
                    phase: 'submitted',
                },
            }),
        ).rejects.toThrow('Too many tx notifications for this origin. Retry later.');
    });
});

describe('WalletController.exportMnemonic', () => {
    function setupUnlockedController() {
        const target = makeAccount('acc_1', '5Existing', 'Main');
        const other = makeAccount('acc_2', '5Other', 'Secondary');
        const vault = makePlainVault([target, other]);

        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState([
            { id: 'acc_1', label: 'Main', address: '5Existing' },
            { id: 'acc_2', label: 'Secondary', address: '5Other' },
        ]);
        controller.vault.unlockSession = { key: {}, salt: new Uint8Array(16), iterations: 600_000 } as any;
        controller.vault.signingKeys = new Map();

        return { controller, vault, target };
    }

    it('returns mnemonic for the correct account when password is valid', async () => {
        const { controller, vault, target } = setupUnlockedController();
        unlockVaultMock.mockResolvedValue({
            vault,
            session: { key: {}, salt: new Uint8Array(16), iterations: 600_000 },
        });

        const result = await controller.exportMnemonic({ address: '5Existing', password: 'ValidPass1!' });

        expect(result.mnemonic).toBe(`exported ${(target.signer as { mnemonic: string }).mnemonic}`);
        expect(unlockVaultMock).toHaveBeenCalledWith(DUMMY_ENCRYPTED_VAULT, 'ValidPass1!');
    });

    it('throws when password is wrong (unlockVault rejects)', async () => {
        const { controller } = setupUnlockedController();
        unlockVaultMock.mockRejectedValue(new Error('Invalid password.'));

        await expect(controller.exportMnemonic({ address: '5Existing', password: 'WrongPass' })).rejects.toThrow(
            /invalid password/i,
        );
    });

    it('throws "Account not found" when address does not exist in decrypted vault', async () => {
        const { controller, vault } = setupUnlockedController();
        unlockVaultMock.mockResolvedValue({
            vault,
            session: { key: {}, salt: new Uint8Array(16), iterations: 600_000 },
        });

        await expect(controller.exportMnemonic({ address: '5NonExistent', password: 'ValidPass1!' })).rejects.toThrow(
            'Account not found.',
        );
    });

    it('throws when wallet is locked (unlockedState is null)', async () => {
        const { controller } = setupUnlockedController();
        controller.vault.unlockedState = null;

        await expect(controller.exportMnemonic({ address: '5Existing', password: 'ValidPass1!' })).rejects.toThrow(
            /locked/i,
        );
    });

    it('rejects empty address', async () => {
        const { controller } = setupUnlockedController();

        await expect(controller.exportMnemonic({ address: '', password: 'ValidPass1!' })).rejects.toThrow(
            /address is required/i,
        );
    });

    it('rejects empty password', async () => {
        const { controller } = setupUnlockedController();

        await expect(controller.exportMnemonic({ address: '5Existing', password: '' })).rejects.toThrow(
            /password is required/i,
        );
    });
});

describe('WalletController.exportAccountTransfer', () => {
    function setupUnlockedController() {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState([{ id: 'acc_1', label: 'Account', address: '5Existing' }]);
        controller.vault.unlockSession = { key: {}, salt: new Uint8Array(16), iterations: 600_000 } as any;
        controller.vault.signingKeys = new Map();
        unlockVaultMock.mockResolvedValue({
            vault: makePlainVault([makeAccount('acc_1', '5Existing')]),
            session: { key: {}, salt: new Uint8Array(16), iterations: 600_000 },
        });
        return controller;
    }

    it('seals exactly that account with a fresh confirmation code', async () => {
        const controller = setupUnlockedController();
        const { encryptVault } = await import('../../../domain/crypto');
        vi.mocked(encryptVault).mockClear();

        const result = await controller.exportAccountTransfer({ address: '5Existing', password: 'ValidPass1!' });

        expect(result.code).toBe('4821093755126604');
        expect(vi.mocked(encryptVault)).toHaveBeenCalledWith(
            { version: 1, accounts: [makeAccount('acc_1', '5Existing')] },
            '4821093755126604',
        );
        expect(result.envelope).toMatchObject({
            format: 'taoapp-account-transfer',
            version: 1,
            accountCount: 1,
            vault: DUMMY_ENCRYPTED_VAULT,
        });
        expect(result.envelope).not.toHaveProperty('hint');
    });

    it('sends any account as it is stored, for the phone to decide', async () => {
        const controller = setupUnlockedController();
        const { decryptVaultWithSession, encryptVault } = await import('../../../domain/crypto');
        const multisig = {
            ...makeAccount('acc_1', '5Existing'),
            signer: { kind: KIND.multisig, signatories: ['5A', '5B'], threshold: 2 },
        } as VaultAccount;
        vi.mocked(decryptVaultWithSession).mockResolvedValueOnce(makePlainVault([multisig]));
        vi.mocked(encryptVault).mockClear();

        await controller.exportAccountTransfer({ address: '5Existing', password: 'ValidPass1!' });

        expect(vi.mocked(encryptVault)).toHaveBeenCalledWith({ version: 1, accounts: [multisig] }, '4821093755126604');
    });

    it('sends a Pure Proxy with its creation metadata, on every network that keeps it, and nobody else’s', async () => {
        const controller = setupUnlockedController();
        const { decryptVaultWithSession, encryptVault } = await import('../../../domain/crypto');
        const pure = {
            ...makeAccount('acc_1', '5Existing'),
            signer: { kind: KIND.pure_proxy },
        } as VaultAccount;
        const meta = (address: string, creationHeight: number) => ({
            address,
            spawner: '5Spawner',
            proxyType: 'Any',
            spawnerIndex: 0,
            creationHeight,
            creationExtrinsicIndex: 2,
        });
        const vault = makePlainVault([pure]);
        vault.networkData = {
            '0xfinney': { pureProxyMetas: [meta('5Existing', 100), meta('5Other', 101)] },
            '0xtestnet': { pureProxyMetas: [meta('5Existing', 200)] },
            '0xlocal': { pureProxyMetas: [meta('5Other', 300)] },
        } as unknown as VaultPlaintext['networkData'];
        vi.mocked(decryptVaultWithSession).mockResolvedValueOnce(vault);
        vi.mocked(encryptVault).mockClear();

        await controller.exportAccountTransfer({ address: '5Existing', password: 'ValidPass1!' });

        expect(vi.mocked(encryptVault)).toHaveBeenCalledWith(
            {
                version: 1,
                accounts: [pure],
                networkData: {
                    '0xfinney': { pureProxyMetas: [meta('5Existing', 100)] },
                    '0xtestnet': { pureProxyMetas: [meta('5Existing', 200)] },
                },
            },
            '4821093755126604',
        );
    });

    it('sends a Pure Proxy the vault keeps no metadata for as the bare account', async () => {
        const controller = setupUnlockedController();
        const { decryptVaultWithSession, encryptVault } = await import('../../../domain/crypto');
        const pure = {
            ...makeAccount('acc_1', '5Existing'),
            signer: { kind: KIND.pure_proxy },
        } as VaultAccount;
        vi.mocked(decryptVaultWithSession).mockResolvedValueOnce(makePlainVault([pure]));
        vi.mocked(encryptVault).mockClear();

        await controller.exportAccountTransfer({ address: '5Existing', password: 'ValidPass1!' });

        expect(vi.mocked(encryptVault)).toHaveBeenCalledWith({ version: 1, accounts: [pure] }, '4821093755126604');
    });

    it('refuses an address that is not in the wallet', async () => {
        const controller = setupUnlockedController();
        await expect(
            controller.exportAccountTransfer({ address: '5Nowhere', password: 'ValidPass1!' }),
        ).rejects.toThrow('Account not found.');
    });

    it('needs an unlocked wallet and the password, like a seed export', async () => {
        const controller = setupUnlockedController();
        unlockVaultMock.mockRejectedValue(new Error('Invalid password.'));
        await expect(controller.exportAccountTransfer({ address: '5Existing', password: 'Wrong' })).rejects.toThrow(
            /invalid password/i,
        );

        controller.vault.unlockedState = null;
        await expect(
            controller.exportAccountTransfer({ address: '5Existing', password: 'ValidPass1!' }),
        ).rejects.toThrow(/locked/i);
    });
});

describe('WalletController.verifyAuth', () => {
    function setupUnlockedController() {
        const target = makeAccount('acc_1', '5Existing', 'Main');
        const other = makeAccount('acc_2', '5Other', 'Secondary');
        const vault = makePlainVault([target, other]);

        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState([
            { id: 'acc_1', label: 'Main', address: '5Existing' },
            { id: 'acc_2', label: 'Secondary', address: '5Other' },
        ]);
        controller.vault.unlockSession = { key: {}, salt: new Uint8Array(16), iterations: 600_000 } as any;
        controller.vault.signingKeys = new Map();

        return { controller, vault };
    }

    it('resolves when password is correct', async () => {
        const { controller, vault } = setupUnlockedController();
        unlockVaultMock.mockResolvedValue({
            vault,
            session: { key: {}, salt: new Uint8Array(16), iterations: 600_000 },
        });

        await expect(controller.verifyAuth({ password: 'ValidPass1!' })).resolves.toBeUndefined();
    });

    it('rejects when password is wrong', async () => {
        const { controller } = setupUnlockedController();
        unlockVaultMock.mockRejectedValue(new Error('Invalid password.'));

        await expect(controller.verifyAuth({ password: 'WrongPass' })).rejects.toThrow(/invalid password/i);
    });

    it('rejects when wallet is locked', async () => {
        const { controller } = setupUnlockedController();
        controller.vault.unlockedState = null;

        await expect(controller.verifyAuth({ password: 'ValidPass1!' })).rejects.toThrow(/locked/i);
    });
});

describe('WalletController.estimateFee', () => {
    function setupController() {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState([{ id: 'acc_1', label: 'Main', address: ADDRESS_A }]);
        controller.vault.unlockSession = { key: {}, salt: new Uint8Array(16), iterations: 600_000 } as any;
        controller.vault.signingKeys = new Map();
        mockChainHandle.request.mockImplementation(async (method: string) =>
            method === 'chain_getBlockHash'
                ? DEFAULT_NETWORK.genesisHash
                : method === 'chain_getFinalizedHead'
                  ? '0xfinalized'
                  : null,
        );
        mockChainHandle.getStorage.mockResolvedValue({
            data: { free: 100_000_000_000n, reserved: 0n, frozen: 0n },
            providers: 1,
        });
        mockChainHandle.getConstant.mockReturnValue(1n);
        mockChainHandle.getSignerPayload.mockImplementation(async (_call: unknown, address: string) => ({
            payload: { address, nonce: '0', specVersion: '1', transactionVersion: '1', method: '0x0503' },
        }));
        controller.vault.unlockedState.proxyRelationships = [
            {
                kind: KIND.pure_proxy,
                realAddress: '5Pure',
                delegateAddress: ADDRESS_A,
                proxyType: 'Any',
                delay: 0,
            } as ProxyRelationship,
        ];
        return controller;
    }

    it('estimates transfer fee via ChainHandle and returns result', async () => {
        mockChainHandle.getFeeEstimate.mockResolvedValue(125000000n);
        const controller = setupController();

        const result = await controller.estimateFee({
            fromAddress: ADDRESS_A,
            toAddress: ADDRESS_B,
            amountRao: '1000000000',
        });

        expect(result.estimatedFeeRao).toBe('125000000');
        expect(mockChainHandle.buildCall).toHaveBeenCalled();
        expect(mockChainHandle.getSignerPayload).toHaveBeenCalled();
        expect(mockChainHandle.getFeeEstimate).toHaveBeenCalled();
    });

    it('rejects empty sender', async () => {
        const controller = setupController();
        await expect(
            controller.estimateFee({
                fromAddress: '',
                toAddress: ADDRESS_B,
                amountRao: '1000000000',
            }),
        ).rejects.toThrow(/sender address is required/i);
    });

    it('rejects zero amount', async () => {
        const controller = setupController();
        await expect(
            controller.estimateFee({
                fromAddress: ADDRESS_A,
                toAddress: ADDRESS_B,
                amountRao: '0',
            }),
        ).rejects.toThrow(/greater than zero/i);
    });

    it('rejects when wallet is locked', async () => {
        const controller = setupController();
        controller.vault.unlockedState = null;
        await expect(
            controller.estimateFee({
                fromAddress: ADDRESS_A,
                toAddress: ADDRESS_B,
                amountRao: '1000000000',
            }),
        ).rejects.toThrow(/locked/i);
    });

    it('quotes the final proxy call when viaPureProxy is set', async () => {
        mockChainHandle.getFeeEstimate.mockResolvedValue(999000n);
        const controller = setupController();

        const result = await controller.estimateFee({
            fromAddress: ADDRESS_A,
            toAddress: ADDRESS_B,
            amountRao: '1000000000',
            viaPureProxy: { pureAddress: '5Pure', proxyType: 'Any' },
        });

        expect(result.estimatedFeeRao).toBe('999000');
        expect(mockChainHandle.buildCall).toHaveBeenCalledWith(
            'Proxy',
            'proxy',
            expect.objectContaining({ real: { Id: '5Pure' } }),
        );
    });

    it('builds transfer_all call when isMaxSend is true', async () => {
        mockChainHandle.getFeeEstimate.mockResolvedValue(100000n);
        const controller = setupController();

        const result = await controller.estimateFee({
            fromAddress: ADDRESS_A,
            toAddress: ADDRESS_B,
            amountRao: '1000000000',
            isMaxSend: true,
        });

        expect(result.estimatedFeeRao).toBe('100000');
        expect(mockChainHandle.buildCall).toHaveBeenCalledWith('Balances', 'transfer_all', {
            dest: { Id: ADDRESS_B },
            keep_alive: false,
        });
    });

    it('keeps MAX in the final proxy call quote', async () => {
        mockChainHandle.getFeeEstimate.mockResolvedValue(100000n);
        const controller = setupController();

        await controller.estimateFee({
            fromAddress: ADDRESS_A,
            toAddress: ADDRESS_B,
            amountRao: '1000000000',
            isMaxSend: true,
            viaPureProxy: { pureAddress: '5Pure', proxyType: 'Any' },
        });

        expect(mockChainHandle.buildCall).toHaveBeenCalledWith(
            'Proxy',
            'proxy',
            expect.objectContaining({ real: { Id: '5Pure' } }),
        );
    });
});

describe('WalletController.startSendTao', () => {
    function setupController() {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState([{ id: 'acc_1', label: 'Main', address: ADDRESS_A }]);
        controller.vault.unlockSession = { key: {}, salt: new Uint8Array(16), iterations: 600_000 } as any;
        controller.vault.signingKeys = new Map([
            [
                ADDRESS_A,
                {
                    address: ADDRESS_A,
                    publicKey: new Uint8Array(32),
                    secretKey: new Uint8Array(64),
                    cryptoType: 'sr25519' as const,
                },
            ],
        ]);
        mockChainHandle.request.mockImplementation(async (method: string) =>
            method === 'chain_getBlockHash'
                ? DEFAULT_NETWORK.genesisHash
                : method === 'chain_getFinalizedHead'
                  ? '0xfinalized'
                  : null,
        );
        mockChainHandle.getStorage.mockResolvedValue({
            data: { free: 100_000_000_000n, reserved: 0n, frozen: 0n },
            providers: 1,
        });
        mockChainHandle.getConstant.mockReturnValue(1n);
        mockChainHandle.getSignerPayload.mockImplementation(async (_call: unknown, address: string) => ({
            payload: { address, nonce: '0', specVersion: '1', transactionVersion: '1', method: '0x0503' },
        }));
        controller.vault.unlockedState.proxyRelationships = [
            {
                kind: KIND.pure_proxy,
                realAddress: '5Pure',
                delegateAddress: ADDRESS_A,
                proxyType: 'Any',
                delay: 0,
            } as ProxyRelationship,
        ];
        return controller;
    }

    it('verifies password then delegates to signAndSendExtrinsic', async () => {
        unlockVaultMock.mockResolvedValue({ vault: makePlainVault([makeAccount('acc_1', ADDRESS_A)]) });
        signAndSendExtrinsicMock.mockResolvedValue({ txHash: '0xabc123' });
        const controller = setupController();

        const transferQuote = (
            await controller.estimateFee({ fromAddress: ADDRESS_A, toAddress: ADDRESS_B, amountRao: '1000000000' })
        ).transferQuote;
        const result = await controller.startSendTao({
            transferQuote,
            fromAddress: ADDRESS_A,
            toAddress: ADDRESS_B,
            amountRao: '1000000000',
            password: 'CorrectPass1!',
        });

        await vi.waitFor(async () => {
            const status = await controller.getTxOperationStatus({ operationId: result.operationId });
            expect(status?.phase).toBe('done');
            expect(status?.txHash).toBe('0xabc123');
        });

        expect(unlockVaultMock).toHaveBeenCalledWith(DUMMY_ENCRYPTED_VAULT, 'CorrectPass1!');
        expect(signAndSendExtrinsicMock).toHaveBeenCalledWith(
            expect.any(String),
            ADDRESS_A,
            expect.any(Uint8Array),
            expect.any(Object),
            expect.any(Object),
            expect.any(Function),
            expect.objectContaining({ preSignCheck: expect.any(Function) }),
        );
    });

    it('rejects wrong password before attempting transfer', async () => {
        unlockVaultMock.mockRejectedValue(new Error('Invalid password'));
        const controller = setupController();

        await expect(
            controller.startSendTao({
                fromAddress: ADDRESS_A,
                toAddress: ADDRESS_B,
                amountRao: '1000000000',
                password: 'WrongPass',
            }),
        ).rejects.toThrow(/invalid password/i);

        expect(signAndSendExtrinsicMock).not.toHaveBeenCalled();
    });

    it('rejects empty password', async () => {
        const controller = setupController();
        await expect(
            controller.startSendTao({
                fromAddress: ADDRESS_A,
                toAddress: ADDRESS_B,
                amountRao: '1000000000',
                password: '',
            }),
        ).rejects.toThrow(/password is required/i);
    });

    it('falls back to account-derived key when cached signing key is missing', async () => {
        unlockVaultMock.mockResolvedValue({ vault: makePlainVault([makeAccount('acc_1', ADDRESS_A)]) });
        signAndSendExtrinsicMock.mockResolvedValue({ txHash: '0xfallback' });
        const controller = setupController();
        controller.vault.signingKeys = new Map();

        const transferQuote = (
            await controller.estimateFee({ fromAddress: ADDRESS_A, toAddress: ADDRESS_B, amountRao: '1000000000' })
        ).transferQuote;
        const result = await controller.startSendTao({
            transferQuote,
            fromAddress: ADDRESS_A,
            toAddress: ADDRESS_B,
            amountRao: '1000000000',
            password: 'CorrectPass1!',
        });
        await vi.waitFor(async () => {
            const status = await controller.getTxOperationStatus({ operationId: result.operationId });
            expect(status?.phase).toBe('done');
            expect(status?.txHash).toBe('0xfallback');
        });
        expect(signAndSendExtrinsicMock).toHaveBeenCalled();
    });

    it('rejects empty recipient', async () => {
        const controller = setupController();
        await expect(
            controller.startSendTao({
                fromAddress: ADDRESS_A,
                toAddress: '',
                amountRao: '1000000000',
                password: 'Pass1!',
            }),
        ).rejects.toThrow(/recipient address is required/i);
    });

    it('rejects zero amount', async () => {
        const controller = setupController();
        await expect(
            controller.startSendTao({
                fromAddress: ADDRESS_A,
                toAddress: ADDRESS_B,
                amountRao: '0',
                password: 'Pass1!',
            }),
        ).rejects.toThrow(/greater than zero/i);
    });

    it('rejects when wallet is locked', async () => {
        const controller = setupController();
        controller.vault.unlockedState = null;
        await expect(
            controller.startSendTao({
                fromAddress: ADDRESS_A,
                toAddress: ADDRESS_B,
                amountRao: '1000000000',
                password: 'Pass1!',
            }),
        ).rejects.toThrow(/locked/i);
    });

    it('wraps inner transfer in proxy.proxy when viaPureProxy is set', async () => {
        unlockVaultMock.mockResolvedValue({ vault: makePlainVault([makeAccount('acc_1', ADDRESS_A)]) });
        signAndSendExtrinsicMock.mockResolvedValue({ txHash: '0xproxy123' });
        const controller = setupController();

        const transferQuote = (
            await controller.estimateFee({
                fromAddress: ADDRESS_A,
                toAddress: ADDRESS_B,
                amountRao: '1000000000',
                viaPureProxy: { pureAddress: '5Pure', proxyType: 'Any' },
            })
        ).transferQuote;
        const result = await controller.startSendTao({
            transferQuote,
            fromAddress: ADDRESS_A,
            toAddress: ADDRESS_B,
            amountRao: '1000000000',
            password: 'CorrectPass1!',
            viaPureProxy: { pureAddress: '5Pure', proxyType: 'Any' },
        });

        await vi.waitFor(async () => {
            const status = await controller.getTxOperationStatus({ operationId: result.operationId });
            expect(status?.phase).toBe('done');
        });

        expect(signAndSendExtrinsicMock).toHaveBeenCalled();
        const callDataArg = signAndSendExtrinsicMock.mock.calls[0][2];
        expect(callDataArg).toBeInstanceOf(Uint8Array);
    });
});

describe('WalletController.lock', () => {
    it('zeroes signing keys and returns locked state', async () => {
        const secretKey = new Uint8Array(64).fill(0xff);
        const publicKey = new Uint8Array(32).fill(0xee);

        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState([{ id: 'acc_1', label: 'Test', address: '5Addr1' }]);
        controller.vault.unlockSession = { key: {}, salt: new Uint8Array(16), iterations: 600_000 } as any;
        controller.vault.signingKeys = new Map([
            ['5Addr1', { address: '5Addr1', publicKey, secretKey, cryptoType: 'sr25519' as const }],
        ]);

        const state = await controller.lock();

        expect(state.isLocked).toBe(true);
        expect(state.accounts).toHaveLength(1);
        expect(state.accounts[0].address).toBe('5Addr1');
        expect(secretKey.every((b) => b === 0)).toBe(true);
        expect(publicKey.every((b) => b === 0)).toBe(true);
    });
});

describe('WalletController.flushDeferredAnnouncements', () => {
    const meta = {
        realAddress: '5Real',
        callHash: '0xhash',
        callDataHex: '0x0400',
        delegateAddress: '5Delegate',
        proxyType: 'Any',
        delay: 0,
    } as never;

    function makeFlushController(): WalletController {
        const controller = new WalletController();
        (controller as any).vault = {
            requireUnlockedState: () => ({ pendingAnnouncements: [] }),
            patchAndPersistVault: vi.fn(async (fn: any) => fn({ pendingAnnouncements: [], networkData: {} })),
            buildUnlockedMemory: vi.fn(),
        };
        return controller;
    }

    it('drains the queue when persistence succeeds', async () => {
        persistAnnouncementFromApprovalMock.mockReset();
        persistAnnouncementFromApprovalMock.mockResolvedValue(undefined);

        const controller = makeFlushController();
        controller.deferredAnnouncements = [{ meta, rpcEndpoint: 'wss://test' }];

        await (controller as any).flushDeferredAnnouncements();

        expect(persistAnnouncementFromApprovalMock).toHaveBeenCalledTimes(1);
        expect(controller.deferredAnnouncements).toHaveLength(0);
    });

    it('re-queues the announcement when persistence fails, preventing loss', async () => {
        persistAnnouncementFromApprovalMock.mockReset();
        persistAnnouncementFromApprovalMock.mockRejectedValue(new Error('persist failed'));

        const controller = makeFlushController();
        controller.deferredAnnouncements = [{ meta, rpcEndpoint: 'wss://test' }];

        await (controller as any).flushDeferredAnnouncements();

        expect(persistAnnouncementFromApprovalMock).toHaveBeenCalledTimes(1);
        expect(controller.deferredAnnouncements).toHaveLength(1);
        expect(controller.deferredAnnouncements[0].rpcEndpoint).toBe('wss://test');
    });
});

describe('account-scoped dApp authorization', () => {
    it('wallet_signRaw rejects when origin is authorized for A but signing address is B (unlocked)', async () => {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState();
        (controller as any).approvalRequests = {};
        authorizeOrigin(controller, ADDRESS_A);
        canOriginAccessAddressMock.mockReturnValue(false);

        const result = await controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_signRaw',
            params: { address: ADDRESS_B, data: '0xdeadbeef', type: 'bytes' },
        });

        expect(result.status).toBe('rejected');
        expect((result as any).error).toBe(APPROVAL_ERROR_MESSAGES.accountNotAuthorized);
        expect(Object.keys((controller as any).approvalRequests).length).toBe(0);
    });

    it('wallet_signPayload rejects when origin is authorized for A but signing address is B (unlocked)', async () => {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState();
        (controller as any).approvalRequests = {};
        authorizeOrigin(controller, ADDRESS_A);
        canOriginAccessAddressMock.mockReturnValue(false);

        const result = await controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_signPayload',
            params: {
                address: ADDRESS_B,
                blockHash: '0x' + 'ab'.repeat(32),
                era: '0x00',
                genesisHash: '0x' + 'cd'.repeat(32),
                method: '0x0501',
            },
        });

        expect(result.status).toBe('rejected');
        expect((result as any).error).toBe(APPROVAL_ERROR_MESSAGES.accountNotAuthorized);
        expect(Object.keys((controller as any).approvalRequests).length).toBe(0);
    });

    it('wallet_signRaw rejects when origin is authorized for A but signing address is B (locked wallet)', async () => {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = null;
        (controller as any).approvalRequests = {};
        authorizeOrigin(controller, ADDRESS_A);

        const result = await controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_signRaw',
            params: { address: ADDRESS_B, data: '0xdeadbeef', type: 'bytes' },
        });

        expect(result.status).toBe('rejected');
        expect((result as any).error).toBe(APPROVAL_ERROR_MESSAGES.accountNotAuthorized);
        expect(Object.keys((controller as any).approvalRequests).length).toBe(0);
    });

    it('wallet_signPayload rejects when origin is authorized for A but signing address is B (locked wallet)', async () => {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = null;
        (controller as any).approvalRequests = {};
        authorizeOrigin(controller, ADDRESS_A);

        const result = await controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_signPayload',
            params: {
                address: ADDRESS_B,
                blockHash: '0x' + 'ab'.repeat(32),
                era: '0x00',
                genesisHash: '0x' + 'cd'.repeat(32),
                method: '0x0501',
            },
        });

        expect(result.status).toBe('rejected');
        expect((result as any).error).toBe(APPROVAL_ERROR_MESSAGES.accountNotAuthorized);
        expect(Object.keys((controller as any).approvalRequests).length).toBe(0);
    });

    it('wallet_signRaw passes when authorized address is sent with an alternate SS58 prefix (locked wallet)', async () => {
        const addressAltPrefix = encodeAddress(decodeAddress(ADDRESS_A), 0);

        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = null;
        (controller as any).approvalRequests = {};
        authorizeOrigin(controller, ADDRESS_A);

        const result = await controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_signRaw',
            params: { address: addressAltPrefix, data: '0xdeadbeef', type: 'bytes' },
        });

        expect(result.status).toBe('pending');
    });

    it('wallet_signPayload rejects a watch-only account sent with an alternate SS58 prefix', async () => {
        const addressAltPrefix = encodeAddress(decodeAddress(ADDRESS_A), 0);

        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        const unlockedState = makeUnlockedState([{ id: 'acc_wo', label: 'Watched', address: ADDRESS_A }]);
        unlockedState.accounts[0].signer = { kind: KIND.watch_only };
        controller.vault.unlockedState = unlockedState;
        (controller as any).approvalRequests = {};
        authorizeOrigin(controller, ADDRESS_A);

        // Own origin: the sign rate limiter keeps per-origin state across tests in this file.
        const result = await controller.pageRpc({
            origin: 'https://prefix-watch-only.example',
            method: 'wallet_signPayload',
            params: {
                address: addressAltPrefix,
                blockHash: '0x' + 'ab'.repeat(32),
                era: '0x00',
                genesisHash: '0x' + 'cd'.repeat(32),
                method: '0x0501',
            },
        });

        expect(result.status).toBe('error');
        expect((result as any).error).toBe(APPROVAL_ERROR_MESSAGES.watchOnlyCannotSign);
        expect(Object.keys((controller as any).approvalRequests).length).toBe(0);
    });

    it('approveRequest throws when account is deauthorized between request creation and approval (defense-in-depth)', async () => {
        const now = Date.now();
        isOriginAllowedMock.mockReturnValue(true);
        canOriginAccessAddressMock.mockReturnValue(false);

        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState([{ id: 'acc_1', label: 'Main', address: ADDRESS_A }]);
        controller.vault.signingKeys = new Map();
        (controller as any).approvalRequests = {
            req_revoked: {
                id: 'req_revoked',
                kind: 'sign_raw',
                origin: 'https://dapp.example',
                status: 'pending',
                approvalWindowId: null,
                createdAt: now,
                updatedAt: now,
                expiresAt: now + 60_000,
                logicalAccountId: ADDRESS_A,
                data: {
                    request: { address: ADDRESS_A, data: '0xdeadbeef', type: 'bytes' },
                },
            },
        };

        const result = await controller.approveRequest({ requestId: 'req_revoked' });
        expect(result.status).toBe('error');
        expect((result as any).error).toBe(APPROVAL_ERROR_MESSAGES.accountNotAuthorized);
    });

    it('makes a raw signing request terminal when the account holds no key', async () => {
        const now = Date.now();
        isOriginAllowedMock.mockReturnValue(true);
        canOriginAccessAddressMock.mockReturnValue(true);

        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        const unlockedState = makeUnlockedState([{ id: 'acc_ms', label: 'Multisig', address: ADDRESS_A }]);
        unlockedState.accounts[0].signer = {
            kind: KIND.multisig,
            signatories: ['5NotInWallet'],
            threshold: 2,
        } as never;
        controller.vault.unlockedState = unlockedState;
        controller.vault.signingKeys = new Map();
        (controller as any).approvalRequests = {
            req_raw_keyless: {
                id: 'req_raw_keyless',
                kind: 'sign_raw',
                origin: 'https://dapp.example',
                status: 'pending',
                approvalWindowId: null,
                createdAt: now,
                updatedAt: now,
                expiresAt: now + 60_000,
                logicalAccountId: ADDRESS_A,
                data: {
                    verificationContext: DEFAULT_NETWORK,
                    request: { address: ADDRESS_A, data: '0xdeadbeef', type: 'bytes' },
                },
            },
        };

        const result = await controller.approveRequest({ requestId: 'req_raw_keyless' });

        expect(result.status).toBe('error');
        expect((result as any).error).toBe(APPROVAL_ERROR_MESSAGES.accountCannotSign);
    });

    it('Ledger locked bypass throws when account is not authorized for origin (defense-in-depth)', async () => {
        const ledgerAddress = ADDRESS_B;
        const now = Date.now();

        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = null;
        controller.vault.ledgerMetadataCache.set(ledgerAddress, {
            kind: KIND.ledger,
            publicKeyHex: '0x' + 'ab'.repeat(32),
            derivationPath: "m/44'/354'/0'/0'/0'",
            ledgerAccountIndex: 0,
            ledgerAddressOffset: 0,
        });
        (controller as any).approvalRequests = {
            req_ledger_deauth: {
                id: 'req_ledger_deauth',
                kind: 'sign_raw',
                origin: 'https://dapp.example',
                status: 'pending',
                approvalWindowId: null,
                createdAt: now,
                updatedAt: now,
                expiresAt: now + 60_000,
                data: {
                    request: { address: ledgerAddress, data: '0xdeadbeef', type: 'bytes' },
                    signerKind: KIND.ledger,
                },
            },
        };
        authorizeOrigin(controller, ADDRESS_A, KIND.ledger);

        const result = await controller.approveRequest({ requestId: 'req_ledger_deauth' });
        expect(result.status).toBe('error');
        expect((result as any).error).toBe(APPROVAL_ERROR_MESSAGES.accountNotAuthorized);
    });

    it('approveRequest returns error when callDecodeStatus is pallet_unknown (call not verifiable)', async () => {
        const now = Date.now();

        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState([{ id: 'acc_1', label: 'Main', address: ADDRESS_A }]);
        controller.vault.signingKeys = new Map();
        authorizeOrigin(controller, ADDRESS_A);

        (controller as any).approvalRequests = {
            req_bad_call: {
                id: 'req_bad_call',
                kind: 'sign_payload',
                origin: 'https://dapp.example',
                status: 'pending',
                approvalWindowId: null,
                createdAt: now,
                updatedAt: now,
                expiresAt: now + 60_000,
                logicalAccountId: ADDRESS_A,
                callDecodeStatus: 'pallet_unknown',
                data: {
                    request: {
                        address: ADDRESS_A,
                        blockHash: '0x' + 'ab'.repeat(32),
                        blockNumber: '0x00',
                        era: '0x00',
                        genesisHash: '0x' + 'cd'.repeat(32),
                        method: '0xff99',
                        nonce: '0x00',
                        specVersion: '0x00000001',
                        tip: '0x00',
                        transactionVersion: '0x00000001',
                        version: 4,
                        signedExtensions: [],
                    },
                    signerKind: KIND.software,
                },
            },
        };

        const result = await controller.approveRequest({ requestId: 'req_bad_call' });
        expect(result.status).toBe('error');
        expect((result as any).error).toBe(APPROVAL_ERROR_MESSAGES.callNotVerifiable);
    });

    it('approveRequest returns error when callDecodeStatus is undefined (enrichment never verified the call)', async () => {
        const now = Date.now();

        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState([{ id: 'acc_1', label: 'Main', address: ADDRESS_A }]);
        controller.vault.signingKeys = new Map();
        authorizeOrigin(controller, ADDRESS_A);

        (controller as any).approvalRequests = {
            req_unverified_call: {
                id: 'req_unverified_call',
                kind: 'sign_payload',
                origin: 'https://dapp.example',
                status: 'pending',
                approvalWindowId: null,
                createdAt: now,
                updatedAt: now,
                expiresAt: now + 60_000,
                logicalAccountId: ADDRESS_A,
                // callDecodeStatus intentionally omitted: enrichment failed to set a status
                data: {
                    request: {
                        address: ADDRESS_A,
                        blockHash: '0x' + 'ab'.repeat(32),
                        blockNumber: '0x00',
                        era: '0x00',
                        genesisHash: '0x' + 'cd'.repeat(32),
                        method: '0xff99',
                        nonce: '0x00',
                        specVersion: '0x00000001',
                        tip: '0x00',
                        transactionVersion: '0x00000001',
                        version: 4,
                        signedExtensions: [],
                    },
                    signerKind: KIND.software,
                },
            },
        };

        const result = await controller.approveRequest({ requestId: 'req_unverified_call' });
        expect(result.status).toBe('error');
        expect((result as any).error).toBe(APPROVAL_ERROR_MESSAGES.callNotVerifiable);
    });

    it('approveRequest refuses a call read with another runtime than the one it signs for', async () => {
        const now = Date.now();
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState([{ id: 'acc_1', label: 'Main', address: ADDRESS_A }]);
        controller.vault.signingKeys = new Map();
        authorizeOrigin(controller, ADDRESS_A);
        (controller as any).approvalRequests = {
            req_upgraded: {
                id: 'req_upgraded',
                kind: 'sign_payload',
                origin: 'https://dapp.example',
                status: 'pending',
                approvalWindowId: null,
                createdAt: now,
                updatedAt: now,
                expiresAt: now + 60_000,
                logicalAccountId: ADDRESS_A,
                callDecodeStatus: 'ok',
                describedSpecVersion: 0,
                data: {
                    request: {
                        address: ADDRESS_A,
                        blockHash: '0x' + 'ab'.repeat(32),
                        blockNumber: '0x00',
                        era: '0x00',
                        genesisHash: DEFAULT_NETWORK.genesisHash,
                        method: '0x050300',
                        nonce: '0x00',
                        specVersion: '0x00000001',
                        tip: '0x00',
                        transactionVersion: '0x00000001',
                        version: 4,
                        signedExtensions: [],
                    },
                    signerKind: KIND.software,
                },
            },
        };

        const result = await controller.approveRequest({ requestId: 'req_upgraded' });
        expect(result.status).toBe('error');
        expect((result as any).error).toBe(APPROVAL_ERROR_MESSAGES.runtimeContextChanged);
    });

    it.each([
        ['signs a call that the node still reads as it was shown', undefined],
        ['signs nothing once the node reads something else in the call', APPROVAL_ERROR_MESSAGES.runtimeContextChanged],
        ['signs nothing for the network that the wallet has left', APPROVAL_ERROR_MESSAGES.networkMismatch],
    ])('approveRequest %s', async (_, error) => {
        const now = Date.now();
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState([{ id: 'acc_1', label: 'Main', address: ADDRESS_A }]);
        controller.vault.signingKeys = new Map();
        authorizeOrigin(controller, ADDRESS_A);
        (controller as any).approvalRequests = {
            req_read: {
                id: 'req_read',
                kind: 'sign_payload',
                origin: 'https://dapp.example',
                status: 'pending',
                approvalWindowId: null,
                createdAt: now,
                updatedAt: now,
                expiresAt: now + 60_000,
                logicalAccountId: ADDRESS_A,
                decodedCall: { palletName: 'Balances', callName: 'transfer_keep_alive' },
                callDecodeStatus: 'ok',
                describedSpecVersion: 1,
                data: {
                    request: {
                        address: ADDRESS_A,
                        blockHash: '0x' + 'ab'.repeat(32),
                        blockNumber: '0x00',
                        era: '0x00',
                        genesisHash: DEFAULT_NETWORK.genesisHash,
                        method: '0x050300',
                        nonce: '0x00',
                        specVersion: '0x00000001',
                        tip: '0x00',
                        transactionVersion: '0x00000001',
                        version: 4,
                        signedExtensions: [],
                    },
                    signerKind: KIND.software,
                },
            },
        };
        signPayloadUnifiedMock.mockReset().mockResolvedValue({ signature: '0x01' });
        const decode = vi.spyOn(mockChainHandle, 'decodeCallRecursive');
        if (error === APPROVAL_ERROR_MESSAGES.runtimeContextChanged) {
            decode.mockImplementation(() => {
                throw new Error('accounts:messageAuthority.changed');
            });
        }
        if (error === APPROVAL_ERROR_MESSAGES.networkMismatch) {
            controller.vault.unlockedState.settings.network = {
                ...DEFAULT_NETWORK,
                genesisHash: TESTNET_GENESIS_HASH,
            };
        }

        const result = await controller.approveRequest({ requestId: 'req_read' });
        decode.mockRestore();
        expect(result).toMatchObject(error ? { status: 'error', error } : { status: 'approved' });
        expect(signPayloadUnifiedMock).toHaveBeenCalledTimes(error ? 0 : 1);
    });

    it('approveRequest returns error when the chain is unreachable for runtime-context revalidation', async () => {
        const now = Date.now();

        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = makeUnlockedState([{ id: 'acc_1', label: 'Main', address: ADDRESS_A }]);
        controller.vault.signingKeys = new Map();
        authorizeOrigin(controller, ADDRESS_A);

        (controller as any).approvalRequests = {
            req_offline_runtime: {
                id: 'req_offline_runtime',
                kind: 'sign_payload',
                origin: 'https://dapp.example',
                status: 'pending',
                approvalWindowId: null,
                createdAt: now,
                updatedAt: now,
                expiresAt: now + 60_000,
                logicalAccountId: ADDRESS_A,
                callDecodeStatus: 'ok',
                describedSpecVersion: 1,
                data: {
                    request: {
                        address: ADDRESS_A,
                        blockHash: '0x' + 'ab'.repeat(32),
                        blockNumber: '0x00',
                        era: '0x00',
                        genesisHash: DEFAULT_NETWORK.genesisHash,
                        method: '0x050300',
                        nonce: '0x00',
                        specVersion: '0x00000001',
                        tip: '0x00',
                        transactionVersion: '0x00000001',
                        version: 4,
                        signedExtensions: [],
                    },
                    signerKind: KIND.software,
                },
            },
        };

        vi.mocked(getChainHandle).mockRejectedValue(new Error('RPC unreachable'));

        const result = await controller.approveRequest({ requestId: 'req_offline_runtime' });
        expect(result.status).toBe('error');
        expect((result as any).error).toBe(APPROVAL_ERROR_MESSAGES.callNotVerifiable);
    });
});

describe('approveRequest — delayed proxy announcement wrapped in a multisig', () => {
    const MULTISIG_ADDRESS = '5MultisigDelegateAddr';
    const PURE_REAL_ADDRESS = '5RealPureProxy';
    const INNER_TRANSFER_HEX = '0x0400deadbeef';
    const OUTER_ANNOUNCE_HEX = '0x1e03cafe';
    const MULTISIG_WRAPPED_HEX = '0x1f01beef';
    const PURE_RELATIONSHIP: ProxyRelationship = {
        id: 'pure-multisig-route',
        kind: KIND.pure_proxy,
        realAddress: PURE_REAL_ADDRESS,
        delegateAddress: MULTISIG_ADDRESS,
        proxyType: 'Any',
        delay: 5,
        createdAt: '2026-01-01T00:00:00.000Z',
        realPaysFee: false,
    };

    function seedLockedRelationships(controller: WalletController, relationships: ProxyRelationship[]): void {
        (controller.vault as any).proxyRelationshipsCacheByGenesis = {
            [DEFAULT_NETWORK.genesisHash]: relationships,
        };
    }

    function makeController(): WalletController {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockedState = {
            ...makeUnlockedState([{ id: 'acc_1', label: 'Main', address: ADDRESS_A }]),
            proxyRelationships: [PURE_RELATIONSHIP],
        };
        controller.vault.signingKeys = new Map();
        authorizeOrigin(controller, ADDRESS_A);
        return controller;
    }

    function seedRequest(controller: WalletController): void {
        const now = Date.now();
        (controller as any).approvalRequests = {
            req_ann: {
                id: 'req_ann',
                kind: 'sign_payload',
                origin: 'https://dapp.example',
                status: 'pending',
                approvalWindowId: null,
                createdAt: now,
                updatedAt: now,
                expiresAt: now + 60_000,
                logicalAccountId: ADDRESS_A,
                callDecodeStatus: 'ok',
                describedSpecVersion: 1,
                data: {
                    request: {
                        address: ADDRESS_A,
                        blockHash: '0x' + 'ab'.repeat(32),
                        blockNumber: '0x00',
                        era: '0x00',
                        genesisHash: DEFAULT_NETWORK.genesisHash,
                        method: INNER_TRANSFER_HEX,
                        nonce: '0x00',
                        specVersion: '0x00000001',
                        tip: '0x00',
                        transactionVersion: '0x00000001',
                        version: 4,
                        signedExtensions: [],
                    },
                    signerKind: KIND.multisig,
                },
            },
        };
    }

    /** Arms the proxy/multisig wrappers so the approval produces an announce inside `as_multi`. */
    function armWrappers(threshold: number): void {
        signPlanOverride = {
            effectiveSignerAddress: ADDRESS_A,
            effectiveProxyFor: { realAddress: PURE_REAL_ADDRESS, proxyType: 'Any', delay: 5 },
            effectiveMultisigFor: {
                multisigAddress: MULTISIG_ADDRESS,
                threshold,
                allSignatories: [ADDRESS_A, ADDRESS_B, '5ThirdSignatory'],
                signatoryAddress: ADDRESS_A,
            },
        };
        wrapForProxyOverride = {
            request: {
                address: MULTISIG_ADDRESS,
                blockHash: '0x' + 'ab'.repeat(32),
                blockNumber: '0x00',
                era: '0x00',
                genesisHash: DEFAULT_NETWORK.genesisHash,
                method: OUTER_ANNOUNCE_HEX,
                nonce: '0x01',
                specVersion: '0x00000001',
                tip: '0x00',
                transactionVersion: '0x00000001',
                version: 4,
                signedExtensions: [],
            },
            announceMetadata: {
                callHash: '0x' + '11'.repeat(32),
                callDataHex: INNER_TRANSFER_HEX,
                delay: 5,
                realAddress: PURE_REAL_ADDRESS,
                delegateAddress: MULTISIG_ADDRESS,
                proxyType: 'Any',
                multisigAddress: MULTISIG_ADDRESS,
            },
        };
        wrapForMultisigOverride = {
            request: {
                address: ADDRESS_A,
                blockHash: '0x' + 'ab'.repeat(32),
                blockNumber: '0x00',
                era: '0x00',
                genesisHash: DEFAULT_NETWORK.genesisHash,
                method: MULTISIG_WRAPPED_HEX,
                nonce: '0x01',
                specVersion: '0x00000001',
                tip: '0x00',
                transactionVersion: '0x00000001',
                version: 4,
                signedExtensions: [],
            },
            callDataHex: OUTER_ANNOUNCE_HEX,
        };
    }

    beforeEach(() => {
        signPayloadUnifiedMock.mockResolvedValue({ signature: '0xsig', signedTransaction: '0xtx' });
    });

    it('does not persist the announcement while the multisig still needs more approvals', async () => {
        armWrappers(2);
        const controller = makeController();
        seedRequest(controller);

        const result = await controller.approveRequest({ requestId: 'req_ann' });

        expect(result.status).toBe('approved');
        expect(queryChainProxiesMock).not.toHaveBeenCalled();
        expect(persistAnnouncementFromApprovalMock).not.toHaveBeenCalled();
    });

    it('persists the announcement immediately when the multisig threshold is 1', async () => {
        armWrappers(1);
        const controller = makeController();
        seedRequest(controller);

        const result = await controller.approveRequest({ requestId: 'req_ann' });

        expect(result.status).toBe('approved');
        expect(persistAnnouncementFromApprovalMock).toHaveBeenCalledTimes(1);
        expect(persistAnnouncementFromApprovalMock).toHaveBeenCalledWith(
            expect.anything(),
            expect.any(String),
            expect.objectContaining({ multisigAddress: MULTISIG_ADDRESS, callDataHex: INNER_TRANSFER_HEX }),
        );
    });

    it('caches the announced inner call so the multisig can recover it after dispatch', async () => {
        armWrappers(2);
        const controller = makeController();
        seedRequest(controller);

        await controller.approveRequest({ requestId: 'req_ann' });

        expect(cacheMultisigCallDataMock).toHaveBeenCalledWith(
            expect.anything(),
            MULTISIG_ADDRESS,
            INNER_TRANSFER_HEX,
            undefined,
        );
        expect(queryChainProxiesMock).not.toHaveBeenCalled();
        expect(cacheMultisigCallDataMock.mock.invocationCallOrder[0]).toBeLessThan(
            signPayloadUnifiedMock.mock.invocationCallOrder[0],
        );
    });

    it('also caches the outer announce call used as the multisig inner call', async () => {
        armWrappers(2);
        const controller = makeController();
        seedRequest(controller);

        await controller.approveRequest({ requestId: 'req_ann' });

        expect(cacheMultisigCallDataMock).toHaveBeenCalledWith(expect.anything(), MULTISIG_ADDRESS, OUTER_ANNOUNCE_HEX);
    });

    describe('temporary vault unlock (password without remember)', () => {
        function makeLockedController(): WalletController {
            const controller = new WalletController();
            (controller as any).initialized = true;
            controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
            controller.vault.unlockedState = null;
            controller.vault.signingKeys = new Map();
            seedLockedRelationships(controller, [PURE_RELATIONSHIP]);
            authorizeOrigin(controller, ADDRESS_A);
            return controller;
        }

        function armPasswordUnlock() {
            const session = { key: {} as CryptoKey, salt: new Uint8Array(16), iterations: 600_000 };
            unlockVaultMock.mockResolvedValue({
                vault: makePlainVault([makeAccount('acc_1', ADDRESS_A)]),
                session,
            });
            return session;
        }

        it('caches multisig call data with an explicit write context and keeps the wallet locked', async () => {
            armWrappers(2);
            const controller = makeLockedController();
            seedRequest(controller);
            const session = armPasswordUnlock();

            const result = await controller.approveRequest({ requestId: 'req_ann', password: 'pw' });

            expect(result.status).toBe('approved');
            expect(controller.vault.unlockedState).toBeNull();
            expect(controller.vault.signingKeys.size).toBe(0);
            expect(cacheMultisigCallDataMock).toHaveBeenCalledWith(
                expect.anything(),
                MULTISIG_ADDRESS,
                OUTER_ANNOUNCE_HEX,
                expect.objectContaining({ genesisHash: DEFAULT_NETWORK.genesisHash, session }),
            );
            expect(cacheMultisigCallDataMock).toHaveBeenCalledWith(
                expect.anything(),
                MULTISIG_ADDRESS,
                INNER_TRANSFER_HEX,
                expect.objectContaining({ genesisHash: DEFAULT_NETWORK.genesisHash, session }),
            );
        });

        it('passes the write context to announcement persistence when the multisig dispatches immediately', async () => {
            armWrappers(1);
            const controller = makeLockedController();
            seedRequest(controller);
            const session = armPasswordUnlock();

            const result = await controller.approveRequest({ requestId: 'req_ann', password: 'pw' });

            expect(result.status).toBe('approved');
            expect(controller.vault.unlockedState).toBeNull();
            expect(persistAnnouncementFromApprovalMock).toHaveBeenCalledWith(
                expect.anything(),
                expect.any(String),
                expect.objectContaining({ multisigAddress: MULTISIG_ADDRESS, callDataHex: INNER_TRANSFER_HEX }),
                expect.objectContaining({ genesisHash: DEFAULT_NETWORK.genesisHash, session }),
            );
        });
    });

    describe('locked device bypass routes by the resolved signatory', () => {
        const LEDGER_PUBLIC_ACCOUNT = {
            id: 'acc_ledger',
            label: 'Ledger',
            address: ADDRESS_A,
            createdAt: '2026-01-01T00:00:00.000Z',
            signer: {
                kind: KIND.ledger,
                derivationPath: "m/44'/354'/0'/0'/0'",
                publicKeyHex: '0x' + '11'.repeat(32),
                ledgerAccountIndex: 0,
                ledgerAddressOffset: 0,
            },
        };
        const SOFTWARE_PUBLIC_ACCOUNT = {
            id: 'acc_soft',
            label: 'Software',
            address: ADDRESS_A,
            createdAt: '2026-01-01T00:00:00.000Z',
            signer: { kind: KIND.software },
        };

        function makeLockedDeviceController(accountsSnapshot: unknown[]): WalletController {
            const controller = new WalletController();
            (controller as any).initialized = true;
            controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
            controller.vault.unlockedState = null;
            controller.vault.signingKeys = new Map();
            controller.vault.accountsPublicCache = accountsSnapshot as never;
            seedLockedRelationships(controller, [PURE_RELATIONSHIP]);
            authorizeOrigin(controller, ADDRESS_A);
            return controller;
        }

        it('signs a multisig request through the Ledger bypass when the resolved signatory is a Ledger account', async () => {
            armWrappers(2);
            const controller = makeLockedDeviceController([LEDGER_PUBLIC_ACCOUNT]);
            seedRequest(controller);

            const result = await controller.approveRequest({ requestId: 'req_ann' });

            expect(result.status).toBe('approved');
            expect(controller.vault.unlockedState).toBeNull();
            expect(signPayloadUnifiedMock).toHaveBeenCalledTimes(1);
            expect(cacheMultisigCallDataMock).not.toHaveBeenCalled();
            expect(controller.deferredMultisigCallData).toEqual([
                {
                    multisigAddress: MULTISIG_ADDRESS,
                    innerCallHex: OUTER_ANNOUNCE_HEX,
                    genesisHash: DEFAULT_NETWORK.genesisHash,
                },
                {
                    multisigAddress: MULTISIG_ADDRESS,
                    innerCallHex: INNER_TRANSFER_HEX,
                    genesisHash: DEFAULT_NETWORK.genesisHash,
                },
            ]);
            expect(sessionStore[SESSION_KEYS.deferredMultisigCallData]).toEqual(controller.deferredMultisigCallData);
            expect(controller.deferredAnnouncements).toEqual([]);
        });

        it('defers the announcement when a threshold-1 multisig dispatches through the Ledger bypass', async () => {
            armWrappers(1);
            const controller = makeLockedDeviceController([LEDGER_PUBLIC_ACCOUNT]);
            seedRequest(controller);

            const result = await controller.approveRequest({ requestId: 'req_ann' });

            expect(result.status).toBe('approved');
            expect(persistAnnouncementFromApprovalMock).not.toHaveBeenCalled();
            expect(controller.deferredAnnouncements).toEqual([
                {
                    meta: expect.objectContaining({ callDataHex: INNER_TRANSFER_HEX }),
                    rpcEndpoint: expect.any(String),
                },
            ]);
            expect(sessionStore[SESSION_KEYS.deferredAnnouncements]).toEqual(controller.deferredAnnouncements);
        });

        it('falls back to the password path when the resolved signatory is a software account', async () => {
            armWrappers(2);
            const controller = makeLockedDeviceController([SOFTWARE_PUBLIC_ACCOUNT]);
            seedRequest(controller);

            const result = await controller.approveRequest({ requestId: 'req_ann' });

            expect(result.status).toBe('error');
            expect(result.error).toMatch(/password is required/i);
        });

        it('falls back to the password path when signer resolution fails', async () => {
            const multisigAccount = {
                id: 'acc_multi',
                label: 'Multisig',
                address: ADDRESS_A,
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: KIND.multisig, signatories: ['5NotInWallet'], threshold: 2 },
            };
            const controller = makeLockedDeviceController([multisigAccount]);
            seedRequest(controller);

            const result = await controller.approveRequest({ requestId: 'req_ann' });

            expect(result.status).toBe('error');
            expect(result.error).toMatch(/password is required/i);
        });

        it('signs a message of a locked Ledger account with no node to ask', async () => {
            const controller = makeLockedDeviceController([LEDGER_PUBLIC_ACCOUNT]);
            const now = Date.now();
            (controller as any).approvalRequests = {
                req_raw: {
                    id: 'req_raw',
                    kind: 'sign_raw',
                    origin: 'https://dapp.example',
                    status: 'pending',
                    approvalWindowId: null,
                    createdAt: now,
                    updatedAt: now,
                    expiresAt: now + 60_000,
                    logicalAccountId: ADDRESS_A,
                    data: {
                        verificationContext: DEFAULT_NETWORK,
                        request: { address: ADDRESS_A, data: '0x1234', type: 'bytes' },
                        signerKind: KIND.ledger,
                    },
                },
            };
            vi.mocked(getChainHandle).mockRejectedValue(new Error('RPC unreachable'));

            const result = await controller.approveRequest({ requestId: 'req_raw' });

            expect(result).toMatchObject({ status: 'approved' });
        });

        it.each<[string, (controller: WalletController) => Promise<unknown>]>([
            ['its window is closed', (controller) => controller.handleApprovalWindowClosed(777)],
            ['its request is rejected', (controller) => controller.rejectRequest({ requestId: 'req_scan' })],
        ])('stops waiting for a scan once %s', async (_, close) => {
            const signer = { kind: KIND.qr_signer, publicKeyHex: '0x' + '22'.repeat(32), cryptoType: 'sr25519' };
            const controller = makeLockedDeviceController([{ ...LEDGER_PUBLIC_ACCOUNT, signer }]);
            const now = Date.now();
            (controller as any).approvalRequests = {
                req_scan: {
                    id: 'req_scan',
                    kind: 'sign_raw',
                    origin: 'https://dapp.example',
                    status: 'pending',
                    approvalWindowId: 777,
                    createdAt: now,
                    updatedAt: now,
                    expiresAt: now + 60_000,
                    logicalAccountId: ADDRESS_A,
                    data: {
                        verificationContext: DEFAULT_NETWORK,
                        request: { address: ADDRESS_A, data: '0x1234', type: 'bytes' },
                        signerKind: KIND.qr_signer,
                    },
                },
            };
            const approval = expect(controller.approveRequest({ requestId: 'req_scan' })).rejects.toThrow('cancelled');
            await vi.waitFor(() => expect(controller.qrSigningSessions.size).toBe(1));

            await close(controller);

            await approval;
            expect(controller.approvalRequests.req_scan.status).toBe('rejected');
            expect(controller.qrSigningSessions.size).toBe(0);
            expect(controller.getTxOperationByRequestId('req_scan')).toMatchObject({ phase: 'error' });
        });

        it('resolves a Ledger device signer for a raw signing request', () => {
            const rawRequest = {
                id: 'req_raw',
                kind: 'sign_raw',
                origin: 'https://dapp.example',
                status: 'pending',
                data: { request: { address: ADDRESS_A, data: '0x1234', type: 'bytes' }, signerKind: KIND.ledger },
            } as never;

            const resolved = resolveLockedDeviceSigner(
                rawRequest,
                { requestId: 'req_raw' },
                [LEDGER_PUBLIC_ACCOUNT] as never,
                [],
                new Map(),
                new Map(),
                DEFAULT_NETWORK.genesisHash,
            );

            expect(resolved).toEqual({ kind: KIND.ledger, signerAddress: ADDRESS_A });
        });

        const DEVICE_CONTROLLERS = [
            [
                KIND.ledger,
                {
                    kind: KIND.ledger,
                    derivationPath: "m/44'/354'/0'/0'/0'",
                    publicKeyHex: '0x' + '11'.repeat(32),
                    ledgerAccountIndex: 0,
                    ledgerAddressOffset: 0,
                },
            ],
            [KIND.qr_signer, { kind: KIND.qr_signer, publicKeyHex: '0x' + '22'.repeat(32), cryptoType: 'sr25519' }],
        ] as const;

        it.each(DEVICE_CONTROLLERS)(
            'resolves a %s controller for a pure proxy signing a proxy pallet call',
            (deviceKind, signer) => {
                const controllerAccount = {
                    id: 'acc_device_controller',
                    label: 'Device controller',
                    address: ADDRESS_A,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer,
                };
                const pureAccount = {
                    id: 'acc_pure',
                    label: 'Pure',
                    address: ADDRESS_B,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.pure_proxy },
                };
                const pureRelationship: ProxyRelationship = {
                    id: 'rel_pure_device',
                    kind: KIND.pure_proxy,
                    realAddress: ADDRESS_B,
                    delegateAddress: ADDRESS_A,
                    proxyType: 'Any',
                    delay: 0,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    realPaysFee: false,
                };
                const payloadRequest = {
                    id: 'req_pure_device',
                    kind: 'sign_payload',
                    origin: 'https://dapp.example',
                    status: 'pending',
                    decodedCall: { palletName: 'proxy', callName: 'addProxy' },
                    data: {
                        request: {
                            address: ADDRESS_B,
                            method: '0x1e01aabbcc',
                            genesisHash: DEFAULT_NETWORK.genesisHash,
                        },
                        signerKind: deviceKind,
                    },
                } as never;

                const resolved = resolveLockedDeviceSigner(
                    payloadRequest,
                    { requestId: 'req_pure_device' },
                    [controllerAccount, pureAccount] as never,
                    [pureRelationship],
                    new Map(),
                    new Map(),
                    DEFAULT_NETWORK.genesisHash,
                );

                expect(resolved).toEqual({ kind: deviceKind, signerAddress: ADDRESS_A });
            },
        );

        it('resolves the controller the review chose, past one whose proxy type cannot make the call', () => {
            const ADDRESS_C = '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy';
            const device = (id: string, address: string) => ({ ...LEDGER_PUBLIC_ACCOUNT, id, address });
            const controlledBy = (delegateAddress: string, proxyType: string, delay: number) => ({
                ...PURE_RELATIONSHIP,
                id: `rel-${proxyType}`,
                realAddress: ADDRESS_A,
                delegateAddress,
                proxyType,
                delay,
            });
            const pure = { ...SOFTWARE_PUBLIC_ACCOUNT, id: 'pure', signer: { kind: KIND.pure_proxy } };
            const request = {
                id: 'req_pure',
                kind: 'sign_payload',
                decodedCall: { palletName: 'balances', callName: 'transferKeepAlive' },
                data: {
                    request: { address: ADDRESS_A, method: '0x0503', genesisHash: DEFAULT_NETWORK.genesisHash },
                },
            } as never;
            const resolve = (proxyCanExecute?: (proxyType: string) => boolean) =>
                resolveLockedDeviceSigner(
                    request,
                    { requestId: 'req_pure', delegateAddress: ADDRESS_B },
                    [pure, device('any', ADDRESS_B), device('staking', ADDRESS_C)] as never,
                    [controlledBy(ADDRESS_C, 'Staking', 0), controlledBy(ADDRESS_B, 'Any', 10)] as never,
                    new Map(),
                    new Map(),
                    DEFAULT_NETWORK.genesisHash,
                    proxyCanExecute,
                );
            expect(resolve((proxyType) => proxyType === 'Any')).toEqual({
                kind: KIND.ledger,
                signerAddress: ADDRESS_B,
            });
        });

        it('shows each approval its own code when two start together', async () => {
            const { runApprovalSigningWithOperation } = await import('../approval');
            const sessions = new Map<string, unknown>();
            const ctx = {
                ensureRequestTxOperation: async (requestId: string) => {
                    await Promise.resolve();
                    return { operationId: requestId };
                },
                registerQrSigningSession: (id: string, adapter: unknown) => sessions.set(id, adapter),
                updateTxOperation: vi.fn(),
            } as never;
            const adapters = ['first', 'second', 'third'].map((name) => ({
                name,
                signerKind: name === 'third' ? 'software' : 'qr_signer',
            }));
            const approved = async () => ({ status: 'approved' }) as never;
            await Promise.all(
                adapters.map((adapter) =>
                    runApprovalSigningWithOperation(ctx, adapter.name, adapter as never, approved),
                ),
            );
            expect([...sessions]).toEqual([
                ['first', adapters[0]],
                ['second', adapters[1]],
            ]);
        });

        it('returns null for a raw signing request from a software account', () => {
            const rawRequest = {
                id: 'req_raw',
                kind: 'sign_raw',
                origin: 'https://dapp.example',
                status: 'pending',
                data: { request: { address: ADDRESS_A, data: '0x1234', type: 'bytes' }, signerKind: KIND.software },
            } as never;

            const resolved = resolveLockedDeviceSigner(
                rawRequest,
                { requestId: 'req_raw' },
                [SOFTWARE_PUBLIC_ACCOUNT] as never,
                [],
                new Map(),
                new Map(),
                DEFAULT_NETWORK.genesisHash,
            );

            expect(resolved).toBeNull();
        });
    });
});

describe('approveRequest — current regular proxy relationship revalidation', () => {
    const REGULAR_RELATIONSHIP: ProxyRelationship = {
        id: 'regular-proxy-route',
        kind: KIND.proxy,
        realAddress: ADDRESS_A,
        delegateAddress: ADDRESS_B,
        proxyType: 'Any',
        delay: 0,
        createdAt: '2026-01-01T00:00:00.000Z',
        realPaysFee: false,
    };
    const PROXY_FOR = { realAddress: ADDRESS_A, proxyType: 'Any', delay: 0 };
    const SIGN_REQUEST = {
        id: 7,
        address: ADDRESS_A,
        blockHash: '0x' + 'ab'.repeat(32),
        blockNumber: '0x00',
        era: '0x00',
        genesisHash: DEFAULT_NETWORK.genesisHash,
        method: '0x050300',
        nonce: '0x00',
        specVersion: '0x00000001',
        tip: '0x00',
        transactionVersion: '0x00000001',
        version: 4,
        signedExtensions: [],
    };

    function seedLockedRelationships(controller: WalletController): void {
        (controller.vault as any).proxyRelationshipsCacheByGenesis = {
            [DEFAULT_NETWORK.genesisHash]: [REGULAR_RELATIONSHIP],
        };
    }

    function seedRequest(controller: WalletController): void {
        const now = Date.now();
        (controller as any).approvalRequests = {
            req_regular: {
                id: 'req_regular',
                kind: 'sign_payload',
                origin: 'https://dapp.example',
                status: 'pending',
                approvalWindowId: null,
                createdAt: now,
                updatedAt: now,
                expiresAt: now + 60_000,
                logicalAccountId: ADDRESS_A,
                callDecodeStatus: 'ok',
                describedSpecVersion: 1,
                data: { request: SIGN_REQUEST, signerKind: KIND.software },
            },
        };
    }

    function armRegularRoute(): void {
        signPlanOverride = {
            effectiveSignerAddress: ADDRESS_B,
            effectiveProxyFor: PROXY_FOR,
            effectiveMultisigFor: undefined,
        };
        wrapForProxyOverride = { request: SIGN_REQUEST };
        wrapForMultisigOverride = { request: SIGN_REQUEST };
        signPayloadUnifiedMock.mockResolvedValue({ signature: '0xproxy_sig', signedTransaction: '0xproxy_tx' });
    }

    function armRegularMixedRoute(): void {
        armRegularRoute();
        signPlanOverride = {
            effectiveSignerAddress: ADDRESS_B,
            effectiveProxyFor: PROXY_FOR,
            effectiveMultisigFor: {
                multisigAddress: ADDRESS_B,
                threshold: 1,
                allSignatories: [ADDRESS_B],
                signatoryAddress: ADDRESS_B,
            },
        };
        wrapForProxyOverride = {
            request: SIGN_REQUEST,
            announceMetadata: {
                callHash: '0x' + '11'.repeat(32),
                callDataHex: '0x0503001122',
                delay: 0,
                realAddress: ADDRESS_A,
                delegateAddress: ADDRESS_B,
                proxyType: 'Any',
            },
        };
        wrapForMultisigOverride = { request: SIGN_REQUEST, callDataHex: '0x0503003344' };
    }

    function armDirectMixedRoute(): void {
        armRegularMixedRoute();
        signPlanOverride = {
            ...(signPlanOverride as object),
            effectiveProxyFor: undefined,
        };
    }

    function makeController(): WalletController {
        const controller = new WalletController();
        (controller as any).initialized = true;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.signingKeys = new Map();
        authorizeOrigin(controller, ADDRESS_A);
        seedRequest(controller);
        return controller;
    }

    let lastRouteController: WalletController | null = null;

    async function approveThroughRoute(
        route: 'unlocked' | 'temporary' | 'ledger' | 'qr',
        armRoute: () => void = armRegularRoute,
        makeAdapter?: () => unknown,
        methodHex = SIGN_REQUEST.method,
    ) {
        armRoute();
        const controller = makeController();
        const data = controller.approvalRequests.req_regular.data as { request: typeof SIGN_REQUEST };
        data.request = { ...SIGN_REQUEST, method: methodHex };
        lastRouteController = controller;
        const adapter = { signerKind: KIND.software, isHardware: false };
        const adapterFactory = makeAdapter ?? (() => adapter);

        if (route === 'unlocked') {
            controller.vault.unlockedState = {
                ...makeUnlockedState([
                    { id: 'real', label: 'Real', address: ADDRESS_A },
                    { id: 'delegate', label: 'Delegate', address: ADDRESS_B },
                ]),
                proxyRelationships: [REGULAR_RELATIONSHIP],
            };
            (controller as any).createAdapterFromUnlockedState = vi.fn(adapterFactory);
        } else if (route === 'temporary') {
            controller.vault.unlockedState = null;
            seedLockedRelationships(controller);
            unlockVaultMock.mockResolvedValue({
                vault: makePlainVault([makeAccount('real', ADDRESS_A), makeAccount('delegate', ADDRESS_B)]),
                session: { key: {} as CryptoKey, salt: new Uint8Array(16), iterations: 600_000 },
            });
            (controller as any).createAdapterFromVault = vi.fn(adapterFactory);
        } else {
            controller.vault.unlockedState = null;
            seedLockedRelationships(controller);
            const signer =
                route === 'ledger'
                    ? {
                          kind: KIND.ledger,
                          derivationPath: "m/44'/354'/0'/0'/0'",
                          publicKeyHex: '0x' + '11'.repeat(32),
                          ledgerAccountIndex: 0,
                          ledgerAddressOffset: 0,
                      }
                    : { kind: KIND.qr_signer, publicKeyHex: '0x' + '22'.repeat(32), cryptoType: 'sr25519' };
            controller.vault.accountsPublicCache = [
                {
                    id: 'delegate',
                    label: 'Delegate',
                    address: ADDRESS_B,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer,
                },
            ] as never;
        }

        const payload = {
            requestId: 'req_regular',
            proxyFor: PROXY_FOR,
            delegateAddress: ADDRESS_B,
            ...(route === 'temporary' ? { password: 'pw' } : {}),
        };
        return controller.approveRequest(payload);
    }

    it.each(['unlocked', 'temporary', 'ledger', 'qr'] as const)(
        'signs nothing through %s when the call would destroy a pure proxy holding more than the review showed',
        async (route) => {
            const shown = [{ address: ADDRESS_B, taoRao: '7', stakes: [], lendingPositions: 0 }];
            const arm = () => {
                armRegularRoute();
                assertNothingLostMock.mockClear().mockRejectedValueOnce(new Error('has funds'));
            };
            const seeded = vi.spyOn(WalletController.prototype, 'approveRequest');
            seeded.mockImplementationOnce(function (this: WalletController, payload) {
                this.approvalRequests.req_regular.destroyedHoldings = shown;
                return this.approveRequest(payload);
            });

            const result = await approveThroughRoute(route, arm);

            expect(result).toMatchObject({ status: 'error', error: 'has funds' });
            expect(assertNothingLostMock).toHaveBeenCalledWith(expect.any(String), SIGN_REQUEST.method, shown);
            expect(signPayloadUnifiedMock).not.toHaveBeenCalled();
            seeded.mockRestore();
        },
    );

    describe('top-level MEV carrier wrapping', () => {
        const MEV_METHOD = '0x1e010400';
        const NESTED_MEV_METHOD = '0x1d001e010400';
        const WRAPPED_METHOD = '0x1d00beef';
        const decode = vi.spyOn(mockChainHandle, 'decodeCallRecursive');

        beforeEach(() => {
            decode.mockImplementation((...args: unknown[]) => {
                const method = args[0];
                const mev = { palletName: 'MevShield', methodName: 'submit_encrypted', args: {} };
                if (method === MEV_METHOD) return mev;
                return { palletName: 'Proxy', methodName: 'proxy', args: {}, innerCalls: [mev] };
            });
        });

        afterEach(() => {
            decode.mockImplementation(() => ({ palletName: 'Balances', methodName: 'transfer_keep_alive', args: {} }));
        });

        for (const wrapping of ['proxy', 'announce', 'multisig', 'proxy-multisig'] as const) {
            it.each(['unlocked', 'temporary', 'ledger', 'qr'] as const)(
                `blocks a resolved ${wrapping} route for a top-level MEV carrier through %s before signing`,
                async (route) => {
                    // Exercise the resolved route independently of UI choices. Wrappers must
                    // never be reached; their fixture results are irrelevant to the refusal.
                    const arm = () => {
                        armRegularRoute();
                        signPlanOverride = {
                            effectiveSignerAddress: ADDRESS_B,
                            effectiveProxyFor:
                                wrapping === 'multisig'
                                    ? undefined
                                    : { ...PROXY_FOR, delay: wrapping === 'announce' ? 5 : 0 },
                            effectiveMultisigFor:
                                wrapping === 'multisig' || wrapping === 'proxy-multisig'
                                    ? {
                                          multisigAddress: ADDRESS_A,
                                          threshold: 2,
                                          allSignatories: [ADDRESS_A, ADDRESS_B],
                                          signatoryAddress: ADDRESS_B,
                                      }
                                    : undefined,
                        };
                    };
                    queryChainProxiesMock.mockResolvedValue([{ delegate: ADDRESS_B, proxyType: 'Any', delay: 0 }]);

                    const result = await approveThroughRoute(route, arm, undefined, MEV_METHOD);

                    expect(result.status).toBe('error');
                    expect(result.error).toBe('tx:approvalError.mevCarrierWrappingUnsupported');
                    expect(result.result).toBeUndefined();
                    expect(signPayloadUnifiedMock).not.toHaveBeenCalled();
                    expect(cacheMultisigCallDataMock).not.toHaveBeenCalled();
                    expect(persistAnnouncementFromApprovalMock).not.toHaveBeenCalled();
                    expect(lastRouteController!.deferredMultisigCallData).toEqual([]);
                    expect(lastRouteController!.deferredAnnouncements).toEqual([]);
                },
            );
        }

        it('keeps signing a direct MEV carrier with the original method and account', async () => {
            const controller = makeController();
            const data = controller.approvalRequests.req_regular.data as { request: typeof SIGN_REQUEST };
            data.request = { ...SIGN_REQUEST, method: MEV_METHOD };
            controller.vault.unlockedState = makeUnlockedState([{ id: 'real', label: 'Real', address: ADDRESS_A }]);
            signPayloadUnifiedMock.mockResolvedValue({ signature: '0xdirect', signedTransaction: '0xcarrier' });

            const result = await controller.approveRequest({ requestId: 'req_regular' });

            expect(result.status).toBe('approved');
            expect(signPayloadUnifiedMock).toHaveBeenCalledWith(
                expect.objectContaining({ address: ADDRESS_A, method: MEV_METHOD }),
                expect.anything(),
                expect.anything(),
            );
        });

        it('does not recursively ban an originally dApp-wrapped MEV call', async () => {
            queryChainProxiesMock.mockResolvedValue([{ delegate: ADDRESS_B, proxyType: 'Any', delay: 0 }]);
            const result = await approveThroughRoute(
                'unlocked',
                () => {
                    armRegularRoute();
                    wrapForProxyOverride = { request: { ...SIGN_REQUEST, method: WRAPPED_METHOD } };
                    wrapForMultisigOverride = wrapForProxyOverride;
                },
                undefined,
                NESTED_MEV_METHOD,
            );

            expect(result.status).toBe('approved');
            expect(signPayloadUnifiedMock).toHaveBeenCalledTimes(1);
        });
    });

    it.each(['unlocked', 'temporary', 'ledger', 'qr'] as const)(
        'signs through the %s route only when the exact regular relationship is current',
        async (route) => {
            queryChainProxiesMock.mockResolvedValue([{ delegate: ADDRESS_B, proxyType: 'Any', delay: 0 }]);

            const result = await approveThroughRoute(route);

            expect(result.status).toBe('approved');
            expect(result.result).toEqual({ id: 7, signature: '0xproxy_sig', signedTransaction: '0xproxy_tx' });
            expect(queryChainProxiesMock).toHaveBeenCalledWith(DEFAULT_NETWORK.rpcEndpoint, ADDRESS_A);
            expect(queryChainProxiesMock).toHaveBeenCalledTimes(2);
            expect(signPayloadUnifiedMock).toHaveBeenCalledTimes(1);
        },
    );

    it.each(['unlocked', 'temporary'] as const)(
        'preserves versioned SDK payload results through the %s approval route',
        async (route) => {
            queryChainProxiesMock.mockResolvedValue([{ delegate: ADDRESS_B, proxyType: 'Any', delay: 0 }]);
            const proof = {
                signature: '0x01',
                signedTransaction: '0x02',
                signatureFormat: 'subtensor-authorization-v2',
            };
            const result = await approveThroughRoute(route, () => {
                armRegularRoute();
                signPayloadUnifiedMock.mockResolvedValue(proof);
            });
            expect(result.status).toBe('approved');
            expect(result.result).toEqual({ ...proof, id: 7 });
        },
    );

    it.each(['unlocked', 'ledger'] as const)(
        'does not run mixed proxy/multisig bookkeeping on a stale %s precheck',
        async (route) => {
            queryChainProxiesMock.mockResolvedValue([]);

            const result = await approveThroughRoute(route, armRegularMixedRoute);

            expect(result.status).toBe('error');
            expect(cacheMultisigCallDataMock).not.toHaveBeenCalled();
            expect(lastRouteController!.deferredMultisigCallData).toEqual([]);
            expect(lastRouteController!.deferredAnnouncements).toEqual([]);
            expect(persistAnnouncementFromApprovalMock).not.toHaveBeenCalled();
        },
    );

    it('preserves direct-route cache-before-sign and announcement-after-sign ordering', async () => {
        const result = await approveThroughRoute('unlocked', armDirectMixedRoute);

        expect(result.status).toBe('approved');
        expect(queryChainProxiesMock).not.toHaveBeenCalled();
        expect(cacheMultisigCallDataMock).toHaveBeenCalled();
        expect(cacheMultisigCallDataMock.mock.invocationCallOrder[0]).toBeLessThan(
            signPayloadUnifiedMock.mock.invocationCallOrder[0],
        );
        expect(persistAnnouncementFromApprovalMock).toHaveBeenCalledTimes(1);
        expect(persistAnnouncementFromApprovalMock.mock.invocationCallOrder[0]).toBeGreaterThan(
            signPayloadUnifiedMock.mock.invocationCallOrder[0],
        );
    });

    it.each(['unlocked', 'temporary', 'ledger', 'qr'] as const)(
        'does not persist a non-regular announcement when %s signing fails',
        async (route) => {
            signPayloadUnifiedMock.mockRejectedValueOnce(new Error('signing failed'));

            const approval = approveThroughRoute(route, armDirectMixedRoute);
            if (route === 'unlocked') {
                await expect(approval).resolves.toMatchObject({ status: 'error' });
            } else {
                await expect(approval).rejects.toThrow('signing failed');
            }
            expect(queryChainProxiesMock).not.toHaveBeenCalled();
            expect(persistAnnouncementFromApprovalMock).not.toHaveBeenCalled();
            expect(lastRouteController!.deferredAnnouncements).toEqual([]);
        },
    );

    it.each(['unlocked', 'temporary', 'ledger', 'qr'] as const)(
        'fails closed through the %s route when the selected relationship was removed',
        async (route) => {
            queryChainProxiesMock.mockResolvedValue([]);

            const result = await approveThroughRoute(route);

            expect(result.status).toBe('error');
            expect(result.error).toBe(APPROVAL_ERROR_MESSAGES.regularProxyRelationshipUnavailable);
            expect(result.result).toBeUndefined();
            expect(signPayloadUnifiedMock).not.toHaveBeenCalled();
        },
    );

    it.each(['unlocked', 'temporary'] as const)(
        'keeps the request pending through the %s route when the signer has no key',
        async (route) => {
            queryChainProxiesMock.mockResolvedValue([{ delegate: ADDRESS_B, proxyType: 'Any', delay: 0 }]);

            const approval = approveThroughRoute(route, armRegularRoute, () => {
                throw new Error(APPROVAL_ERROR_MESSAGES.accountCannotSign);
            });

            await expect(approval).rejects.toThrow(APPROVAL_ERROR_MESSAGES.accountCannotSign);
            expect(lastRouteController!.approvalRequests['req_regular'].status).toBe('pending');
            expect(signPayloadUnifiedMock).not.toHaveBeenCalled();
        },
    );

    it.each([
        ['relationship removal', []],
        ['RPC failure', new Error('RPC unavailable')],
    ])('withholds a deferred signer result when the final check reports %s', async (_label, finalCheck) => {
        let releaseSigner!: () => void;
        const signerReleased = new Promise<void>((resolve) => {
            releaseSigner = resolve;
        });
        queryChainProxiesMock
            .mockResolvedValueOnce([{ delegate: ADDRESS_B, proxyType: 'Any', delay: 0 }])
            .mockImplementationOnce(() =>
                finalCheck instanceof Error ? Promise.reject(finalCheck) : Promise.resolve(finalCheck),
            );
        signPayloadUnifiedMock.mockImplementationOnce(async () => {
            await signerReleased;
            return { signature: '0xdeferred_sig', signedTransaction: '0xdeferred_tx' };
        });

        const approval = approveThroughRoute('ledger');
        await vi.waitFor(() => expect(signPayloadUnifiedMock).toHaveBeenCalledTimes(1));
        expect(queryChainProxiesMock).toHaveBeenCalledTimes(1);
        releaseSigner();
        const result = await approval;

        expect(result.status).toBe('error');
        expect(result.error).toBe(APPROVAL_ERROR_MESSAGES.regularProxyRelationshipUnavailable);
        expect(result.result).toBeUndefined();
        expect(queryChainProxiesMock).toHaveBeenCalledTimes(2);
    });

    it('completes mixed bookkeeping after signing and before a failing final relationship check', async () => {
        queryChainProxiesMock
            .mockResolvedValueOnce([{ delegate: ADDRESS_B, proxyType: 'Any', delay: 0 }])
            .mockResolvedValueOnce([]);

        const result = await approveThroughRoute('unlocked', armRegularMixedRoute);

        expect(result.status).toBe('error');
        expect(result.error).toBe(APPROVAL_ERROR_MESSAGES.regularProxyRelationshipUnavailable);
        expect(result.result).toBeUndefined();
        expect(signPayloadUnifiedMock).toHaveBeenCalledTimes(1);
        expect(cacheMultisigCallDataMock).toHaveBeenCalledTimes(2);
        expect(cacheMultisigCallDataMock).toHaveBeenNthCalledWith(1, expect.anything(), ADDRESS_B, '0x0503003344');
        expect(cacheMultisigCallDataMock).toHaveBeenNthCalledWith(
            2,
            expect.anything(),
            ADDRESS_B,
            '0x0503001122',
            undefined,
        );
        expect(persistAnnouncementFromApprovalMock).toHaveBeenCalledTimes(1);
        expect(queryChainProxiesMock).toHaveBeenCalledTimes(2);

        const signOrder = signPayloadUnifiedMock.mock.invocationCallOrder[0];
        const bookkeepingOrders = [
            ...cacheMultisigCallDataMock.mock.invocationCallOrder,
            ...persistAnnouncementFromApprovalMock.mock.invocationCallOrder,
        ];
        const finalQueryOrder = queryChainProxiesMock.mock.invocationCallOrder[1];
        expect(bookkeepingOrders.every((order) => signOrder < order && order < finalQueryOrder)).toBe(true);
    });

    it('sanitizes the stored revalidation classifier at the public polling boundary', async () => {
        queryChainProxiesMock
            .mockResolvedValueOnce([{ delegate: ADDRESS_B, proxyType: 'Any', delay: 0 }])
            .mockResolvedValueOnce([]);
        armRegularRoute();
        const controller = makeController();
        controller.vault.unlockedState = {
            ...makeUnlockedState([
                { id: 'real', label: 'Real', address: ADDRESS_A },
                { id: 'delegate', label: 'Delegate', address: ADDRESS_B },
            ]),
            proxyRelationships: [REGULAR_RELATIONSHIP],
        };
        (controller as any).createAdapterFromUnlockedState = vi.fn(() => ({
            signerKind: KIND.software,
            isHardware: false,
        }));

        const internal = await controller.approveRequest({
            requestId: 'req_regular',
            proxyFor: PROXY_FOR,
            delegateAddress: ADDRESS_B,
        });
        const publicResult = await controller.pageRpc({
            origin: 'https://dapp.example',
            method: 'wallet_pollRequest',
            params: { requestId: 'req_regular' },
        });

        expect(internal.error).toBe(APPROVAL_ERROR_MESSAGES.regularProxyRelationshipUnavailable);
        expect(publicResult).toEqual({ status: 'error', error: 'Request failed.' });
        expect((publicResult as { result?: unknown }).result).toBeUndefined();
    });

    it('settles an early QR payload fetch when precheck fails before signing', async () => {
        let releasePrecheck!: (relationships: unknown[]) => void;
        const precheckResult = new Promise<unknown[]>((resolve) => {
            releasePrecheck = resolve;
        });
        queryChainProxiesMock.mockImplementationOnce(() => precheckResult);

        const approval = approveThroughRoute('qr');
        await vi.waitFor(() => expect(queryChainProxiesMock).toHaveBeenCalledTimes(1));
        expect(lastRouteController).not.toBeNull();
        const adapter = qrAdapterInstances[0];
        const operationId = lastRouteController!.txOperationByRequestId.req_regular;
        const payloadFetch = lastRouteController!.getQrSigningPayload({ requestId: operationId });

        releasePrecheck([]);

        await expect(approval).resolves.toMatchObject({
            status: 'error',
            error: APPROVAL_ERROR_MESSAGES.regularProxyRelationshipUnavailable,
        });
        await expect(payloadFetch).rejects.toThrow('QR signing payload is not yet available.');
        expect(adapter.cancel).toHaveBeenCalledOnce();
    });
});

describe('versioned raw approval transport', () => {
    it.each(['same', 'uppercase request', 'uppercase network', 'different genesis', 'different endpoint'])(
        'checks %s network binding through setup and SDK message delivery',
        async (networkCase) => {
            const { MessageAuthorityRequiredError } = await import('../../signing/authority');
            let needsSetup = true;
            const controller = new WalletController();
            (controller as any).initialized = true;
            controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
            controller.vault.unlockedState = makeUnlockedState([{ id: 'main', label: 'Main', address: ADDRESS_A }]);
            controller.vault.signingKeys = new Map();
            authorizeOrigin(controller, ADDRESS_A);
            const now = Date.now();
            const proof = {
                signature: '0x01',
                genesisHash: DEFAULT_NETWORK.genesisHash,
                signatureFormat: 'subtensor-hashed-message-v1',
            };
            const signRaw = vi.fn(async () => {
                if (needsSetup)
                    throw new MessageAuthorityRequiredError('Generation zero must be retired before signing messages.');
                return proof;
            });
            (controller as any).createAdapterFromUnlockedState = () => ({
                signerKind: KIND.software,
                isHardware: false,
                signingTimeoutMs: 30_000,
                signRaw,
            });
            (controller as any).approvalRequests = {
                raw_sdk: {
                    id: 'raw_sdk',
                    kind: 'sign_raw',
                    origin: 'https://dapp.example',
                    status: 'pending',
                    createdAt: now,
                    updatedAt: now,
                    expiresAt: now + 60_000,
                    logicalAccountId: ADDRESS_A,
                    data: {
                        verificationContext: {
                            ...DEFAULT_NETWORK,
                            genesisHash:
                                networkCase === 'uppercase request'
                                    ? DEFAULT_NETWORK.genesisHash.toUpperCase()
                                    : DEFAULT_NETWORK.genesisHash,
                        },
                        request: { id: 'caller-id', address: ADDRESS_A, data: '0x1234', type: 'bytes' },
                    },
                },
            };
            if (networkCase !== 'same' && networkCase !== 'uppercase request') {
                controller.vault.unlockedState.settings.network = {
                    ...DEFAULT_NETWORK,
                    ...(networkCase === 'uppercase network'
                        ? { genesisHash: DEFAULT_NETWORK.genesisHash.toUpperCase() }
                        : networkCase === 'different genesis'
                          ? { genesisHash: `0x${'ab'.repeat(32)}` }
                          : { rpcEndpoint: 'wss://other.invalid' }),
                };
            }
            if (networkCase.startsWith('different')) {
                const result = await controller.approveRequest({ requestId: 'raw_sdk' });
                expect(result.status).toBe('error');
                expect(result.error).toBe('accounts:messageAuthority.changed');
                expect(result.result).toBeUndefined();
                expect(signRaw).not.toHaveBeenCalled();
                return;
            }
            await expect(controller.approveRequest({ requestId: 'raw_sdk' })).rejects.toBeInstanceOf(
                MessageAuthorityRequiredError,
            );
            expect((controller as any).approvalRequests.raw_sdk.status).toBe('pending');
            expect((controller as any).approvalRequests.raw_sdk.result).toBeUndefined();
            needsSetup = false;
            const result = await controller.approveRequest({ requestId: 'raw_sdk' });
            expect(result.status).toBe('approved');
            expect(result.result).toEqual({ ...proof, id: 'caller-id' });
        },
    );
});

describe('versioned signer vault lifecycle guards', () => {
    async function setup() {
        const { decryptVaultWithSession } = await import('../../../domain/crypto');
        const authority = await import('../../signing/authority');
        const privateAccount: VaultAccount = {
            ...makeAccount('versioned', ADDRESS_A),
            cryptoType: 'ed25519-hashed',
            signer: { kind: 'software', recovery: { kind: 'seed', seedHex: `0x${'29'.repeat(32)}` } },
        };
        const controller = new WalletController();
        const state = makeUnlockedState([privateAccount]);
        state.accounts[0].cryptoType = 'ed25519-hashed';
        controller.vault.unlockedState = state;
        controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
        controller.vault.unlockSession = { key: {} as CryptoKey, salt: new Uint8Array(16), iterations: 600_000 };
        vi.mocked(decryptVaultWithSession).mockResolvedValue(makePlainVault([privateAccount]));
        const prepared = vi
            .spyOn(authority, 'prepareCryptoContext')
            .mockImplementation(async (account, _network, assertActive) => {
                expect(account).toBe(privateAccount);
                expect(account.signer).toHaveProperty('recovery');
                assertActive();
                return { assertActive } as never;
            });
        const adapter = controller.createAdapterFromUnlockedState(state, ADDRESS_A) as any;
        return { controller, state, adapter, prepared, decryptVaultWithSession };
    }
    it('reads the vault and the session of now while cache writes and an unlock preserve the live signer', async () => {
        const { controller, state, adapter, prepared, decryptVaultWithSession } = await setup();
        expect(state.accounts[0].signer).not.toHaveProperty('recovery');
        const rewritten = { ...DUMMY_ENCRYPTED_VAULT };
        controller.vault.encryptedVault = rewritten;
        const unlockedAgain = { ...controller.vault.unlockSession!, iterations: 700_000 };
        controller.vault.unlockSession = unlockedAgain;
        const context = await adapter.resolveContext(DEFAULT_NETWORK, 'payload', 0n);
        expect(decryptVaultWithSession).toHaveBeenLastCalledWith(rewritten, unlockedAgain);
        controller.vault.encryptedVault = { ...rewritten };
        expect(() => context.assertActive()).not.toThrow();
        expect(prepared).toHaveBeenCalledOnce();
        prepared.mockRestore();
    });
    it.each(['lock', 'replacement', 'deletion', 'network', 'address', 'profile'] as const)(
        'rejects a prepared signer after %s',
        async (change) => {
            const { controller, state, adapter, prepared } = await setup();
            const context = await adapter.resolveContext(DEFAULT_NETWORK, 'payload', 0n);
            if (change === 'lock') await controller.vault.clearUnlockSession();
            else if (change === 'replacement') {
                vi.spyOn(controller.vault, 'buildUnlockedMemory').mockImplementation(() => {});
                controller.vault.acceptCommittedWalletReplacement({ ...DUMMY_ENCRYPTED_VAULT }, makePlainVault());
                controller.vault.unlockedState = state; // Even an identical public projection cannot revive it.
            } else if (change === 'deletion') state.accounts = [];
            else if (change === 'network')
                state.settings.network = { ...DEFAULT_NETWORK, rpcEndpoint: 'wss://changed.invalid' };
            else if (change === 'address') state.accounts[0].address = ADDRESS_B;
            else state.accounts[0].cryptoType = 'falcon512-fixed';
            expect(() => context.assertActive()).toThrow('Signing session changed');
            await expect(adapter.resolveContext(DEFAULT_NETWORK, 'payload', 0n)).rejects.toThrow(
                'Signing session changed',
            );
            prepared.mockRestore();
        },
    );
});
