import type {
    NetworkScopedData,
    PendingAnnouncement,
    PendingOperation,
    ProxyRelationship,
    PureProxyMetaEntry,
    VaultAccount,
    VaultPlaintext,
} from '../shared/types';
import { KIND } from '../shared/types';
import { DEFAULT_CRYPTO_TYPE, DEFAULT_NETWORK } from '../shared/constants';

let counter = 0;
function nextId(): string {
    return `test-${++counter}`;
}

export function makeVault(overrides?: Partial<VaultPlaintext>): VaultPlaintext {
    return {
        version: 1,
        updatedAt: '2025-01-01T00:00:00.000Z',
        settings: { autoLockMinutes: 15, network: { ...DEFAULT_NETWORK } },
        accounts: [],
        permissions: {},
        networkData: {},
        ...overrides,
    };
}

export function makeAccount(overrides?: Partial<VaultAccount>): VaultAccount {
    return {
        id: nextId(),
        label: 'Test Account',
        address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
        createdAt: '2025-01-01T00:00:00.000Z',
        cryptoType: DEFAULT_CRYPTO_TYPE,
        signer: {
            kind: KIND.software,
            mnemonic: 'bottom drive obey lake curtain smoke basket hold race lonely fit walk',
        },
        ...overrides,
    };
}

export function makeProxyRelationship(overrides?: Partial<ProxyRelationship>): ProxyRelationship {
    return {
        id: nextId(),
        kind: KIND.proxy,
        delegateAddress: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
        realAddress: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
        proxyType: 'Any',
        delay: 0,
        createdAt: '2025-01-01T00:00:00.000Z',
        realPaysFee: false,
        ...overrides,
    };
}

export function makeNetworkData(overrides?: Partial<NetworkScopedData>): NetworkScopedData {
    return {
        proxyRelationships: [],
        pendingAnnouncements: [],
        pendingOperations: [],
        pureProxyMetas: [],
        ...overrides,
    };
}

export function makePendingAnnouncement(overrides?: Partial<PendingAnnouncement>): PendingAnnouncement {
    return {
        id: nextId(),
        callHash: '0xabc123',
        callDataHex: '0xdef456',
        description: 'Test announcement',
        announcedAtBlock: 100,
        delay: 5,
        realAddress: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
        delegateAddress: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
        proxyType: 'Any',
        status: 'pending',
        createdAt: '2025-01-01T00:00:00.000Z',
        ...overrides,
    };
}

export function makePureProxyMetaEntry(overrides?: Partial<PureProxyMetaEntry>): PureProxyMetaEntry {
    return {
        address: '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy',
        spawner: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
        proxyType: 'Any',
        spawnerIndex: 0,
        creationHeight: 1000,
        creationExtrinsicIndex: 0,
        ...overrides,
    };
}

export function makePendingOperation(overrides?: Partial<PendingOperation>): PendingOperation {
    return {
        id: nextId(),
        kind: KIND.pure_proxy_setup,
        data: {
            multisigAddress: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
            pureAddress: '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy',
            meta: {
                spawner: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
                proxyType: 'Any',
                spawnerIndex: 0,
                creationHeight: 1000,
                creationExtrinsicIndex: 0,
            },
            proxyType: 'Any',
            delay: 0,
            controllerAddress: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
        },
        createdAt: '2025-01-01T00:00:00.000Z',
        ...overrides,
    };
}
