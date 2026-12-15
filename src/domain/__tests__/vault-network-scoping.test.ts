/**
 * Unit tests for vault network-scoping helpers and integration tests for hash-based routing.
 */
import { describe, it, expect } from 'vitest';
import {
    getNetworkData,
    withNetworkData,
    getNetworkDataForHash,
    withNetworkDataForHash,
    withGenesisHash,
    addPureProxyAccount,
    addMultisigAccountToVault,
    normalizeVaultForBackup,
    withRestorableNetwork,
    EMPTY_NETWORK_DATA,
} from '../vault';
import { addProxyRelationship } from '../proxy';
import { KIND, type VaultPlaintext, type PureProxyMeta } from '../../shared/types';
import { FINNEY_GENESIS_HASH, TESTNET_GENESIS_HASH, DEFAULT_NETWORK, NETWORK_PRESETS } from '../../shared/constants';

const HASH_A = '0xAAAA';
const HASH_B = '0xBBBB';

const PURE_ADDR = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';

const sampleMeta: PureProxyMeta = {
    spawner: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
    proxyType: 'Any',
    spawnerIndex: 0,
    creationHeight: 100,
    creationExtrinsicIndex: 1,
};

function makeVault(genesisHash: string): VaultPlaintext {
    const base: VaultPlaintext = {
        version: 1,
        updatedAt: '2026-01-01T00:00:00Z',
        settings: {
            autoLockMinutes: 5,
            network: { name: 'Test', rpcEndpoint: 'wss://test', genesisHash, chainId: 'test' },
        },
        accounts: [],
        permissions: {},
        networkData: {},
    };
    return addMultisigAccountToVault(base, [`0x${'11'.repeat(32)}`, `0x${'22'.repeat(32)}`], 2, 'Multisig');
}

describe('getNetworkDataForHash', () => {
    it('returns data for existing hash', () => {
        let vault = makeVault(HASH_A);
        vault = withNetworkDataForHash(vault, HASH_A, (nd) => ({
            ...nd,
            multisigCallDataCache: { key1: 'val1' },
        }));
        const nd = getNetworkDataForHash(vault, HASH_A);
        expect(nd.multisigCallDataCache).toEqual({ key1: 'val1' });
    });

    it('returns EMPTY_NETWORK_DATA for missing hash', () => {
        const vault = makeVault(HASH_A);
        const nd = getNetworkDataForHash(vault, HASH_B);
        expect(nd).toBe(EMPTY_NETWORK_DATA);
    });
});

describe('withNetworkDataForHash', () => {
    it('writes data to specified hash without affecting other hashes', () => {
        let vault = makeVault(HASH_A);
        vault = withNetworkDataForHash(vault, HASH_B, (nd) => ({
            ...nd,
            multisigCallDataCache: { key1: 'val1' },
        }));
        expect(getNetworkDataForHash(vault, HASH_B).multisigCallDataCache).toEqual({ key1: 'val1' });
        expect(getNetworkDataForHash(vault, HASH_A).multisigCallDataCache).toEqual({});
    });

    it('does not mutate original vault', () => {
        const vault = makeVault(HASH_A);
        const updated = withNetworkDataForHash(vault, HASH_A, (nd) => ({
            ...nd,
            multisigCallDataCache: { key1: 'val1' },
        }));
        expect(vault.networkData[HASH_A]).toBeUndefined();
        expect(updated.networkData[HASH_A].multisigCallDataCache).toEqual({ key1: 'val1' });
    });
});

describe('withGenesisHash', () => {
    it('returns same vault if hash unchanged', () => {
        const vault = makeVault(HASH_A);
        const result = withGenesisHash(vault, HASH_A);
        expect(result).toBe(vault);
    });

    it('creates copy with new genesisHash', () => {
        const vault = makeVault(HASH_A);
        const result = withGenesisHash(vault, HASH_B);
        expect(result.settings.network.genesisHash).toBe(HASH_B);
        expect(vault.settings.network.genesisHash).toBe(HASH_A);
    });

    it('preserves other network settings', () => {
        const vault = makeVault(HASH_A);
        const result = withGenesisHash(vault, HASH_B);
        expect(result.settings.network.name).toBe('Test');
        expect(result.settings.network.rpcEndpoint).toBe('wss://test');
        expect(result.settings.network.chainId).toBe('test');
    });
});

describe('getNetworkData / withNetworkData delegation', () => {
    it('getNetworkData reads from current genesisHash', () => {
        let vault = makeVault(HASH_A);
        vault = withNetworkDataForHash(vault, HASH_A, (nd) => ({
            ...nd,
            multisigCallDataCache: { delegated: 'yes' },
        }));
        expect(getNetworkData(vault).multisigCallDataCache).toEqual({ delegated: 'yes' });
    });

    it('withNetworkData writes to current genesisHash', () => {
        let vault = makeVault(HASH_A);
        vault = withNetworkData(vault, (nd) => ({
            ...nd,
            multisigCallDataCache: { delegated: 'yes' },
        }));
        expect(getNetworkDataForHash(vault, HASH_A).multisigCallDataCache).toEqual({ delegated: 'yes' });
    });
});

describe('withGenesisHash routing integration', () => {
    it('addPureProxyAccount writes pureProxyMetas to swapped hash', () => {
        let vault = makeVault(HASH_A);
        vault = withGenesisHash(vault, HASH_B);
        vault = addPureProxyAccount(vault, PURE_ADDR, sampleMeta, 'Pure').vault;
        vault = withGenesisHash(vault, HASH_A);

        expect(getNetworkDataForHash(vault, HASH_B).pureProxyMetas).toHaveLength(1);
        expect(getNetworkDataForHash(vault, HASH_B).pureProxyMetas[0].spawner).toBe(sampleMeta.spawner);
        expect(getNetworkDataForHash(vault, HASH_A)).toBe(EMPTY_NETWORK_DATA);
    });

    it('addProxyRelationship writes to swapped hash', () => {
        let vault = makeVault(HASH_A);
        const multisigAddr = vault.accounts[0].address;
        vault = addPureProxyAccount(vault, PURE_ADDR, sampleMeta, 'Pure').vault;
        vault = withGenesisHash(vault, HASH_B);
        vault = addProxyRelationship(vault, {
            kind: KIND.pure_proxy,
            delegateAddress: multisigAddr,
            realAddress: PURE_ADDR,
            proxyType: 'Any',
            delay: 0,
            realPaysFee: false,
            skipCapabilityCheck: true,
        });
        vault = withGenesisHash(vault, HASH_A);

        expect(getNetworkDataForHash(vault, HASH_B).proxyRelationships).toHaveLength(1);
        expect(getNetworkDataForHash(vault, HASH_A).proxyRelationships).toHaveLength(0);
    });

    it('swap-restore preserves data in both hashes', () => {
        let vault = makeVault(HASH_A);
        vault = withNetworkData(vault, (nd) => ({
            ...nd,
            multisigCallDataCache: { existing: 'data' },
        }));
        vault = withGenesisHash(vault, HASH_B);
        vault = withNetworkData(vault, (nd) => ({
            ...nd,
            multisigCallDataCache: { imported: 'data' },
        }));
        vault = withGenesisHash(vault, HASH_A);

        expect(getNetworkDataForHash(vault, HASH_A).multisigCallDataCache).toEqual({ existing: 'data' });
        expect(getNetworkDataForHash(vault, HASH_B).multisigCallDataCache).toEqual({ imported: 'data' });
    });
});

describe('normalizeVaultForBackup', () => {
    it('keeps Finney and Testnet network data, drops custom', () => {
        let vault = makeVault(FINNEY_GENESIS_HASH);
        vault = withNetworkData(vault, (nd) => ({ ...nd, multisigCallDataCache: { finney: 'keep' } }));
        vault = withNetworkDataForHash(vault, TESTNET_GENESIS_HASH, (nd) => ({
            ...nd,
            multisigCallDataCache: { testnet: 'keep' },
        }));
        vault = withNetworkDataForHash(vault, HASH_B, (nd) => ({ ...nd, multisigCallDataCache: { custom: 'drop' } }));

        const result = normalizeVaultForBackup(vault);

        expect(Object.keys(result.networkData).sort()).toEqual([FINNEY_GENESIS_HASH, TESTNET_GENESIS_HASH].sort());
        expect(result.networkData[FINNEY_GENESIS_HASH].multisigCallDataCache).toEqual({ finney: 'keep' });
        expect(result.networkData[TESTNET_GENESIS_HASH].multisigCallDataCache).toEqual({ testnet: 'keep' });
    });

    it('preserves the active network when it is Finney', () => {
        const vault = makeVault(FINNEY_GENESIS_HASH);
        const result = normalizeVaultForBackup(vault);
        expect(result.settings.network.genesisHash).toBe(FINNEY_GENESIS_HASH);
        expect(result.settings.network).toBe(vault.settings.network);
    });

    it('preserves the active network when it is Testnet', () => {
        const vault = makeVault(TESTNET_GENESIS_HASH);
        const result = normalizeVaultForBackup(vault);
        expect(result.settings.network.genesisHash).toBe(TESTNET_GENESIS_HASH);
        expect(result.settings.network).toBe(vault.settings.network);
    });

    it('resets the network to default Finney when the active network is custom', () => {
        const vault = makeVault(HASH_A);
        const result = normalizeVaultForBackup(vault);
        expect(result.settings.network).toEqual(DEFAULT_NETWORK);
        expect(result.networkData).toEqual({});
    });

    it('preserves accounts and permissions', () => {
        const vault = makeVault(FINNEY_GENESIS_HASH);
        const result = normalizeVaultForBackup(vault);
        expect(result.accounts).toBe(vault.accounts);
        expect(result.permissions).toBe(vault.permissions);
    });

    it('does not mutate the original vault', () => {
        let vault = makeVault(HASH_A);
        vault = withNetworkDataForHash(vault, HASH_A, (nd) => ({ ...nd, multisigCallDataCache: { custom: 'drop' } }));
        normalizeVaultForBackup(vault);
        expect(vault.networkData[HASH_A].multisigCallDataCache).toEqual({ custom: 'drop' });
        expect(vault.settings.network.genesisHash).toBe(HASH_A);
    });
});

describe('withRestorableNetwork', () => {
    const latentLite = {
        name: 'Latent',
        rpcEndpoint: 'wss://lite.sub.latent.to:443',
        genesisHash: FINNEY_GENESIS_HASH,
        chainId: 'bittensor-finney',
    };

    function withNetwork(
        vault: VaultPlaintext,
        network: VaultPlaintext['settings']['network'],
        developerMode?: boolean,
    ) {
        return { ...vault, settings: { ...vault.settings, network, developerMode } };
    }

    it("moves a TAOApp backup off Latent's retired node while Developer Mode is off", () => {
        const vault = withNetwork(makeVault(FINNEY_GENESIS_HASH), latentLite);
        const result = withRestorableNetwork(vault);
        expect(result.settings.network).toEqual(DEFAULT_NETWORK);
        expect(result.accounts).toBe(vault.accounts);
        expect(result.permissions).toBe(vault.permissions);
    });

    it('keeps a preset node', () => {
        const kusanagi = NETWORK_PRESETS.find((p) => p.id === 'archive-kusanagi')!;
        const vault = withNetwork(makeVault(FINNEY_GENESIS_HASH), {
            ...DEFAULT_NETWORK,
            name: kusanagi.label,
            rpcEndpoint: kusanagi.rpcEndpoint,
        });
        expect(withRestorableNetwork(vault)).toBe(vault);
    });

    it('keeps a custom node while Developer Mode is on', () => {
        const vault = withNetwork(makeVault(FINNEY_GENESIS_HASH), latentLite, true);
        expect(withRestorableNetwork(vault)).toBe(vault);
    });
});
