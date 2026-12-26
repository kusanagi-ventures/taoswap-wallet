import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { cryptoWaitReady } from '@polkadot/util-crypto';
import { VaultManager } from '../vault-manager';
import { PermissionCoordinator } from '../permissions/coordinator';
import { PermissionStateStore } from '../permissions/store';
import { buildAuthorizedSitesProjection } from '../permissions/model';
import { createImportedAccount } from '../../domain/accounts';
import { allowOriginForAccountIds, revokeOrigin } from '../../domain/vault';
import { decryptVault, encryptVault, createUnlockSession, serializeUnlockSession } from '../../domain/crypto';
import { wrapSession } from '../../domain/passkey-session';
import { makeVault } from '../../test-helpers/vault-fixtures';
import { STORAGE_KEYS } from '../../shared/constants';
import type { EncryptedVault, PopupState, VaultPlaintext } from '../../shared/types';
import { deriveProfileAddress } from '../../platform/subtensor-crypto/recovery';
import {
    changePassword,
    exportBackup,
    exportAccountTransfer,
    exportMnemonic,
    unlock,
    restoreBackup,
    type WalletControllerContext,
} from '../controller/wallet';
import { enablePasskey, unlockPasskey } from '../controller/passkey';

const { local, session, onWrite } = vi.hoisted(() => ({
    local: new Map<string, unknown>(),
    session: new Map<string, unknown>(),
    onWrite: vi.fn((_key: string) => {}),
}));
vi.mock('../../platform/storage', () => ({
    getLocalStorageValue: async (key: string) => local.get(key) ?? null,
    setLocalStorageValue: async (key: string, value: unknown) => {
        onWrite(key);
        local.set(key, structuredClone(value));
    },
    removeLocalStorageValue: async (key: string) => {
        local.delete(key);
    },
    getSessionStorageValue: async (key: string) => session.get(key) ?? null,
    setSessionStorageValue: async (key: string, value: unknown) => {
        session.set(key, structuredClone(value));
    },
    setSessionStorageValues: async (values: Record<string, unknown>) => {
        for (const [key, value] of Object.entries(values)) session.set(key, structuredClone(value));
    },
}));
vi.mock('../../platform/alarms', () => ({
    clearAlarm: vi.fn(),
    isAlarmArmed: vi.fn(async () => false),
    scheduleAlarm: vi.fn(),
}));
const password = 'Password1!';
const origin = 'https://dapp.example';
let legacy: Awaited<ReturnType<typeof createImportedAccount>>;
let versioned: Awaited<ReturnType<typeof createImportedAccount>>;
beforeAll(async () => {
    await cryptoWaitReady();
    vi.stubGlobal(
        'fetch',
        async (url: URL) =>
            new Response(readFileSync(fileURLToPath(url)), { headers: { 'Content-Type': 'application/wasm' } }),
    );
    legacy = await createImportedAccount('abandon '.repeat(11) + 'about', 'Legacy');
    versioned = await createImportedAccount(
        { kind: 'mnemonic', phrase: 'abandon '.repeat(23) + 'art', passphrase: ' passphrase ' },
        'New',
        'mldsa65-fixed',
        { deriveProfileAddress },
    );
});
beforeEach(() => {
    local.clear();
    session.clear();
});

async function harness(plaintext: VaultPlaintext, encrypted?: EncryptedVault) {
    const manager = new VaultManager();
    manager.encryptedVault = encrypted ?? (await encryptVault(plaintext, password));
    local.set(STORAGE_KEYS.encryptedVault, manager.encryptedVault);
    const access = PermissionStateStore.create();
    await access.reader.initialize();
    const approvals = {
        establishPermissionBarrier: (fn: () => Promise<void>) => fn(),
        cancelPendingForPermissionMutation: vi.fn(async () => {}),
        resetForWalletLifecycle: vi.fn(async () => {}),
    };
    const coordinator = new PermissionCoordinator(manager, access.reader, access.writer, approvals);
    manager.setVaultMaintenanceGuard(() => !access.reader.getSnapshot().pending);
    const ctx = {
        vault: manager,
        permissionCoordinator: coordinator,
        permissionState: access.reader,
        requireInitialized() {},
        getPopupState: () =>
            ({ isLocked: manager.isLocked, accounts: manager.unlockedState?.accounts ?? [] }) as unknown as PopupState,
        syncVerboseLogging() {},
        passwordRememberedAt: null,
        verifyAuthForTransaction: async (value: string) => manager.verifyPassword(value),
    } as unknown as WalletControllerContext;
    return { manager, coordinator, access, ctx, approvals };
}

/** Frozen pre-v2 reader contract; independently decrypts the actual exported bytes. */
async function oldReader(encrypted: EncryptedVault, secret: string) {
    expect(encrypted.version).toBe(1);
    const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'PBKDF2', false, [
        'deriveKey',
    ]);
    const key = await crypto.subtle.deriveKey(
        {
            name: 'PBKDF2',
            hash: 'SHA-256',
            iterations: encrypted.kdf.iterations,
            salt: Buffer.from(encrypted.kdf.salt, 'base64'),
        },
        material,
        { name: 'AES-GCM', length: 256 },
        false,
        ['decrypt'],
    );
    const bytes = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: Buffer.from(encrypted.cipher.iv, 'base64') },
        key,
        Buffer.from(encrypted.ciphertext, 'base64'),
    );
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    if (parsed.version !== 1) throw new Error('Unsupported vault version.');
    // Frozen baseline assertVaultPlaintext checks for a whole-wallet backup.
    if ('settings' in parsed) {
        if (typeof parsed.updatedAt !== 'string') throw new Error('Invalid vault data: missing updatedAt.');
        if (!Array.isArray(parsed.accounts)) throw new Error('Invalid vault data: missing accounts array.');
        if (typeof parsed.settings !== 'object' || parsed.settings === null)
            throw new Error('Invalid vault data: missing settings.');
    }
    for (const account of parsed.accounts) {
        expect(account.cryptoType ?? 'sr25519').toMatch(/^(sr25519|ed25519)$/);
        if (account.signer.kind === 'software') expect(typeof account.signer.mnemonic).toBe('string');
        expect(account.signer).not.toHaveProperty('recovery');
    }
    return parsed;
}

describe('versioned vault commit and export compatibility', () => {
    it('validates recovery once for a current-version unlock with no dangling permissions', async () => {
        const source = allowOriginForAccountIds(makeVault({ version: 2, accounts: [versioned] }), origin, [
            versioned.id,
        ]);
        const h = await harness(source);
        const validate = vi.spyOn(h.manager, 'validateVaultRecovery');
        await unlock(h.ctx, { password });
        expect(validate).toHaveBeenCalledOnce();
        expect(h.manager.isLocked).toBe(false);
        expect(h.access.reader.getEffectiveSites()).toEqual(buildAuthorizedSitesProjection(source));
        validate.mockRestore();
    });

    it('validates a restored candidate once before persistence and rejects a mismatched identity', async () => {
        const h = await harness(makeVault({ version: 2, accounts: [legacy] }));
        const source = makeVault({ version: 2, accounts: [versioned] });
        const validate = vi.spyOn(h.manager, 'validateVaultCandidate');
        const persist = vi.spyOn(h.manager, 'persistEncryptedVaultCandidate');
        const backup = {
            format: 'taoapp-wallet-backup' as const,
            version: 2 as const,
            vault: await encryptVault(source, password),
            createdAt: source.updatedAt,
            accountCount: source.accounts.length,
        };
        await restoreBackup(h.ctx, { backup, password, newPassword: password });
        expect(validate).toHaveBeenCalledOnce();
        expect(validate.mock.invocationCallOrder[0]).toBeLessThan(persist.mock.invocationCallOrder[0]);
        const original = h.manager.requireVault();
        persist.mockClear();
        const invalid = { ...source, accounts: [{ ...versioned, address: legacy.address }] };
        await expect(
            restoreBackup(h.ctx, {
                backup: { ...backup, vault: await encryptVault(invalid, password) },
                password,
                newPassword: password,
            }),
        ).rejects.toThrow('accounts:recovery.invalid');
        expect(persist).not.toHaveBeenCalled();
        expect(h.manager.requireVault()).toBe(original);
        validate.mockRestore();
        persist.mockRestore();
    });
    it('migrates old plaintext after password authentication and preserves grants and real v1 exports', async () => {
        const source = allowOriginForAccountIds(makeVault({ accounts: [legacy] }), origin, [legacy.id]);
        const h = await harness(source);
        const original = h.manager.encryptedVault;
        await expect(unlock(h.ctx, { password: 'WrongPass1!' })).rejects.toThrow();
        expect(h.manager.encryptedVault).toBe(original);
        await unlock(h.ctx, { password });
        expect((await decryptVault(h.manager.requireVault(), password)).version).toBe(2);
        expect(h.access.reader.getEffectiveSites()).toEqual(buildAuthorizedSitesProjection(source));
        expect(h.access.reader.getSnapshot().pending).toBeNull();
        const backup = await exportBackup(h.ctx, { password });
        expect(backup.version).toBe(1);
        const plaintext = await oldReader(backup.vault, password);
        expect(plaintext.version).toBe(1);
        const transfer = await exportAccountTransfer(h.ctx, { address: legacy.address, password });
        expect(transfer.envelope.version).toBe(1);
        expect((await oldReader(transfer.envelope.vault, transfer.code)).accounts).toEqual([legacy]);
        await restoreBackup(h.ctx, { backup, password, newPassword: password });
        expect((await decryptVault(h.manager.requireVault(), password)).version).toBe(2);
    });

    it('migrates through passkey activation and survives a restored unlock session', async () => {
        const source = makeVault({ accounts: [legacy] });
        const h = await harness(source);
        const unlockSession = await createUnlockSession(password, h.manager.requireVault());
        const prf = new Uint8Array(32).fill(42);
        const wrapped = await wrapSession(await serializeUnlockSession(unlockSession), prf);
        await h.manager.savePasskeyBlob({
            credentialId: 'fixture',
            prfSalt: 'fixture',
            wrappedSession: wrapped.encrypted,
            iv: wrapped.iv,
            authenticatorType: 'platform',
        });
        await unlockPasskey(h.ctx, { prfOutput: Buffer.from(prf).toString('base64') });
        expect((await decryptVault(h.manager.requireVault(), password)).version).toBe(2);
        const restarted = new VaultManager();
        await restarted.initFromStorage();
        expect(restarted.unlockedState?.version).toBe(2);
        expect(restarted.signingKeys.size).toBe(1);
    });

    it('rejects a precommit migration failure and reconciles an interrupted committed migration on restart', async () => {
        const source = allowOriginForAccountIds(makeVault({ accounts: [legacy] }), origin, [legacy.id]);
        const h = await harness(source);
        const original = h.manager.requireVault();
        const persist = vi
            .spyOn(h.manager, 'persistEncryptedVaultCandidate')
            .mockRejectedValueOnce(new Error('storage unavailable'));
        await expect(unlock(h.ctx, { password })).rejects.toThrow();
        expect(h.manager.requireVault()).toEqual(original);
        expect(h.manager.isLocked).toBe(true);
        persist.mockRestore();
        const publish = vi
            .spyOn(h.access.writer, 'publishCommitted')
            .mockRejectedValue(new Error('worker interrupted'));
        await expect(unlock(h.ctx, { password })).rejects.toThrow();
        const committed = local.get(STORAGE_KEYS.encryptedVault) as EncryptedVault;
        expect((await decryptVault(committed, password)).version).toBe(2);
        expect(h.access.reader.getSnapshot().pending).not.toBeNull();
        publish.mockRestore();
        const restarted = await harness(source, committed);
        expect(restarted.manager.isLocked).toBe(true);
        await unlock(restarted.ctx, { password });
        expect(restarted.access.reader.getSnapshot().pending).toBeNull();
        expect(restarted.access.reader.getEffectiveSites()).toEqual(buildAuthorizedSitesProjection(source));
    });

    /** A wallet with one site, open, and what is left of it once it is locked. */
    async function connected() {
        const source = allowOriginForAccountIds(makeVault({ version: 2, accounts: [legacy] }), origin, [legacy.id]);
        const h = await harness(source);
        await unlock(h.ctx, { password });
        const disconnect = () =>
            h.coordinator.mutate((vault) => ({ patched: revokeOrigin(vault, origin), result: undefined }));
        const expectClosed = () =>
            expect([h.manager.isLocked, h.manager.unlockSession, h.manager.signingKeys.size]).toEqual([true, null, 0]);
        const sitesOnceOpen = async () => {
            await unlock(h.ctx, { password });
            expect(h.access.reader.getSnapshot().pending).toBeNull();
            return Object.keys(h.access.reader.getEffectiveSites());
        };
        return { ...h, disconnect, expectClosed, sitesOnceOpen };
    }

    it.each([1, 2, 3, 4, 5, 6, 7, 8])(
        'stays locked when it locks at write %i of a permission change, which is whole or absent at the next unlock',
        async (at) => {
            const h = await connected();
            let writes = 0;
            let locked: Promise<void> | undefined;
            onWrite.mockImplementation(() => {
                if (++writes === at) locked = h.manager.clearUnlockSession();
            });
            const isWritten = await h.disconnect().then(
                () => true,
                () => false,
            );
            onWrite.mockReset();
            expect(locked).toBeDefined();
            await locked;
            h.expectClosed();
            expect(await h.sitesOnceOpen()).toEqual(isWritten ? [] : [origin]);
        },
    );

    it('stays locked when it locks during a permission change that cannot be written', async () => {
        const h = await connected();
        const persist = vi.spyOn(h.manager, 'persistEncryptedVaultCandidate').mockImplementationOnce(async () => {
            await h.manager.clearUnlockSession();
            throw new Error('storage unavailable');
        });
        await expect(h.disconnect()).rejects.toThrow('Permission change was not saved.');
        persist.mockRestore();
        h.expectClosed();
        expect(await h.sitesOnceOpen()).toEqual([origin]);
    });

    it('is still locked at the next start when it locks while its session is written', async () => {
        const h = await connected();
        const exportKey = crypto.subtle.exportKey.bind(crypto.subtle);
        const exported = vi.spyOn(crypto.subtle, 'exportKey') as Mock;
        exported.mockImplementationOnce(async (format: 'raw', key: CryptoKey) => {
            const bytes = await exportKey(format, key);
            await h.manager.clearUnlockSession();
            return bytes;
        });
        await h.manager.touchActivity();
        exported.mockRestore();
        h.expectClosed();
        const next = new VaultManager();
        await next.initFromStorage();
        expect(next.isLocked).toBe(true);
    });

    it.each<[string, (ctx: WalletControllerContext) => Promise<unknown>]>([
        [
            'its password changes',
            (ctx) => changePassword(ctx, { currentPassword: password, newPassword: 'Another-1!' }),
        ],
        [
            'its key is made stronger',
            async ({ vault }) => {
                Object.assign(vault.unlockSession!, { iterations: 1 });
                await vault.upgradeIterationsAfterPermissionReconciliation(password);
            },
        ],
    ])('holds no key when it locks while %s', async (_, act) => {
        const h = await connected();
        const persist = h.manager.persistEncryptedVaultCandidate.bind(h.manager);
        const persisted = vi.spyOn(h.manager, 'persistEncryptedVaultCandidate');
        persisted.mockImplementationOnce(async (candidate) => {
            await persist(candidate);
            await h.manager.clearUnlockSession();
        });
        await act(h.ctx);
        expect(persisted).toHaveBeenCalledOnce();
        h.expectClosed();
    });

    it('enables no passkey when it locks while the password is checked', async () => {
        const h = await connected();
        const check = h.manager.unlockWithPasswordAndLockout.bind(h.manager);
        vi.spyOn(h.manager, 'unlockWithPasswordAndLockout').mockImplementationOnce(async (typed) => {
            const checked = await check(typed);
            await h.manager.clearUnlockSession();
            return checked;
        });
        const passkey = { prfOutput: btoa('p'.repeat(32)), prfSalt: 'c2FsdA==', credentialId: 'key' };
        const enabled = enablePasskey(h.ctx, { ...passkey, password, authenticatorType: 'platform' });
        await expect(enabled).rejects.toThrow('Wallet is locked.');
        h.expectClosed();
        expect(h.manager.passkeyEnabled).toBe(false);
    });

    it('stays locked when it locks while an interrupted permission change is resumed', async () => {
        const h = await connected();
        const publish = vi.spyOn(h.access.writer, 'publishCommitted').mockRejectedValueOnce(new Error('interrupted'));
        await h.disconnect();
        publish.mockRestore();
        const resumed = h.coordinator.reconcile();
        await h.manager.clearUnlockSession();
        await expect(resumed).rejects.toThrow('Wallet is locked.');
        h.expectClosed();
        expect(await h.sitesOnceOpen()).toEqual([]);
    });

    it('rejects a mismatched recovered identity before replacement persistence or unlock activation', async () => {
        const source = makeVault({ version: 2, accounts: [legacy] });
        const h = await harness(source);
        await unlock(h.ctx, { password });
        const original = h.manager.requireVault();
        const candidate = makeVault({ version: 2, accounts: [{ ...versioned, address: legacy.address }] });
        const encrypted = await encryptVault(candidate, password);
        const candidateSession = await createUnlockSession(password, encrypted);
        await expect(h.coordinator.replaceWalletVault(encrypted, candidate, candidateSession)).rejects.toThrow(
            'accounts:recovery.invalid',
        );
        expect(h.manager.requireVault()).toEqual(original);
        expect(local.get(STORAGE_KEYS.encryptedVault)).toEqual(original);
        const fresh = await harness(candidate, encrypted);
        await expect(unlock(fresh.ctx, { password })).rejects.toThrow('accounts:recovery.invalid');
        expect(fresh.manager.isLocked).toBe(true);
        expect(fresh.manager.signingKeys.size).toBe(0);
        expect(fresh.access.reader.getEffectiveSites()).toEqual({});
    });

    it('keeps mixed recovery typed, secrets out of permissions, and revocations effective', async () => {
        const source = makeVault({ version: 2, accounts: [legacy, versioned] });
        const h = await harness(source);
        await unlock(h.ctx, { password });
        expect(h.manager.signingKeys.size).toBe(1);
        await h.coordinator.mutate((vault) => ({
            patched: allowOriginForAccountIds(vault, origin, [versioned.id]),
            result: undefined,
        }));
        const sites = h.access.reader.getEffectiveSites();
        expect(sites[origin].accounts[0].type).toBe('mldsa65-fixed');
        expect(JSON.stringify(sites)).not.toContain('passphrase');
        const backup = await exportBackup(h.ctx, { password });
        expect(backup.version).toBe(2);
        expect((await decryptVault(backup.vault, password)).accounts).toEqual(source.accounts);
        await expect(oldReader(backup.vault, password)).rejects.toThrow('Unsupported vault version');
        const exported = await exportMnemonic(h.ctx, { password, address: versioned.address });
        expect(exported).toEqual({
            cryptoType: versioned.cryptoType,
            recovery: versioned.signer.kind === 'software' ? versioned.signer.recovery : null,
        });
        const transfer = await exportAccountTransfer(h.ctx, { password, address: versioned.address });
        expect(transfer.envelope.version).toBe(2);
        await expect(oldReader(transfer.envelope.vault, transfer.code)).rejects.toThrow('Unsupported vault version');
        await h.coordinator.mutate((vault) => ({ patched: revokeOrigin(vault, origin), result: undefined }));
        expect(h.access.reader.getEffectiveSites()[origin]).toBeUndefined();
        expect(h.approvals.cancelPendingForPermissionMutation).toHaveBeenCalled();
        await restoreBackup(h.ctx, { backup, password, newPassword: password });
        expect((await decryptVault(h.manager.requireVault(), password)).accounts).toEqual(source.accounts);
    });
});
