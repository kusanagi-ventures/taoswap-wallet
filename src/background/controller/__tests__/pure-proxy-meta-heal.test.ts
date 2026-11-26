/**
 * Unit tests for pure-proxy metadata validation and self-healing
 * (isPureProxyMetaUsable / ensureUsablePureProxyMeta in controller/proxy.ts).
 *
 * Records written by the pre-PAPI event parser stored proxyType "undefined"
 * and spawnerIndex NaN (serialized to null). The heal path re-reads the
 * PureCreated event from the creation block and repairs the vault entry.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PureProxyMeta, VaultPlaintext } from '../../../shared/types';
import { KIND } from '../../../shared/types';
import { DEFAULT_NETWORK } from '../../../shared/constants';

const fetchPureCreatedEventAtBlockMock = vi.fn();

vi.mock('../../proxy-chain', () => ({
    fetchPureCreatedEventAtBlock: (...args: unknown[]) => fetchPureCreatedEventAtBlockMock(...args),
    parsePureCreatedEvent: vi.fn(),
    derivePureProxyAddress: vi.fn(),
    buildProxyCallDataOrAnnounce: vi.fn(),
    queryChainProxies: vi.fn(),
    queryRealPaysFee: vi.fn(),
    estimateProxyTransferFee: vi.fn(),
    estimateCreateProxyFee: vi.fn(),
    estimateRevokeProxyFee: vi.fn(),
    estimateBatchRevokeProxyFee: vi.fn(),
    estimateCreatePureProxyFee: vi.fn(),
    estimateAddPureProxyTypeFee: vi.fn(),
    estimateRevokePureProxyTypesFee: vi.fn(),
    estimateKillPureProxyFee: vi.fn(),
}));

vi.mock('../../chain', () => ({
    getChainHandle: vi.fn(),
    PALLETS: {},
    CALLS: { Proxy: {} },
}));

vi.mock('../../proxy-filter', () => ({
    getProxyFilterData: vi.fn(),
}));

vi.mock('../../signing/engine-papi', () => ({
    signAndSendExtrinsic: vi.fn(),
}));

vi.mock('../tx-ops', () => ({
    buildProgressCallback: vi.fn(() => vi.fn()),
}));

vi.mock('../extrinsic', () => ({
    persistAnnouncementAfterSend: vi.fn(),
}));

import { isPureProxyMetaUsable, ensureUsablePureProxyMeta, type ProxyControllerContext } from '../proxy';

const PURE_ADDRESS = '5PureProxyAddress';
const RPC_ENDPOINT = 'wss://test';

const VALID_META: PureProxyMeta = {
    spawner: '5SpawnerAddress',
    proxyType: 'Any',
    spawnerIndex: 0,
    creationHeight: 7_654_321,
    creationExtrinsicIndex: 4,
};

/** Meta corrupted by the pre-PAPI parser: NaN spawnerIndex round-trips vault JSON as null. */
const CORRUPTED_META = {
    ...VALID_META,
    proxyType: 'undefined',
    spawnerIndex: null,
} as unknown as PureProxyMeta;

function makeVault(): VaultPlaintext {
    return {
        version: 1,
        updatedAt: '2026-01-01T00:00:00.000Z',
        settings: { autoLockMinutes: 15, network: { ...DEFAULT_NETWORK } },
        accounts: [
            {
                id: 'acct_pure',
                label: 'Pure Proxy',
                address: PURE_ADDRESS,
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: KIND.pure_proxy },
            },
        ],
        permissions: {},
        networkData: {
            [DEFAULT_NETWORK.genesisHash]: {
                proxyRelationships: [],
                pendingAnnouncements: [],
                pendingOperations: [],
                pureProxyMetas: [{ ...CORRUPTED_META, address: PURE_ADDRESS }],
            },
        },
    } as unknown as VaultPlaintext;
}

function makeCtx(vault: VaultPlaintext) {
    let persisted: VaultPlaintext | null = null;
    const ctx = {
        vault: {
            patchAndPersistVault: vi.fn(async (fn: (v: VaultPlaintext) => { patched: VaultPlaintext }) => {
                persisted = fn(vault).patched;
            }),
            buildUnlockedMemory: vi.fn(),
        },
    } as unknown as ProxyControllerContext;
    return { ctx, getPersisted: () => persisted };
}

beforeEach(() => {
    fetchPureCreatedEventAtBlockMock.mockReset();
});

describe('isPureProxyMetaUsable', () => {
    it('accepts intact metadata (spawnerIndex 0 is valid)', () => {
        expect(isPureProxyMetaUsable(VALID_META)).toBe(true);
    });

    it('rejects a null spawnerIndex (NaN after vault JSON round-trip)', () => {
        expect(isPureProxyMetaUsable(CORRUPTED_META)).toBe(false);
    });

    it('rejects a NaN spawnerIndex (in-memory corrupted record)', () => {
        expect(isPureProxyMetaUsable({ ...VALID_META, spawnerIndex: NaN })).toBe(false);
    });

    it('rejects an empty proxyType', () => {
        expect(isPureProxyMetaUsable({ ...VALID_META, proxyType: '' })).toBe(false);
    });
});

describe('ensureUsablePureProxyMeta', () => {
    it('returns usable metadata as-is without touching the chain or the vault', async () => {
        const { ctx } = makeCtx(makeVault());
        const result = await ensureUsablePureProxyMeta(ctx, PURE_ADDRESS, VALID_META, RPC_ENDPOINT);
        expect(result).toBe(VALID_META);
        expect(fetchPureCreatedEventAtBlockMock).not.toHaveBeenCalled();
        expect(ctx.vault.patchAndPersistVault).not.toHaveBeenCalled();
    });

    it('heals corrupted metadata from the creation-block event and persists it', async () => {
        fetchPureCreatedEventAtBlockMock.mockResolvedValue({
            pure: PURE_ADDRESS,
            who: '5SpawnerAddress',
            proxyType: 'Any',
            disambiguationIndex: 0,
            extrinsicIndex: 4,
        });
        const { ctx, getPersisted } = makeCtx(makeVault());

        const healed = await ensureUsablePureProxyMeta(ctx, PURE_ADDRESS, CORRUPTED_META, RPC_ENDPOINT);

        expect(fetchPureCreatedEventAtBlockMock).toHaveBeenCalledWith(
            RPC_ENDPOINT,
            VALID_META.creationHeight,
            PURE_ADDRESS,
        );
        expect(healed).toEqual(VALID_META);

        const persisted = getPersisted();
        expect(persisted).not.toBeNull();
        const metas = persisted!.networkData[DEFAULT_NETWORK.genesisHash].pureProxyMetas;
        expect(metas).toEqual([{ ...VALID_META, address: PURE_ADDRESS }]);
    });

    it('throws when the creation block is unknown (creationHeight 0)', async () => {
        const { ctx } = makeCtx(makeVault());
        const meta = { ...CORRUPTED_META, creationHeight: 0 };
        await expect(ensureUsablePureProxyMeta(ctx, PURE_ADDRESS, meta, RPC_ENDPOINT)).rejects.toThrow(
            /creation block is unknown/,
        );
        expect(fetchPureCreatedEventAtBlockMock).not.toHaveBeenCalled();
    });

    it('throws when the creation block has no matching PureCreated event', async () => {
        fetchPureCreatedEventAtBlockMock.mockResolvedValue(null);
        const { ctx } = makeCtx(makeVault());
        await expect(ensureUsablePureProxyMeta(ctx, PURE_ADDRESS, CORRUPTED_META, RPC_ENDPOINT)).rejects.toThrow(
            /could not be recovered/,
        );
    });

    it('returns healed metadata even when vault persistence fails (best-effort)', async () => {
        fetchPureCreatedEventAtBlockMock.mockResolvedValue({
            pure: PURE_ADDRESS,
            who: '5SpawnerAddress',
            proxyType: 'Any',
            disambiguationIndex: 0,
            extrinsicIndex: 4,
        });
        const ctx = {
            vault: {
                patchAndPersistVault: vi.fn(async () => {
                    throw new Error('persist failed');
                }),
                buildUnlockedMemory: vi.fn(),
            },
        } as unknown as ProxyControllerContext;

        const healed = await ensureUsablePureProxyMeta(ctx, PURE_ADDRESS, CORRUPTED_META, RPC_ENDPOINT);
        expect(healed).toEqual(VALID_META);
    });
});
