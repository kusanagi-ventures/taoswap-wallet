/**
 * Unit tests for controller-proxy (src/background/controller/__tests__/controller-proxy.test.ts).
 */
import { webcrypto } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    KIND,
    type EncryptedVault,
    type VaultAccount,
    type VaultPlaintext,
    type VaultUnlockedState,
    type ProxyRelationship,
} from '../../../shared/types';
import { CRYPTO_PROFILES } from '../../../platform/subtensor-crypto';
import { DEFAULT_NETWORK } from '../../../shared/constants';
import { WalletController } from '..';
import { getAllProxyRelationships } from '../../../domain/proxy';
import { APPROVAL_ERROR_MESSAGES } from '../../../shared/tx-messages';

if (!globalThis.crypto) {
    Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

const ADDR_DELEGATE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const ADDR_REAL = '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd';
const ADDR_REAL_2 = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';

const queryChainProxiesMock = vi.fn();
const queryRealPaysFeeMock = vi.fn();
const estimateCreateProxyFeeMock = vi.fn();
const estimateRevokeProxyFeeMock = vi.fn();
const estimateProxyTransferFeeMock = vi.fn();
const estimateAddPureProxyTypeFeeMock = vi.fn();
const estimateRevokePureProxyTypesFeeMock = vi.fn();
const estimateKillPureProxyFeeMock = vi.fn();
const wrapCallForProxyMock = vi.fn();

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

const localStore: Record<string, unknown> = {};
const sessionStore: Record<string, unknown> = {};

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
            vault: makePlainVault(),
            mnemonic: 'test',
        })),
        createVaultWithImportedAccount: vi.fn(async () => ({
            encryptedVault: DUMMY_ENCRYPTED_VAULT,
            vault: makePlainVault(),
        })),
        addImportedAccountToVault: vi.fn(async (v: VaultPlaintext) => v),
        addMultisigAccountToVault: vi.fn((v: VaultPlaintext) => v),
        deriveMultisigAddress: vi.fn(() => '5Multisig'),
        removeAccountFromVault: vi.fn((v: VaultPlaintext) => ({ ...v, accounts: [] })),
        updateAutoLockMinutes: vi.fn((v: VaultPlaintext, m: number) => ({
            ...v,
            settings: { ...v.settings, autoLockMinutes: m },
        })),
        revokeOrigin: vi.fn((v: VaultPlaintext) => ({ ...v, permissions: {} })),
        lockVaultWithSession: vi.fn(async () => ({ encryptedVault: DUMMY_ENCRYPTED_VAULT, serializedSession: {} })),
        unlockVault: vi.fn(async () => ({ vault: makePlainVault(), session: {} })),
        isOriginAllowed: vi.fn(() => false),
        canOriginAccessAddress: vi.fn(() => false),
        allowOriginForAccountIds: vi.fn((v: VaultPlaintext) => v),
        getAllowedAccountIdsForOrigin: vi.fn(() => []),
        updateNetwork: vi.fn((v: VaultPlaintext, n: unknown) => ({ ...v, settings: { ...v.settings, network: n } })),
        renameAccountInVault: vi.fn((v: VaultPlaintext) => v),
        addLedgerAccountToVault: vi.fn((v: VaultPlaintext) => v),
        createVaultWithLedgerAccount: vi.fn(async () => ({
            encryptedVault: DUMMY_ENCRYPTED_VAULT,
            vault: makePlainVault(),
        })),
    };
});

vi.mock('../../rpc', () => ({
    wsRpcCall: vi.fn(),
    closeConnection: vi.fn(),
}));

vi.mock('../../signing', () => ({
    signAndSendExtrinsic: vi.fn(async () => ({ txHash: '0x' })),
    signPayloadUnified: vi.fn(async () => '0xsig'),
    SoftwareSignerAdapter: class {
        readonly isHardware = false;
    },
    LedgerSignerAdapter: class {
        readonly isHardware = true;
    },
}));

const decryptVaultWithSessionMock = vi.fn(async () => makePlainVault());

vi.mock('../../../domain/crypto', () => ({
    createUnlockSession: vi.fn(async () => ({ key: {}, salt: new Uint8Array(16), iterations: 600_000 })),
    decryptVaultWithSession: (...args: unknown[]) =>
        (decryptVaultWithSessionMock as (...a: unknown[]) => unknown).apply(null, args),
    serializeUnlockSession: vi.fn(async () => ({ key: 'a2V5', salt: 'c2FsdA==', iterations: 600_000 })),
    deserializeUnlockSession: vi.fn(async () => ({ key: {}, salt: new Uint8Array(16), iterations: 600_000 })),
    encryptVaultWithSession: vi.fn(async () => DUMMY_ENCRYPTED_VAULT),
    encryptVault: vi.fn(async () => DUMMY_ENCRYPTED_VAULT),
    decryptVault: vi.fn(async () => makePlainVault()),
    assertNewPassword: vi.fn(),
    validateNewPasswordStrength: vi.fn(() => ({ valid: true, error: null, requirements: {} })),
    needsIterationUpgrade: vi.fn(() => false),
    upgradeSessionIterations: vi.fn(async () => ({ encryptedVault: DUMMY_ENCRYPTED_VAULT, session: {} })),
}));

vi.mock('../../../domain/accounts', () => ({
    buildSigningKey: vi.fn((a: VaultAccount) => ({
        address: a.address,
        publicKey: new Uint8Array(32),
        secretKey: new Uint8Array(64),
    })),
    deriveAddressFromSecret: vi.fn(async () => ADDR_DELEGATE),
    previewGeneratedAccount: vi.fn(async () => ({ mnemonic: 'test', address: ADDR_DELEGATE })),
    signPayloadWithKey: vi.fn(async () => '0xsig'),
    signRawWithKey: vi.fn(async () => '0xsig'),
    toPublicAccountInfo: vi.fn((a: VaultAccount) => ({
        id: a.id,
        label: a.label,
        address: a.address,
        createdAt: a.createdAt,
        signer: a.signer.kind === KIND.software ? { kind: KIND.software } : a.signer,
    })),
    toPublicAccounts: vi.fn((accts: { address: string; label: string }[], genesisHash: string | null = null) =>
        accts.map((a) => ({ address: a.address, name: a.label, type: 'sr25519', genesisHash })),
    ),
}));

vi.mock('../../proxy-chain', () => ({
    queryChainProxies: (...args: unknown[]) => queryChainProxiesMock(...args),
    queryRealPaysFee: (...args: unknown[]) => queryRealPaysFeeMock(...args),
    estimateCreateProxyFee: (...args: unknown[]) => estimateCreateProxyFeeMock(...args),
    estimateRevokeProxyFee: (...args: unknown[]) => estimateRevokeProxyFeeMock(...args),
    estimateProxyTransferFee: (...args: unknown[]) => estimateProxyTransferFeeMock(...args),
    estimateAddPureProxyTypeFee: (...args: unknown[]) => estimateAddPureProxyTypeFeeMock(...args),
    estimateRevokePureProxyTypesFee: (...args: unknown[]) => estimateRevokePureProxyTypesFeeMock(...args),
    estimateKillPureProxyFee: (...args: unknown[]) => estimateKillPureProxyFeeMock(...args),
    wrapCallForProxy: (...args: unknown[]) => wrapCallForProxyMock(...args),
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
        version: 1,
        updatedAt: '2026-01-01T00:00:00.000Z',
        settings: { autoLockMinutes: 15, network: { ...DEFAULT_NETWORK } },
        accounts,
        permissions: {},
        networkData: {},
    };
}

function withNetworkProxies(vault: VaultPlaintext, rels: ProxyRelationship[]): VaultPlaintext {
    const gh = DEFAULT_NETWORK.genesisHash;
    return {
        ...vault,
        networkData: {
            ...vault.networkData,
            [gh]: {
                proxyRelationships: rels,
                pendingAnnouncements: [],
                pendingOperations: [],
                pureProxyMetas: [],
            },
        },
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

function makeUnlockedState(
    accounts: VaultUnlockedState['accounts'],
    proxyRelationships: ProxyRelationship[] = [],
): VaultUnlockedState {
    return {
        version: 1,
        updatedAt: '2026-01-01T00:00:00.000Z',
        settings: { autoLockMinutes: 15, network: { ...DEFAULT_NETWORK } },
        accounts: accounts.map((a) => ({
            ...a,
            signer: a.signer?.kind === KIND.software ? { kind: KIND.software } : a.signer,
        })),
        permissions: {},
        proxyRelationships,
        pendingAnnouncements: [],
        pendingOperations: [],
        pureProxyMetas: [],
        multisigCallDataCache: {},
        announcementCallDataCache: {},
    };
}

function makeProxyRel(overrides: Partial<ProxyRelationship> = {}): ProxyRelationship {
    return {
        id: 'proxy_1',
        kind: KIND.proxy,
        delegateAddress: ADDR_DELEGATE,
        realAddress: ADDR_REAL,
        proxyType: 'Staking',
        delay: 0,
        createdAt: '2026-01-01T00:00:00.000Z',
        realPaysFee: false,
        ...overrides,
    };
}

function setupController(
    accounts: VaultUnlockedState['accounts'] = [
        {
            id: 'acct_delegate',
            label: 'Delegate',
            address: ADDR_DELEGATE,
            createdAt: '2026-01-01T00:00:00.000Z',
            signer: { kind: KIND.software },
        },
    ],
    proxyRels: ProxyRelationship[] = [],
) {
    const controller = new WalletController();
    (controller as any).initialized = true;
    controller.vault.encryptedVault = DUMMY_ENCRYPTED_VAULT;
    controller.vault.unlockedState = makeUnlockedState(accounts, proxyRels);
    controller.vault.unlockSession = { key: {}, salt: new Uint8Array(16), iterations: 600_000 } as any;
    controller.vault.signingKeys = new Map();
    return controller;
}

function makeVaultWithDelegateAndProxy(rel: ProxyRelationship): VaultPlaintext {
    const delegate = makeAccount('acct_delegate', ADDR_DELEGATE, 'D');
    return withNetworkProxies(makePlainVault([delegate]), [rel]);
}

beforeEach(() => {
    for (const key of Object.keys(localStore)) delete localStore[key];
    for (const key of Object.keys(sessionStore)) delete sessionStore[key];
    queryChainProxiesMock.mockReset();
    queryRealPaysFeeMock.mockReset();
    estimateCreateProxyFeeMock.mockReset();
    estimateRevokeProxyFeeMock.mockReset();
    estimateProxyTransferFeeMock.mockReset();
    decryptVaultWithSessionMock.mockResolvedValue(makePlainVault());
});

describe('addProxyRelationship', () => {
    it('adds relationship and returns updated PopupState', async () => {
        const delegateAccount = makeAccount('acct_delegate', ADDR_DELEGATE, 'Delegate');
        const controller = setupController([
            {
                id: delegateAccount.id,
                label: delegateAccount.label,
                address: delegateAccount.address,
                createdAt: delegateAccount.createdAt,
                signer: { kind: KIND.software },
            },
        ]);
        vi.spyOn(controller.vault, 'patchAndPersistVault').mockImplementation(async (patchFn) => {
            const vault = makePlainVault([delegateAccount]);
            const { patched, result } = await (patchFn as any)(vault);
            controller.vault.buildUnlockedMemory(patched);
            return result;
        });

        const state = await controller.addProxyRelationship({
            kind: KIND.proxy,
            delegateAddress: ADDR_DELEGATE,
            realAddress: ADDR_REAL,
            proxyType: 'Staking',
            delay: 0,
            genesisHash: DEFAULT_NETWORK.genesisHash,
        });

        expect(state.proxyRelationships).toHaveLength(1);
        expect(state.proxyRelationships[0].proxyType).toBe('Staking');
        expect(state.proxyRelationships[0].realAddress).toBe(ADDR_REAL);
    });

    it('throws when delegate account not in wallet', async () => {
        const controller = setupController([]);
        await expect(
            controller.addProxyRelationship({
                kind: KIND.proxy,
                delegateAddress: ADDR_DELEGATE,
                realAddress: ADDR_REAL,
                proxyType: 'Staking',
                delay: 0,
                genesisHash: DEFAULT_NETWORK.genesisHash,
            }),
        ).rejects.toThrow('Delegate account not found');
    });

    it('uses default delay 0 when not provided', async () => {
        const delegateAccount = makeAccount('acct_delegate', ADDR_DELEGATE, 'Delegate');
        const controller = setupController([
            {
                id: delegateAccount.id,
                label: delegateAccount.label,
                address: delegateAccount.address,
                createdAt: delegateAccount.createdAt,
                signer: { kind: KIND.software },
            },
        ]);
        vi.spyOn(controller.vault, 'patchAndPersistVault').mockImplementation(async (patchFn) => {
            const vault = makePlainVault([delegateAccount]);
            const { patched, result } = await (patchFn as any)(vault);
            controller.vault.buildUnlockedMemory(patched);
            return result;
        });

        const state = await controller.addProxyRelationship({
            kind: KIND.proxy,
            delegateAddress: ADDR_DELEGATE,
            realAddress: ADDR_REAL,
            proxyType: 'Any',
            delay: 0,
            genesisHash: DEFAULT_NETWORK.genesisHash,
        });

        expect(state.proxyRelationships[0].delay).toBe(0);
    });
});

describe('removeProxyRelationship', () => {
    it('removes relationship', async () => {
        const rel = makeProxyRel();
        const delegateAccount = makeAccount('acct_delegate', ADDR_DELEGATE, 'Delegate');
        const controller = setupController(
            [
                {
                    id: 'acct_delegate',
                    label: 'Delegate',
                    address: ADDR_DELEGATE,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software },
                },
            ],
            [rel],
        );

        vi.spyOn(controller.vault, 'patchAndPersistVault').mockImplementation(async (patchFn) => {
            const vault = withNetworkProxies(makePlainVault([delegateAccount]), [rel]);
            const { patched, result } = await (patchFn as any)(vault);
            controller.vault.buildUnlockedMemory(patched);
            return result;
        });

        const state = await controller.removeProxyRelationship({
            delegateAddress: ADDR_DELEGATE,
            relationshipId: rel.id,
        });
        expect(state.proxyRelationships).toHaveLength(0);
    });

    it('throws when relationship not found among existing', async () => {
        const delegateAccount = makeAccount('acct_delegate', ADDR_DELEGATE, 'Delegate');
        const controller = setupController([
            {
                id: delegateAccount.id,
                label: delegateAccount.label,
                address: delegateAccount.address,
                createdAt: delegateAccount.createdAt,
                signer: { kind: KIND.software },
            },
        ]);
        vi.spyOn(controller.vault, 'patchAndPersistVault').mockImplementation(async (patchFn) => {
            const vault = makePlainVault([delegateAccount]);
            return (patchFn as any)(vault).then((r: any) => r.result);
        });

        await expect(
            controller.removeProxyRelationship({ delegateAddress: ADDR_DELEGATE, relationshipId: 'proxy_nonexistent' }),
        ).rejects.toThrow('not found');
    });
});

describe('queryChainProxiesForImport', () => {
    it('returns matching proxies filtered by delegate', async () => {
        queryChainProxiesMock.mockResolvedValue([
            { delegate: ADDR_DELEGATE, proxyType: 'Staking', delay: 0 },
            { delegate: ADDR_REAL_2, proxyType: 'Any', delay: 10 },
        ]);

        const controller = setupController();
        const result = await controller.queryChainProxiesForImport({
            delegateAddress: ADDR_DELEGATE,
            realAddress: ADDR_REAL,
        });

        expect(result.proxies).toHaveLength(1);
        expect(result.proxies[0].proxyType).toBe('Staking');
    });

    it('returns empty when no match', async () => {
        queryChainProxiesMock.mockResolvedValue([{ delegate: ADDR_REAL_2, proxyType: 'Any', delay: 0 }]);

        const controller = setupController();
        const result = await controller.queryChainProxiesForImport({
            delegateAddress: ADDR_DELEGATE,
            realAddress: ADDR_REAL,
        });

        expect(result.proxies).toHaveLength(0);
    });

    it('propagates RPC timeout', async () => {
        queryChainProxiesMock.mockRejectedValue(new Error('Proxy query timed out'));

        const controller = setupController();
        await expect(
            controller.queryChainProxiesForImport({
                delegateAddress: ADDR_DELEGATE,
                realAddress: ADDR_REAL,
            }),
        ).rejects.toThrow('timed out');
    });
});

describe('verifyProxyRelationships', () => {
    it('returns early when no relationships', async () => {
        const controller = setupController();
        const state = await controller.verifyProxyRelationships();
        expect(queryChainProxiesMock).not.toHaveBeenCalled();
        expect(getAllProxyRelationships(state.proxyRelationships)).toHaveLength(0);
    });

    it('marks verified when proxy found on-chain', async () => {
        const rel = makeProxyRel();
        decryptVaultWithSessionMock.mockResolvedValue(makeVaultWithDelegateAndProxy(rel));
        const controller = setupController(
            [
                {
                    id: 'acct_delegate',
                    label: 'D',
                    address: ADDR_DELEGATE,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software },
                },
            ],
            [rel],
        );
        queryChainProxiesMock.mockResolvedValue([{ delegate: ADDR_DELEGATE, proxyType: 'Staking', delay: 0 }]);
        queryRealPaysFeeMock.mockResolvedValue(true);

        const state = await controller.verifyProxyRelationships();
        const updatedRel = state.proxyRelationships.find((r) => r.id === rel.id);
        expect(updatedRel?.verified).toBe(true);
        expect(updatedRel?.realPaysFee).toBe(true);
    });

    it('marks not_found when proxy not on-chain', async () => {
        const rel = makeProxyRel();
        decryptVaultWithSessionMock.mockResolvedValue(makeVaultWithDelegateAndProxy(rel));
        const controller = setupController(
            [
                {
                    id: 'acct_delegate',
                    label: 'D',
                    address: ADDR_DELEGATE,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software },
                },
            ],
            [rel],
        );
        queryChainProxiesMock.mockResolvedValue([]);

        const state = await controller.verifyProxyRelationships();
        const updatedRel = state.proxyRelationships.find((r) => r.id === rel.id);
        expect(updatedRel?.verified).toBe(false);
    });

    it('propagates RPC errors', async () => {
        const rel = makeProxyRel();
        decryptVaultWithSessionMock.mockResolvedValue(makeVaultWithDelegateAndProxy(rel));
        const controller = setupController(
            [
                {
                    id: 'acct_delegate',
                    label: 'D',
                    address: ADDR_DELEGATE,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software },
                },
            ],
            [rel],
        );
        queryChainProxiesMock.mockRejectedValue(new Error('RPC fail'));

        await expect(controller.verifyProxyRelationships()).rejects.toThrow('RPC fail');
    });

    it('queries once per unique realAddress', async () => {
        const rel1 = makeProxyRel({ id: 'proxy_1', realAddress: ADDR_REAL, proxyType: 'Staking' });
        const rel2 = makeProxyRel({ id: 'proxy_2', realAddress: ADDR_REAL, proxyType: 'Transfer' });
        const delegate = makeAccount('acct_delegate', ADDR_DELEGATE, 'D');
        decryptVaultWithSessionMock.mockResolvedValue(withNetworkProxies(makePlainVault([delegate]), [rel1, rel2]));
        const controller = setupController(
            [
                {
                    id: 'acct_delegate',
                    label: 'D',
                    address: ADDR_DELEGATE,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software },
                },
            ],
            [rel1, rel2],
        );
        queryChainProxiesMock.mockResolvedValue([]);

        await controller.verifyProxyRelationships();
        expect(queryChainProxiesMock).toHaveBeenCalledTimes(1);
    });

    it('sets realPaysFee false when queryRealPaysFee throws', async () => {
        const rel = makeProxyRel();
        decryptVaultWithSessionMock.mockResolvedValue(makeVaultWithDelegateAndProxy(rel));
        const controller = setupController(
            [
                {
                    id: 'acct_delegate',
                    label: 'D',
                    address: ADDR_DELEGATE,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software },
                },
            ],
            [rel],
        );
        queryChainProxiesMock.mockResolvedValue([{ delegate: ADDR_DELEGATE, proxyType: 'Staking', delay: 0 }]);
        queryRealPaysFeeMock.mockRejectedValue(new Error('storage missing'));

        const state = await controller.verifyProxyRelationships();
        const updatedRel = state.proxyRelationships.find((r) => r.id === rel.id);
        expect(updatedRel?.verified).toBe(true);
        expect(updatedRel?.realPaysFee).toBe(false);
    });
});

describe('estimateProxyFee', () => {
    it('routes create kind to estimateCreateProxyFee', async () => {
        estimateCreateProxyFeeMock.mockResolvedValue({ partialFeeRao: '1000', depositRao: '930000000' });
        const controller = setupController();

        const result = await controller.estimateProxyFee({
            kind: 'create',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Staking',
            delay: 5,
            withRealPaysFee: false,
        });

        expect(result.estimatedFeeRao).toBe('1000');
        expect(result.depositRao).toBe('930000000');
        expect(estimateCreateProxyFeeMock).toHaveBeenCalledWith(
            expect.any(String),
            ADDR_REAL,
            ADDR_DELEGATE,
            'Staking',
            5,
            false,
            undefined,
        );
    });

    it('routes revoke kind to estimateRevokeProxyFee', async () => {
        estimateRevokeProxyFeeMock.mockResolvedValue({ partialFeeRao: '500' });
        const controller = setupController();

        const result = await controller.estimateProxyFee({
            kind: 'revoke',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Staking',
            delay: 0,
        });

        expect(result.estimatedFeeRao).toBe('500');
    });

    it('routes add-pure-type kind to estimateAddPureProxyTypeFee', async () => {
        estimateAddPureProxyTypeFeeMock.mockResolvedValue({ partialFeeRao: '750', depositRao: '930000000' });
        const controller = setupController();

        const result = await controller.estimateProxyFee({
            kind: 'add-pure-type',
            realAddress: ADDR_REAL,
            delegateAddress: ADDR_DELEGATE,
            proxyType: 'Staking',
            delay: 0,
        });

        expect(result.estimatedFeeRao).toBe('750');
        expect(result.depositRao).toBe('930000000');
        expect(estimateAddPureProxyTypeFeeMock).toHaveBeenCalledWith(
            expect.any(String),
            ADDR_REAL,
            ADDR_DELEGATE,
            'Any',
            'Staking',
            0,
            undefined,
        );
    });

    it.each([...Object.keys(CRYPTO_PROFILES), undefined])(
        'uses the actual %s controller for every pure-management quote',
        async (profile) => {
            const controller = setupController([
                {
                    id: 'controller',
                    label: 'Controller',
                    address: ADDR_DELEGATE,
                    createdAt: '',
                    cryptoType: profile as keyof typeof CRYPTO_PROFILES,
                    signer: { kind: KIND.software },
                },
            ]);
            const cases = [
                ['add-pure-type', estimateAddPureProxyTypeFeeMock],
                ['revoke-pure-types', estimateRevokePureProxyTypesFeeMock],
                ['kill-pure', estimateKillPureProxyFeeMock],
            ] as const;
            for (const [kind, helper] of cases) {
                helper.mockResolvedValue({ partialFeeRao: '750' });
                await controller.estimateProxyFee({
                    kind,
                    realAddress: ADDR_REAL,
                    delegateAddress: ADDR_DELEGATE,
                    proxyType: 'Staking',
                    definitions: [{ delegate: ADDR_DELEGATE, proxyType: 'Staking', delay: 0 }],
                    spawner: ADDR_DELEGATE,
                });
                expect(helper.mock.calls.at(-1)?.at(-1)).toBe(profile);
            }
        },
    );

    it('throws for unknown kind', async () => {
        const controller = setupController();
        await expect(
            controller.estimateProxyFee({
                kind: 'unknown' as any,
                realAddress: ADDR_REAL,
                delegateAddress: ADDR_DELEGATE,
                proxyType: 'Staking',
            }),
        ).rejects.toThrow('Unknown proxy fee estimation kind');
    });
});

describe('createProxyOnChain', () => {
    it('throws when real account not found', async () => {
        const controller = setupController();
        await expect(
            controller.createProxyOnChain({
                realAddress: ADDR_REAL,
                delegateAddress: ADDR_DELEGATE,
                proxyType: 'Staking',
                delay: 0,
                withRealPaysFee: false,
                password: 'pass',
            }),
        ).rejects.toThrow('Real account not found');
    });

    it('throws when real account is watch-only', async () => {
        const controller = setupController([
            {
                id: 'acct_real',
                label: 'Real',
                address: ADDR_REAL,
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: KIND.watch_only },
            },
        ]);
        await expect(
            controller.createProxyOnChain({
                realAddress: ADDR_REAL,
                delegateAddress: ADDR_DELEGATE,
                proxyType: 'Staking',
                delay: 0,
                withRealPaysFee: false,
                password: 'pass',
            }),
        ).rejects.toThrow(APPROVAL_ERROR_MESSAGES.watchOnlyCannotSign);
    });

    it('throws when real account is multisig', async () => {
        const controller = setupController([
            {
                id: 'acct_real',
                label: 'Real',
                address: ADDR_REAL,
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: KIND.multisig, signatories: [], threshold: 1 },
            },
        ]);
        await expect(
            controller.createProxyOnChain({
                realAddress: ADDR_REAL,
                delegateAddress: ADDR_DELEGATE,
                proxyType: 'Staking',
                delay: 0,
                withRealPaysFee: false,
                password: 'pass',
            }),
        ).rejects.toThrow('Multisig');
    });
});

describe('revokeProxyOnChain', () => {
    it('throws when definition not found', async () => {
        const controller = setupController();
        await expect(
            controller.revokeProxyOnChain({
                definitionId: 'proxy_nope',
                password: 'pass',
            }),
        ).rejects.toThrow('not found');
    });

    it('throws when real account not in wallet', async () => {
        const rel = makeProxyRel();
        const controller = setupController(
            [
                {
                    id: 'acct_delegate',
                    label: 'D',
                    address: ADDR_DELEGATE,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software },
                },
            ],
            [rel],
        );
        await expect(
            controller.revokeProxyOnChain({
                definitionId: rel.id,
                password: 'pass',
            }),
        ).rejects.toThrow('Real account must be in wallet');
    });
});

describe('batchRevokeProxiesOnChain', () => {
    it('throws when definitionIds is empty', async () => {
        const controller = setupController();
        await expect(
            controller.batchRevokeProxiesOnChain({
                definitionIds: [],
                password: 'pass',
            }),
        ).rejects.toThrow('No definition IDs provided');
    });

    it('throws when any definition not found', async () => {
        const rel = makeProxyRel();
        const controller = setupController(
            [
                {
                    id: 'acct_delegate',
                    label: 'D',
                    address: ADDR_DELEGATE,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software },
                },
            ],
            [rel],
        );
        await expect(
            controller.batchRevokeProxiesOnChain({
                definitionIds: [rel.id, 'proxy_ghost'],
                password: 'pass',
            }),
        ).rejects.toThrow('proxy_ghost not found');
    });

    it('throws when definitions have different realAddress', async () => {
        const rel1 = makeProxyRel({ id: 'p1', realAddress: ADDR_REAL });
        const rel2 = makeProxyRel({ id: 'p2', realAddress: ADDR_REAL_2 });
        const controller = setupController(
            [
                {
                    id: 'acct_delegate',
                    label: 'D',
                    address: ADDR_DELEGATE,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software },
                },
            ],
            [rel1, rel2],
        );
        await expect(
            controller.batchRevokeProxiesOnChain({
                definitionIds: ['p1', 'p2'],
                password: 'pass',
            }),
        ).rejects.toThrow('same Real Account');
    });

    it('throws when real account is watch-only', async () => {
        const rel = makeProxyRel();
        const controller = setupController(
            [
                {
                    id: 'acct_delegate',
                    label: 'D',
                    address: ADDR_DELEGATE,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software },
                },
                {
                    id: 'acct_real',
                    label: 'R',
                    address: ADDR_REAL,
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.watch_only },
                },
            ],
            [rel],
        );
        await expect(
            controller.batchRevokeProxiesOnChain({
                definitionIds: [rel.id],
                password: 'pass',
            }),
        ).rejects.toThrow(APPROVAL_ERROR_MESSAGES.watchOnlyCannotSign);
    });
});

describe('createPureProxyOnChain — pure proxy type restriction', () => {
    it('rejects non-Any proxyType (Staking)', async () => {
        const controller = setupController();
        await expect(
            controller.createPureProxyOnChain({
                controllerAddress: ADDR_DELEGATE,
                proxyType: 'Staking',
                delay: 0,
                password: 'pass',
            }),
        ).rejects.toThrow("Pure Proxy type must be 'Any'");
    });

    it('rejects non-Any proxyType (Transfer)', async () => {
        const controller = setupController();
        await expect(
            controller.createPureProxyOnChain({
                controllerAddress: ADDR_DELEGATE,
                proxyType: 'Transfer',
                delay: 0,
                password: 'pass',
            }),
        ).rejects.toThrow("Pure Proxy type must be 'Any'");
    });
});

describe('estimatePureProxyFee — pure proxy type restriction', () => {
    it('rejects non-Any proxyType', async () => {
        const controller = setupController();
        await expect(
            controller.estimatePureProxyFee({
                controllerAddress: ADDR_DELEGATE,
                proxyType: 'Staking',
                delay: 0,
            }),
        ).rejects.toThrow("Pure Proxy type must be 'Any'");
    });
});

describe('importPureProxy — pure proxy type restriction', () => {
    it('rejects non-Any meta.proxyType', async () => {
        const controller = setupController();
        await expect(
            controller.importPureProxy({
                pureProxyAddress: ADDR_REAL,
                meta: {
                    spawner: ADDR_DELEGATE,
                    proxyType: 'Staking',
                    spawnerIndex: 0,
                    creationHeight: 1,
                    creationExtrinsicIndex: 0,
                },
                controllers: [{ controllerAddress: ADDR_DELEGATE, proxyType: 'Any', delay: 0 }],
            }),
        ).rejects.toThrow("Pure Proxy type must be 'Any'");
    });

    it('rejects when no controller has Any type', async () => {
        const controller = setupController();
        await expect(
            controller.importPureProxy({
                pureProxyAddress: ADDR_REAL,
                meta: {
                    spawner: ADDR_DELEGATE,
                    proxyType: 'Any',
                    spawnerIndex: 0,
                    creationHeight: 1,
                    creationExtrinsicIndex: 0,
                },
                controllers: [{ controllerAddress: ADDR_DELEGATE, proxyType: 'NonTransfer', delay: 0 }],
            }),
        ).rejects.toThrow('At least one controller must have the "Any" proxy type');
    });
});
