/**
 * Controller-level tests for importMultisigSetup network scoping via genesisHash.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DEFAULT_STAKING_PREFERENCES } from '../../../shared/staking-preferences';
import { KIND, type VaultPlaintext, type PopupState, type PureProxyMeta } from '../../../shared/types';
import { getNetworkDataForHash, EMPTY_NETWORK_DATA, deriveMultisigAddress } from '../../../domain/vault';
import { importMultisigSetup } from '../multisig';
import type { ControllerContext } from '../context';
import type { DecryptedMultisigSetup } from '../../multisig-sharing';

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
vi.mock('../../../platform/alarms', () => ({ scheduleAlarm: vi.fn(), clearAlarm: vi.fn() }));
vi.mock('../../../platform/windows', () => ({
    openApprovalWindow: vi.fn(),
    focusApprovalWindow: vi.fn(),
    closeApprovalWindow: vi.fn(),
}));
vi.mock('../../../platform/storage', () => ({
    getLocalStorageValue: vi.fn(async () => null),
    setLocalStorageValue: vi.fn(async () => undefined),
    removeLocalStorageValue: vi.fn(async () => undefined),
    getSessionStorageValue: vi.fn(async () => null),
    setSessionStorageValue: vi.fn(async () => undefined),
    setSessionStorageValues: vi.fn(async () => undefined),
    clearSessionStorage: vi.fn(async () => undefined),
}));

vi.mock('../../multisig-sharing', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return { ...actual, decryptMultisigSetup: vi.fn() };
});

vi.mock('../../chain', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    getChainHandle: vi.fn(async () => ({})),
}));
vi.mock('../../proxy-filter', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    getProxyFilterData: vi.fn(),
    getProxyTypeIndex: () => 0,
}));

import { decryptMultisigSetup } from '../../multisig-sharing';
import { derivePureProxyAddress } from '../../proxy-chain';

const SIGNER_A = `0x${'11'.repeat(32)}`;
const SIGNER_B = `0x${'22'.repeat(32)}`;
const MULTISIG_ADDR = deriveMultisigAddress([SIGNER_A, SIGNER_B], 2);
const CURRENT_HASH = '0xCURRENT';
const TARGET_HASH = '0xTARGET';

const sampleMeta: PureProxyMeta = {
    spawner: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
    proxyType: 'Any',
    spawnerIndex: 0,
    creationHeight: 100,
    creationExtrinsicIndex: 1,
};

const PURE_ADDR = derivePureProxyAddress(sampleMeta.spawner, 'Any', 0, 100, 1);
/** An ordinary account a co-signatory shares under the terms of a pure proxy. */
const NOT_PURE = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';

function createMockContext(genesisHash: string): {
    ctx: ControllerContext;
    getVault: () => VaultPlaintext;
} {
    let vault: VaultPlaintext = {
        version: 1,
        updatedAt: '2026-01-01T00:00:00Z',
        settings: {
            autoLockMinutes: 5,
            network: { name: 'Current Net', rpcEndpoint: 'wss://current', genesisHash, chainId: 'current' },
        },
        accounts: [
            {
                id: 'signer_a',
                label: 'Signer A',
                address: SIGNER_A,
                createdAt: '2026-01-01T00:00:00Z',
                signer: { kind: KIND.software, mnemonic: 'test' },
            },
        ],
        permissions: {},
        networkData: {},
    };

    const unlockedState = {
        ...vault,
        proxyRelationships: [],
        pendingAnnouncements: [],
        pendingOperations: [],
        pureProxyMetas: [],
        multisigCallDataCache: {} as Record<string, string>,
        announcementCallDataCache: {} as Record<string, string>,
    };

    const mockVault = {
        requireUnlockedState: () => unlockedState,
        unlockedState,
        patchAndPersistVault: vi.fn(async (fn: (v: VaultPlaintext) => { patched: VaultPlaintext; result: unknown }) => {
            const { patched, result } = fn(vault);
            vault = patched;
            return result;
        }),
        buildUnlockedMemory: vi.fn(),
    };

    const popupState: PopupState = {
        hasVault: true,
        isLocked: false,
        accounts: [],
        network: { name: 'Current Net', rpcEndpoint: 'wss://current', genesisHash, chainId: 'current' },
        autoLockMinutes: 5,
        blockTimeSeconds: 12,
        permissions: [],
        pendingRequests: [],
        developerMode: false,
        devModeAutoDisableHours: 0,
        devModeEnabledAt: null,
        devModeExpiredNotice: false,
        verboseLogging: false,
        showTxCountdown: false,
        passkeyEnabled: false,
        enabledDevAccounts: [],
        proxyRelationships: [],
        pendingAnnouncements: [],
        pureProxyMetas: [],
        taoPriceInFiat: null,
        fiatCurrency: 'usd',
        stakingPreferences: DEFAULT_STAKING_PREFERENCES,
        minStakeRao: null,
    };

    const ctx = {
        vault: mockVault,
        permissionCoordinator: {
            patchVaultAndRefreshProjection: mockVault.patchAndPersistVault,
        },
        requireInitialized: vi.fn(),
        getPopupState: vi.fn(() => popupState),
    } as unknown as ControllerContext;

    return { ctx, getVault: () => vault };
}

function mockDecrypt(overrides: Partial<DecryptedMultisigSetup> = {}) {
    const base: DecryptedMultisigSetup = {
        version: 1,
        signatories: [SIGNER_A, SIGNER_B],
        threshold: 2,
        multisigAddress: MULTISIG_ADDR,
        label: 'Test MS',
        linkedPureProxies: [
            {
                address: PURE_ADDR,
                label: 'Pure',
                meta: sampleMeta,
                proxyType: 'Any',
                delay: 0,
            },
        ],
        ...overrides,
    };
    (decryptMultisigSetup as ReturnType<typeof vi.fn>).mockResolvedValue(base);
    return base;
}

describe('importMultisigSetup network scoping', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('routes pure proxy data to TARGET network when genesisHash differs', async () => {
        const { ctx, getVault } = createMockContext(CURRENT_HASH);
        mockDecrypt({ genesisHash: TARGET_HASH, networkName: 'Target Net' });

        await importMultisigSetup(ctx, {
            encryptedData: 'taomsig:v1:mock:data',
            passphrase: 'testpass',
        });

        const vault = getVault();
        expect(getNetworkDataForHash(vault, TARGET_HASH).pureProxyMetas).toHaveLength(1);
        expect(getNetworkDataForHash(vault, CURRENT_HASH)).toBe(EMPTY_NETWORK_DATA);
    });

    it('routes pure proxy data to CURRENT network when genesisHash matches', async () => {
        const { ctx, getVault } = createMockContext(CURRENT_HASH);
        mockDecrypt({ genesisHash: CURRENT_HASH });

        await importMultisigSetup(ctx, {
            encryptedData: 'taomsig:v1:mock:data',
            passphrase: 'testpass',
        });

        const vault = getVault();
        expect(getNetworkDataForHash(vault, CURRENT_HASH).pureProxyMetas).toHaveLength(1);
    });

    it('falls back to CURRENT network when genesisHash absent', async () => {
        const { ctx, getVault } = createMockContext(CURRENT_HASH);
        mockDecrypt({ genesisHash: undefined });

        await importMultisigSetup(ctx, {
            encryptedData: 'taomsig:v1:mock:data',
            passphrase: 'testpass',
        });

        const vault = getVault();
        expect(getNetworkDataForHash(vault, CURRENT_HASH).pureProxyMetas).toHaveLength(1);
    });

    it('takes a shared pure proxy only when its creation makes its address, and names the others', async () => {
        const shared = { label: 'Treasury', proxyType: 'Any', delay: 0 };
        const corrupted = { ...sampleMeta, spawnerIndex: null as unknown as number, spawner: 'x' };
        for (const known of [false, true]) {
            const { ctx, getVault } = createMockContext(CURRENT_HASH);
            if (known) {
                const signer = { kind: KIND.multisig, signatories: [SIGNER_A, SIGNER_B], threshold: 2 };
                (ctx.vault.requireUnlockedState().accounts as unknown[]).push({ address: MULTISIG_ADDR, signer });
            }
            mockDecrypt({
                genesisHash: CURRENT_HASH,
                linkedPureProxies: [
                    { ...shared, address: NOT_PURE, meta: sampleMeta },
                    { ...shared, address: PURE_ADDR, meta: sampleMeta },
                    { ...shared, address: SIGNER_B, meta: corrupted },
                ],
            });

            const result = await importMultisigSetup(ctx, { encryptedData: 'taomsig:v1:mock:data', passphrase: 'x' });

            expect(result.leftOut).toEqual([NOT_PURE, SIGNER_B]);
            const pures = getVault().accounts.filter((a) => a.signer.kind === KIND.pure_proxy);
            expect(pures.map((a) => a.address)).toEqual([PURE_ADDR]);
        }
    });

    it('returns importedForNetwork when networks differ', async () => {
        const { ctx } = createMockContext(CURRENT_HASH);
        mockDecrypt({ genesisHash: TARGET_HASH, networkName: 'Target Net', linkedPureProxies: undefined });

        const result = await importMultisigSetup(ctx, {
            encryptedData: 'taomsig:v1:mock:data',
            passphrase: 'testpass',
        });

        expect(result.importedForNetwork).toBe('Target Net');
    });

    it('returns undefined importedForNetwork when networks match', async () => {
        const { ctx } = createMockContext(CURRENT_HASH);
        mockDecrypt({ genesisHash: CURRENT_HASH, linkedPureProxies: undefined });

        const result = await importMultisigSetup(ctx, {
            encryptedData: 'taomsig:v1:mock:data',
            passphrase: 'testpass',
        });

        expect(result.importedForNetwork).toBeUndefined();
    });

    it('returns undefined importedForNetwork when genesisHash absent', async () => {
        const { ctx } = createMockContext(CURRENT_HASH);
        mockDecrypt({ genesisHash: undefined, linkedPureProxies: undefined });

        const result = await importMultisigSetup(ctx, {
            encryptedData: 'taomsig:v1:mock:data',
            passphrase: 'testpass',
        });

        expect(result.importedForNetwork).toBeUndefined();
    });

    it('routes pendingCallData to target network', async () => {
        const { ctx, getVault } = createMockContext(CURRENT_HASH);
        mockDecrypt({
            genesisHash: TARGET_HASH,
            linkedPureProxies: undefined,
            pendingCallData: { '0xCallHash1': '0xCallData1' },
        });

        await importMultisigSetup(ctx, {
            encryptedData: 'taomsig:v1:mock:data',
            passphrase: 'testpass',
        });

        const vault = getVault();
        const targetNd = getNetworkDataForHash(vault, TARGET_HASH);
        expect(Object.keys(targetNd.multisigCallDataCache ?? {}).length).toBeGreaterThan(0);
        expect(getNetworkDataForHash(vault, CURRENT_HASH)).toBe(EMPTY_NETWORK_DATA);
    });

    it('routes pendingAnnouncements to target network', async () => {
        const { ctx, getVault } = createMockContext(CURRENT_HASH);
        mockDecrypt({
            genesisHash: TARGET_HASH,
            linkedPureProxies: undefined,
            pendingAnnouncements: {
                [SIGNER_A]: [
                    {
                        id: 'ann_1',
                        delegateAddress: SIGNER_A,
                        realAddress: PURE_ADDR,
                        callHash: '0xABC',
                        callDataHex: '0x00',
                        description: 'Test announcement',
                        announcedAtBlock: 100,
                        delay: 0,
                        proxyType: 'Any',
                        status: 'pending' as const,
                        createdAt: '2026-01-01T00:00:00Z',
                    },
                ],
            },
        });

        await importMultisigSetup(ctx, {
            encryptedData: 'taomsig:v1:mock:data',
            passphrase: 'testpass',
        });

        const vault = getVault();
        expect(getNetworkDataForHash(vault, TARGET_HASH).pendingAnnouncements).toHaveLength(1);
        expect(getNetworkDataForHash(vault, CURRENT_HASH)).toBe(EMPTY_NETWORK_DATA);
    });
});
