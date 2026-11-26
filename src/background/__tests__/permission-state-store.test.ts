import { encodeAddress } from '@polkadot/util-crypto';
import { describe, expect, it } from 'vitest';
import { STORAGE_KEYS } from '../../shared/constants';
import type { AuthorizedSitesCache } from '../../shared/types';
import type { PermissionStorageAdapter } from '../permissions/store';
import { parsePermissionStateEnvelope, PermissionStateStore, PermissionStorageError } from '../permissions/store';

const ADDRESS = encodeAddress(new Uint8Array(32), 42);
const SAME_ACCOUNT_DIFFERENT_PREFIX = encodeAddress(new Uint8Array(32), 0);

function sites(origin = 'https://example.test'): AuthorizedSitesCache {
    return {
        [origin]: {
            origin,
            accounts: [{ address: ADDRESS, name: 'Account', type: 'sr25519', genesisHash: null }],
            updatedAt: '2026-01-01T00:00:00.000Z',
        },
    };
}

class FakePermissionStorage implements PermissionStorageAdapter {
    readonly values = new Map<string, unknown>();
    failGet = false;
    failSet = false;
    failRemove = false;

    async get(key: string): Promise<unknown> {
        if (this.failGet) throw new Error('get failed');
        return this.values.get(key) ?? null;
    }

    async set(key: string, value: unknown): Promise<void> {
        if (this.failSet) throw new Error('set failed');
        this.values.set(key, structuredClone(value));
    }

    async remove(key: string): Promise<void> {
        if (this.failRemove) throw new Error('remove failed');
        this.values.delete(key);
    }
}

function createStore(storage: PermissionStorageAdapter) {
    return PermissionStateStore.create(storage);
}

describe('PermissionStateStore', () => {
    it('migrates valid legacy entries before removing the legacy key', async () => {
        const storage = new FakePermissionStorage();
        storage.values.set(STORAGE_KEYS.authorizedSites, {
            ...sites(),
            invalid: { origin: 'invalid', accounts: [], updatedAt: 1 },
        });
        const { reader: store } = createStore(storage);

        await store.initialize();

        expect(store.getPublishedSites()).toEqual(sites());
        expect(storage.values.has(STORAGE_KEYS.permissionState)).toBe(true);
        expect(storage.values.has(STORAGE_KEYS.authorizedSites)).toBe(false);
    });

    it('drops colliding legacy origin variants instead of choosing one', async () => {
        const storage = new FakePermissionStorage();
        storage.values.set(STORAGE_KEYS.authorizedSites, {
            ...sites('https://example.test'),
            ...sites('https://example.test/'),
        });
        const { reader: store } = createStore(storage);

        await store.initialize();

        expect(store.getPublishedSites()).toEqual({});
    });

    it('never falls back to legacy after v2 exists, including corrupt v2', async () => {
        const storage = new FakePermissionStorage();
        storage.values.set(STORAGE_KEYS.permissionState, { version: 2, sites: sites() });
        storage.values.set(STORAGE_KEYS.authorizedSites, sites());
        const { reader: store } = createStore(storage);

        await store.initialize();

        expect(store.getEffectiveSites()).toEqual({});
        expect(storage.values.has(STORAGE_KEYS.authorizedSites)).toBe(true);
    });

    it('fails closed when the legacy-to-v2 write fails', async () => {
        const storage = new FakePermissionStorage();
        storage.values.set(STORAGE_KEYS.authorizedSites, sites());
        storage.failSet = true;
        const { reader: store } = createStore(storage);

        await store.initialize();

        expect(store.getEffectiveSites()).toEqual({});
        expect(storage.values.has(STORAGE_KEYS.permissionState)).toBe(false);
        expect(storage.values.has(STORAGE_KEYS.authorizedSites)).toBe(true);
    });

    it('uses the written v2 state even when legacy-key removal fails', async () => {
        const storage = new FakePermissionStorage();
        storage.values.set(STORAGE_KEYS.authorizedSites, sites());
        storage.failRemove = true;
        const { reader: first } = createStore(storage);
        await first.initialize();

        expect(first.getEffectiveSites()).toEqual(sites());
        expect(storage.values.has(STORAGE_KEYS.permissionState)).toBe(true);
        expect(storage.values.has(STORAGE_KEYS.authorizedSites)).toBe(true);

        const { reader: restarted } = createStore(storage);
        await restarted.initialize();
        expect(restarted.getEffectiveSites()).toEqual(sites());
    });

    it('fails closed on read failure', async () => {
        const storage = new FakePermissionStorage();
        storage.values.set(STORAGE_KEYS.permissionState, {
            version: 2,
            revision: 3,
            sites: sites(),
            pending: null,
        });
        storage.failGet = true;
        const { reader: store } = createStore(storage);

        await store.initialize();

        expect(store.getEffectiveSites()).toEqual({});
    });

    it('updates in-memory state only after a successful storage write', async () => {
        const storage = new FakePermissionStorage();
        const { reader: store, writer } = createStore(storage);
        await store.initialize();
        storage.failSet = true;

        await expect(writer.replaceFromVault(sites())).rejects.toBeInstanceOf(PermissionStorageError);
        expect(store.getPublishedSites()).toEqual({});
    });

    it('rejects duplicate canonical accounts before writing generated state', async () => {
        const storage = new FakePermissionStorage();
        const { reader: store, writer } = createStore(storage);
        await store.initialize();
        const duplicateSites = sites();
        duplicateSites['https://example.test'].accounts.push({
            address: SAME_ACCOUNT_DIFFERENT_PREFIX,
            name: 'Duplicate',
            type: 'sr25519',
            genesisHash: null,
        });

        await expect(writer.replaceFromVault(duplicateSites)).rejects.toThrow('Invalid permission state');
        expect(store.getPublishedSites()).toEqual({});
    });

    it('uses a restrictive view until commit and a live target after commit', async () => {
        const storage = new FakePermissionStorage();
        const { reader: store, writer } = createStore(storage);
        await store.initialize();
        const baseSites = sites();
        const pending = {
            version: 1 as const,
            operationId: 'operation-1',
            baseRevision: 0,
            targetRevision: 1,
            restrictiveSites: {},
            revocations: [{ origin: 'https://example.test', accountIds: null }],
            approvalPolicy: 'matching_pending' as const,
            baseVaultFingerprint: null,
            targetVaultFingerprint: null,
        };

        await writer.prepare(baseSites, pending);
        expect(store.getEffectiveSites()).toEqual({});

        writer.markCommitted(baseSites);
        expect(store.getEffectiveSites()).toEqual(baseSites);

        await writer.publishCommitted(baseSites, pending);
        await writer.clearPending(pending.operationId);
        expect(store.getEffectiveSites()).toEqual(baseSites);
    });

    it('applies the restrictive view before the prepared state finishes persisting', async () => {
        const storage = new FakePermissionStorage();
        storage.values.set(STORAGE_KEYS.permissionState, {
            version: 2,
            revision: 0,
            sites: sites(),
            pending: null,
        });
        const { reader: store, writer } = createStore(storage);
        await store.initialize();
        let releaseWrite!: () => void;
        let markWriteStarted!: () => void;
        const writeGate = new Promise<void>((resolve) => {
            releaseWrite = resolve;
        });
        const writeStarted = new Promise<void>((resolve) => {
            markWriteStarted = resolve;
        });
        const originalSet = storage.set.bind(storage);
        storage.set = async (key, value) => {
            markWriteStarted();
            await writeGate;
            await originalSet(key, value);
        };
        const pending = {
            version: 1 as const,
            operationId: 'operation-live-restriction',
            baseRevision: 0,
            targetRevision: 1,
            restrictiveSites: {},
            revocations: [{ origin: 'https://example.test', accountIds: null }],
            approvalPolicy: 'matching_pending' as const,
            baseVaultFingerprint: null,
            targetVaultFingerprint: null,
        };

        const preparing = writer.prepare(sites(), pending);
        await writeStarted;

        expect(store.getEffectiveSites()).toEqual({});
        releaseWrite();
        await preparing;
    });

    it('blocks every approval behind an all-pending lifecycle barrier', async () => {
        const storage = new FakePermissionStorage();
        const { reader: store, writer } = createStore(storage);
        await store.initialize();
        const pending = {
            version: 1 as const,
            operationId: 'wallet-replace',
            baseRevision: 0,
            targetRevision: 1,
            restrictiveSites: sites(),
            revocations: [],
            approvalPolicy: 'all_pending' as const,
            baseVaultFingerprint: `0x${'11'.repeat(32)}`,
            targetVaultFingerprint: `0x${'22'.repeat(32)}`,
        };

        await writer.prepare(sites(), pending);

        expect(store.isBlockedByPending('https://example.test', null)).toBe(true);
        expect(store.isBlockedByPending('https://unrelated.test', null)).toBe(true);
    });

    it('returns defensive copies of pending revocations', async () => {
        const storage = new FakePermissionStorage();
        const { reader: store, writer } = createStore(storage);
        await store.initialize();
        const pending = {
            version: 1 as const,
            operationId: 'operation-1',
            baseRevision: 0,
            targetRevision: 1,
            restrictiveSites: {},
            revocations: [{ origin: 'https://example.test', accountIds: null }],
            approvalPolicy: 'matching_pending' as const,
            baseVaultFingerprint: null,
            targetVaultFingerprint: null,
        };
        await writer.prepare(sites(), pending);

        store.getSnapshot().pending!.revocations.length = 0;

        expect(store.getSnapshot().pending!.revocations).toHaveLength(1);
    });

    it('rereads and validates the persisted envelope instead of trusting memory', async () => {
        const storage = new FakePermissionStorage();
        const { reader: store } = createStore(storage);
        await store.initialize();
        storage.values.set(STORAGE_KEYS.permissionState, { version: 2, revision: 0, sites: 'corrupt', pending: null });

        await expect(store.readPersistedSnapshot()).rejects.toBeInstanceOf(PermissionStorageError);
    });

    it.each([
        { name: 'revoke', baseSites: sites(), targetSites: {} },
        { name: 'grant', baseSites: {}, targetSites: sites() },
    ])('remains fail closed across worker restarts at every $name phase', async ({ baseSites, targetSites }) => {
        const storage = new FakePermissionStorage();
        storage.values.set(STORAGE_KEYS.permissionState, {
            version: 2,
            revision: 0,
            sites: baseSites,
            pending: null,
        });
        const pending = {
            version: 1 as const,
            operationId: 'operation-1',
            baseRevision: 0,
            targetRevision: 1,
            restrictiveSites: {},
            revocations:
                Object.keys(baseSites).length > 0 ? [{ origin: 'https://example.test', accountIds: null }] : [],
            approvalPolicy: 'matching_pending' as const,
            baseVaultFingerprint: null,
            targetVaultFingerprint: null,
        };

        const preparedAccess = createStore(storage);
        await preparedAccess.reader.initialize();
        await preparedAccess.writer.prepare(baseSites, pending);
        const afterPrepare = createStore(storage).reader;
        await afterPrepare.initialize();
        expect(afterPrepare.getEffectiveSites()).toEqual({});

        const publishedAccess = createStore(storage);
        await publishedAccess.reader.initialize();
        await publishedAccess.writer.publishCommitted(targetSites, pending);
        const afterPublish = createStore(storage).reader;
        await afterPublish.initialize();
        expect(afterPublish.getEffectiveSites()).toEqual({});

        const clearedAccess = createStore(storage);
        await clearedAccess.reader.initialize();
        await clearedAccess.writer.clearPending(pending.operationId);
        const afterClear = createStore(storage).reader;
        await afterClear.initialize();
        expect(afterClear.getEffectiveSites()).toEqual(targetSites);
    });

    it('strictly rejects malformed envelopes', () => {
        expect(parsePermissionStateEnvelope(null)).toBeNull();
        expect(parsePermissionStateEnvelope({ version: 2, revision: -1, sites: {}, pending: null })).toBeNull();
        expect(
            parsePermissionStateEnvelope({
                version: 2,
                revision: 0,
                sites: sites(),
                pending: {
                    version: 1,
                    operationId: 'operation-1',
                    baseRevision: 0,
                    targetRevision: 2,
                    restrictiveSites: {},
                    revocations: [],
                    approvalPolicy: 'matching_pending',
                    baseVaultFingerprint: null,
                    targetVaultFingerprint: null,
                },
            }),
        ).toBeNull();
        const invalidSigner = sites();
        invalidSigner['https://example.test'].accounts[0].signerKind = 'unknown';
        expect(
            parsePermissionStateEnvelope({
                version: 2,
                revision: 0,
                sites: invalidSigner,
                pending: null,
            }),
        ).toBeNull();
        const invalidTimestamp = sites();
        invalidTimestamp['https://example.test'].updatedAt = 'not-a-timestamp';
        expect(
            parsePermissionStateEnvelope({
                version: 2,
                revision: 0,
                sites: invalidTimestamp,
                pending: null,
            }),
        ).toBeNull();
        const nonIsoTimestamp = sites();
        nonIsoTimestamp['https://example.test'].updatedAt = '2026';
        expect(
            parsePermissionStateEnvelope({
                version: 2,
                revision: 0,
                sites: nonIsoTimestamp,
                pending: null,
            }),
        ).toBeNull();
        expect(
            parsePermissionStateEnvelope({
                version: 2,
                revision: 0,
                sites: sites('https://example.test/'),
                pending: null,
            }),
        ).toBeNull();
    });
});
