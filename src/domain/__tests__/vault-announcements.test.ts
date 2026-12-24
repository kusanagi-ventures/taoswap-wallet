/**
 * Unit tests for pending announcement vault helpers (vault-announcements).
 */
import { describe, expect, it } from 'vitest';
import { KIND, type PendingAnnouncement, type VaultPlaintext } from '../../shared/types';
import {
    addPendingAnnouncement,
    assertNoDuplicateAnnouncement,
    getNetworkData,
    removePendingAnnouncement,
    updateAnnouncementStatus,
    EMPTY_NETWORK_DATA,
} from '../vault';

const FINNEY_GH = '0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03';

function baseVault(accounts: VaultPlaintext['accounts']): VaultPlaintext {
    return {
        version: 1,
        updatedAt: '2026-01-01T00:00:00.000Z',
        settings: {
            autoLockMinutes: 15,
            network: {
                name: 'Bittensor Finney',
                rpcEndpoint: 'wss://lite.sub.latent.to:443',
                genesisHash: FINNEY_GH,
                chainId: 'bittensor-finney',
            },
        },
        accounts,
        permissions: {},
        networkData: {},
    };
}

function makeAnnouncement(overrides: Partial<PendingAnnouncement> = {}): PendingAnnouncement {
    return {
        id: 'ann_1',
        callHash: '0xabc',
        callDataHex: '0x0400',
        description: 'proxy.announce',
        announcedAtBlock: 1_000_000,
        delay: 10,
        realAddress: '5PureAddr',
        delegateAddress: '5Delegate',
        proxyType: 'Any',
        status: 'pending',
        createdAt: '2026-01-15T12:00:00.000Z',
        ...overrides,
    };
}

describe('addPendingAnnouncement', () => {
    it('adds to empty list', () => {
        const vault = baseVault([
            {
                id: 'acct1',
                label: 'Main',
                address: '5AddressOne',
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: KIND.software, mnemonic: 'mnemonic one' },
            },
        ]);
        const ann = makeAnnouncement({ id: 'a1' });
        const next = addPendingAnnouncement(vault, ann);

        expect(getNetworkData(next).pendingAnnouncements).toEqual([ann]);
    });

    it('appends when callHash differs', () => {
        const first = makeAnnouncement({ id: 'a1', callHash: '0xaaa', description: 'first' });
        const vault = {
            ...baseVault([
                {
                    id: 'acct1',
                    label: 'Main',
                    address: '5AddressOne',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software, mnemonic: 'mnemonic one' },
                },
            ]),
            networkData: {
                [FINNEY_GH]: { ...EMPTY_NETWORK_DATA, pendingAnnouncements: [first] },
            },
        };
        const second = makeAnnouncement({ id: 'a2', callHash: '0xbbb', description: 'second' });
        const next = addPendingAnnouncement(vault, second);

        expect(getNetworkData(next).pendingAnnouncements).toEqual([first, second]);
    });

    it('keeps the same call announced by two delegates of an account apart', () => {
        const mine = makeAnnouncement({ id: 'mine', delegateAddress: '5Mine' });
        const theirs = makeAnnouncement({ id: 'theirs', delegateAddress: '5Theirs' });
        const vault = addPendingAnnouncement(addPendingAnnouncement(baseVault([]), mine), theirs);
        const { pendingAnnouncements } = getNetworkData(vault);

        expect(pendingAnnouncements).toEqual([mine, theirs]);
        const { realAddress, callHash } = mine;
        expect(() => assertNoDuplicateAnnouncement([theirs], realAddress, '5Mine', callHash)).not.toThrow();
        expect(() => assertNoDuplicateAnnouncement([mine], realAddress, '5Mine', callHash)).toThrow('identical');
    });

    it('upserts by {realAddress, delegateAddress, callHash} key', () => {
        const first = makeAnnouncement({ id: 'a1', description: 'first' });
        const vault = {
            ...baseVault([
                {
                    id: 'acct1',
                    label: 'Main',
                    address: '5AddressOne',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software, mnemonic: 'mnemonic one' },
                },
            ]),
            networkData: {
                [FINNEY_GH]: { ...EMPTY_NETWORK_DATA, pendingAnnouncements: [first] },
            },
        };
        const second = makeAnnouncement({ id: 'a2', description: 'second' });
        const next = addPendingAnnouncement(vault, second);

        const result = getNetworkData(next).pendingAnnouncements;
        expect(result).toHaveLength(1);
        expect(result[0].id).toBe('a2');
        expect(result[0].description).toBe('second');
    });

    it('preserves callDataHex when merging with empty discovered announcement', () => {
        const original = makeAnnouncement({
            id: 'a1',
            callDataHex: '0x0400deadbeef',
            description: 'proxy.addProxy',
            decodedArgs: [{ name: 'proxy_type', value: 'Any' }],
        });
        const vault = {
            ...baseVault([
                {
                    id: 'acct1',
                    label: 'Main',
                    address: '5AddressOne',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software, mnemonic: 'mnemonic one' },
                },
            ]),
            networkData: {
                [FINNEY_GH]: { ...EMPTY_NETWORK_DATA, pendingAnnouncements: [original] },
            },
        };
        const discovered = makeAnnouncement({ id: 'a2', callDataHex: '', description: '', decodedArgs: undefined });
        const next = addPendingAnnouncement(vault, discovered);

        const result = getNetworkData(next).pendingAnnouncements;
        expect(result).toHaveLength(1);
        expect(result[0].id).toBe('a2');
        expect(result[0].callDataHex).toBe('0x0400deadbeef');
        expect(result[0].description).toBe('proxy.addProxy');
        expect(result[0].decodedArgs).toEqual([{ name: 'proxy_type', value: 'Any' }]);
    });

    it('appends even when announcement addresses do not match any account', () => {
        const vault = baseVault([
            {
                id: 'acct1',
                label: 'Main',
                address: '5AddressOne',
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: KIND.software, mnemonic: 'mnemonic one' },
            },
        ]);
        const ann = makeAnnouncement({ realAddress: '5Unknown', delegateAddress: '5Unknown2' });
        const next = addPendingAnnouncement(vault, ann);

        expect(getNetworkData(next).pendingAnnouncements).toEqual([ann]);
    });
});

describe('removePendingAnnouncement', () => {
    it('removes by id', () => {
        const a1 = makeAnnouncement({ id: 'keep' });
        const a2 = makeAnnouncement({ id: 'drop', description: 'remove me' });
        const vault = {
            ...baseVault([
                {
                    id: 'acct1',
                    label: 'Main',
                    address: '5AddressOne',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software, mnemonic: 'mnemonic one' },
                },
            ]),
            networkData: {
                [FINNEY_GH]: { ...EMPTY_NETWORK_DATA, pendingAnnouncements: [a1, a2] },
            },
        };
        const next = removePendingAnnouncement(vault, 'drop');

        expect(getNetworkData(next).pendingAnnouncements).toEqual([a1]);
    });

    it('does nothing if id not found', () => {
        const a1 = makeAnnouncement({ id: 'only' });
        const vault = {
            ...baseVault([
                {
                    id: 'acct1',
                    label: 'Main',
                    address: '5AddressOne',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software, mnemonic: 'mnemonic one' },
                },
            ]),
            networkData: {
                [FINNEY_GH]: { ...EMPTY_NETWORK_DATA, pendingAnnouncements: [a1] },
            },
        };
        const next = removePendingAnnouncement(vault, 'missing');

        expect(getNetworkData(next).pendingAnnouncements).toEqual([a1]);
    });

    it('drops the orphaned announcementCallDataCache entry for the removed announcement', () => {
        const a1 = makeAnnouncement({ id: 'drop', callHash: '0xdead' });
        const vault = {
            ...baseVault([
                {
                    id: 'acct1',
                    label: 'Main',
                    address: '5AddressOne',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software, mnemonic: 'mnemonic one' },
                },
            ]),
            networkData: {
                [FINNEY_GH]: {
                    ...EMPTY_NETWORK_DATA,
                    pendingAnnouncements: [a1],
                    announcementCallDataCache: { '0xdead': '0x0400deadbeef' },
                },
            },
        };
        const next = removePendingAnnouncement(vault, 'drop');

        expect(getNetworkData(next).announcementCallDataCache).toEqual({});
    });

    it('keeps cached call data when a surviving announcement shares the callHash', () => {
        const keep = makeAnnouncement({ id: 'keep', callHash: '0xshared' });
        const drop = makeAnnouncement({ id: 'drop', callHash: '0xshared' });
        const vault = {
            ...baseVault([
                {
                    id: 'acct1',
                    label: 'Main',
                    address: '5AddressOne',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software, mnemonic: 'mnemonic one' },
                },
            ]),
            networkData: {
                [FINNEY_GH]: {
                    ...EMPTY_NETWORK_DATA,
                    pendingAnnouncements: [keep, drop],
                    announcementCallDataCache: { '0xshared': '0x0400deadbeef' },
                },
            },
        };
        const next = removePendingAnnouncement(vault, 'drop');

        expect(getNetworkData(next).announcementCallDataCache).toEqual({ '0xshared': '0x0400deadbeef' });
    });
});

describe('updateAnnouncementStatus', () => {
    it('changes status', () => {
        const a1 = makeAnnouncement({ id: 'x1', status: 'pending' });
        const vault = {
            ...baseVault([
                {
                    id: 'acct1',
                    label: 'Main',
                    address: '5AddressOne',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software, mnemonic: 'mnemonic one' },
                },
            ]),
            networkData: {
                [FINNEY_GH]: { ...EMPTY_NETWORK_DATA, pendingAnnouncements: [a1] },
            },
        };
        const next = updateAnnouncementStatus(vault, 'x1', 'ready');

        expect(getNetworkData(next).pendingAnnouncements[0].status).toBe('ready');
        expect(getNetworkData(next).pendingAnnouncements[0].id).toBe('x1');
    });

    it('sets confirmedOnChain when 4th arg is true', () => {
        const a1 = makeAnnouncement({ id: 'x1', status: 'pending' });
        const vault = {
            ...baseVault([
                {
                    id: 'acct1',
                    label: 'Main',
                    address: '5AddressOne',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software, mnemonic: 'mnemonic one' },
                },
            ]),
            networkData: {
                [FINNEY_GH]: { ...EMPTY_NETWORK_DATA, pendingAnnouncements: [a1] },
            },
        };
        const next = updateAnnouncementStatus(vault, 'x1', 'ready', true);

        expect(getNetworkData(next).pendingAnnouncements[0].status).toBe('ready');
        expect(getNetworkData(next).pendingAnnouncements[0].confirmedOnChain).toBe(true);
    });

    it('heals a stale announcedAtBlock with the real on-chain height', () => {
        const a1 = makeAnnouncement({ id: 'x1', status: 'pending', announcedAtBlock: 0 });
        const vault = {
            ...baseVault([
                {
                    id: 'acct1',
                    label: 'Main',
                    address: '5AddressOne',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software, mnemonic: 'mnemonic one' },
                },
            ]),
            networkData: {
                [FINNEY_GH]: { ...EMPTY_NETWORK_DATA, pendingAnnouncements: [a1] },
            },
        };
        const next = updateAnnouncementStatus(vault, 'x1', 'ready', true, 150);

        expect(getNetworkData(next).pendingAnnouncements[0].announcedAtBlock).toBe(150);
    });

    it('does not overwrite a known announcedAtBlock when height is omitted or zero', () => {
        const a1 = makeAnnouncement({ id: 'x1', status: 'pending', announcedAtBlock: 1_000_000 });
        const vault = {
            ...baseVault([
                {
                    id: 'acct1',
                    label: 'Main',
                    address: '5AddressOne',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: KIND.software, mnemonic: 'mnemonic one' },
                },
            ]),
            networkData: {
                [FINNEY_GH]: { ...EMPTY_NETWORK_DATA, pendingAnnouncements: [a1] },
            },
        };
        const omitted = updateAnnouncementStatus(vault, 'x1', 'ready', true);
        expect(getNetworkData(omitted).pendingAnnouncements[0].announcedAtBlock).toBe(1_000_000);

        const zero = updateAnnouncementStatus(vault, 'x1', 'ready', true, 0);
        expect(getNetworkData(zero).pendingAnnouncements[0].announcedAtBlock).toBe(1_000_000);
    });
});
