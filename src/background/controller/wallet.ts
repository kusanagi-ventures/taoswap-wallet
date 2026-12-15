import { deriveProfileAddress } from '../../platform/subtensor-crypto/recovery';
import { compatiblePlaintextVersion } from '../../domain/subtensor-crypto/recovery';
import { isCryptoProfile } from '../../domain/subtensor-crypto/types';
import { VAULT_PLAINTEXT_VERSION } from '../../shared/constants';
/**
 * Background controller: wallet RPC handlers and helpers.
 */
import type { ControllerContext } from './context';
import { assertString, validateEncryptedVault } from '../../shared/guards';
import {
    ACCOUNT_TRANSFER_FORMAT,
    DEFAULT_CRYPTO_TYPE,
    DEFAULT_NETWORK,
    DEV_ACCOUNTS_STORAGE_KEY,
    SESSION_KEYS,
    STORAGE_KEYS,
} from '../../shared/constants';
import type { EncryptedVault, NetworkConfig, NetworkScopedData, PopupState, VaultPlaintext } from '../../shared/types';
import { KIND } from '../../shared/types';
import {
    createVaultWithGeneratedAccount,
    createVaultWithImportedAccount,
    addImportedAccountToVault,
    addKeyJsonAccountToVault,
    normalizeVaultForBackup,
    withRestorableNetwork,
} from '../../domain/vault';
import { deriveAddressFromSecret } from '../../domain/accounts';
import { KeyJsonImportError } from '../../domain/key-json';
import {
    decryptVault,
    decryptVaultWithSession,
    encryptVault,
    encryptVaultWithSession,
    generateTransferCode,
    createUnlockSession,
    upgradeSessionIterations,
    assertNewPassword,
} from '../../domain/crypto';
import { removeLocalStorageValue, setSessionStorageValue, setSessionStorageValues } from '../../platform/storage';
import { debug, errDetail } from '../../shared/logger';
import type { WalletBackupEnvelope } from '../../shared/types';
import type {
    CreateWalletPayload,
    CreateWalletResult,
    UnlockPayload,
    ChangePasswordPayload,
    ExportMnemonicPayload,
    ExportMnemonicResult,
    ExportAccountTransferPayload,
    ExportAccountTransferResult,
    VerifyAuthPayload,
    ExportBackupPayload,
    DeleteWalletPayload,
    RestoreBackupPayload,
    AddAccountImportPayload,
    ImportKeyJsonPayload,
    ImportKeyJsonResult,
    DeriveAddressPayload,
    DeriveAddressResult,
} from '../../shared/messages';

export interface WalletControllerContext extends ControllerContext {
    readonly permissionCoordinator: NonNullable<ControllerContext['permissionCoordinator']>;
    passwordRememberedAt: number | null;
    syncVerboseLogging(): void;
}

const WALLET_SCOPED_LOCAL_KEYS = [
    STORAGE_KEYS.multisigCallCache,
    STORAGE_KEYS.callDataShadow,
    DEV_ACCOUNTS_STORAGE_KEY,
] as const;

async function resetWalletScopedSessionAfterCommit(lastNetwork: NetworkConfig | null): Promise<void> {
    try {
        await setSessionStorageValues({
            [SESSION_KEYS.unlockSession]: null,
            [SESSION_KEYS.passwordRememberedAt]: null,
            [SESSION_KEYS.lastNetwork]: lastNetwork,
            [SESSION_KEYS.devModeExpiredNotice]: false,
            [SESSION_KEYS.pendingReturnRoute]: null,
        });
    } catch (error) {
        debug('[wallet]', 'clear wallet-scoped session after commit failed', errDetail(error));
    }
}

async function activateReplacementNetwork(ctx: ControllerContext): Promise<void> {
    const network = { ...ctx.vault.requireUnlockedState().settings.network };
    ctx.lastNetwork = network;
    await resetWalletScopedSessionAfterCommit(network);
}

async function clearPasskeyAfterWalletLifecycleCommit(ctx: ControllerContext): Promise<void> {
    try {
        await ctx.vault.clearPasskeyBlob();
    } catch (error) {
        debug('[wallet]', 'clear passkey after wallet lifecycle commit failed', errDetail(error));
    }
}

async function persistLockoutAfterWalletLifecycleCommit(ctx: ControllerContext): Promise<void> {
    try {
        await ctx.vault.persistLockout();
    } catch (error) {
        debug('[wallet]', 'persist lockout after wallet lifecycle commit failed', errDetail(error));
    }
}

async function clearWalletScopedLocalStateAfterCommit(): Promise<void> {
    await Promise.all(
        WALLET_SCOPED_LOCAL_KEYS.map(async (key) => {
            try {
                await removeLocalStorageValue(key);
            } catch (error) {
                debug('[wallet]', 'clear wallet-scoped local state after commit failed', {
                    key,
                    error: errDetail(error),
                });
            }
        }),
    );
}

export async function finalizeWalletReplacementAfterCommit(ctx: ControllerContext): Promise<void> {
    await activateReplacementNetwork(ctx);
    await clearPasskeyAfterWalletLifecycleCommit(ctx);
    await clearWalletScopedLocalStateAfterCommit();
    await persistLockoutAfterWalletLifecycleCommit(ctx);
    await ctx.vault.touchActivityAfterCommit();
}

/** Creates a new vault (generate or import mnemonic). */
export async function createWallet(
    ctx: WalletControllerContext,
    payload: CreateWalletPayload,
): Promise<CreateWalletResult> {
    ctx.requireInitialized();

    const password = assertString(payload.password, 'Password');
    const label = payload.label?.trim();
    const cryptoType = payload.cryptoType ?? DEFAULT_CRYPTO_TYPE;

    if (payload.mode === 'generate') {
        const created = await createVaultWithGeneratedAccount(password, label, cryptoType, { deriveProfileAddress });
        const session = await createUnlockSession(password, created.encryptedVault);
        await ctx.permissionCoordinator.replaceWalletVault(created.encryptedVault, created.vault, session);
        await finalizeWalletReplacementAfterCommit(ctx);
        return { mnemonic: created.mnemonic };
    }

    if (payload.recovery !== undefined && payload.mnemonic !== undefined)
        throw new Error('Ambiguous account recovery.');
    const mnemonic = payload.recovery ?? assertString(payload.mnemonic, 'Mnemonic');
    const imported = await createVaultWithImportedAccount(mnemonic, password, label, cryptoType, {
        deriveProfileAddress,
    });
    const session = await createUnlockSession(password, imported.encryptedVault);
    await ctx.permissionCoordinator.replaceWalletVault(imported.encryptedVault, imported.vault, session);
    await finalizeWalletReplacementAfterCommit(ctx);
    return {};
}

/** Decrypts the vault and loads accounts into memory. */
export async function unlock(ctx: WalletControllerContext, payload: UnlockPayload): Promise<PopupState> {
    ctx.requireInitialized();
    const password = assertString(payload.password, 'Password');

    const unlocked = await ctx.vault.unlockWithPasswordAndLockout(password);
    await ctx.permissionCoordinator.activateUnlockedVault(unlocked.session, unlocked.vault);
    await ctx.permissionCoordinator.healDanglingPermissionIds();
    try {
        await ctx.vault.upgradeIterationsAfterPermissionReconciliation(password);
    } catch (err) {
        debug('[wallet]', 'deferred vault iteration upgrade failed', errDetail(err));
    }
    await ctx.vault.touchActivityAfterCommit();
    ctx.lastNetwork = { ...ctx.vault.unlockedState!.settings.network };
    void setSessionStorageValue(SESSION_KEYS.lastNetwork, ctx.lastNetwork).catch((err) => {
        debug('[controller]', 'operation failed', errDetail(err));
    });
    ctx.syncVerboseLogging();
    return ctx.getPopupState();
}

/** Clears unlocked state and signing keys. */
export async function lock(ctx: WalletControllerContext): Promise<PopupState> {
    ctx.requireInitialized();
    ctx.passwordRememberedAt = null;
    await Promise.all([
        ctx.vault.clearUnlockSession(),
        setSessionStorageValue(SESSION_KEYS.passwordRememberedAt, null),
    ]);
    ctx.syncVerboseLogging();
    return ctx.getPopupState();
}

/** Adds a software account from an imported mnemonic. */
export async function addImportedAccount(
    ctx: WalletControllerContext,
    payload: AddAccountImportPayload,
): Promise<PopupState> {
    ctx.requireInitialized();
    ctx.vault.requireUnlockedState();

    if (payload.recovery !== undefined && payload.mnemonic !== undefined)
        throw new Error('Ambiguous account recovery.');
    const mnemonic = payload.recovery ?? assertString(payload.mnemonic, 'Mnemonic');
    const importCryptoType = payload.cryptoType ?? DEFAULT_CRYPTO_TYPE;

    await ctx.vault.patchAndPersistVault(async (vault) => {
        const patched = await addImportedAccountToVault(vault, mnemonic, payload.label, importCryptoType, {
            deriveProfileAddress,
        });
        return { patched, result: undefined };
    });

    return ctx.getPopupState();
}

/** Adds one password-protected PolkadotJS-compatible JSON software account. */
export async function importKeyJson(
    ctx: WalletControllerContext,
    payload: ImportKeyJsonPayload,
): Promise<ImportKeyJsonResult> {
    ctx.requireInitialized();
    ctx.vault.requireUnlockedState();

    const encryptedJson = assertString(payload.encryptedJson, 'Encrypted JSON');
    const password = payload.password;
    if (typeof password !== 'string' || password.length === 0) {
        throw new KeyJsonImportError('invalid_input');
    }
    const result = await ctx.vault.patchAndPersistVault(async (vault) => {
        const imported = await addKeyJsonAccountToVault(vault, encryptedJson, password, payload.label);
        return { patched: imported.vault, result: imported.address };
    });

    return { state: ctx.getPopupState(), importedAddress: result };
}

/** Derives the SS58 address from a mnemonic or hex seed (no persistence). */
export async function deriveAddress(
    _ctx: WalletControllerContext,
    payload: DeriveAddressPayload,
): Promise<DeriveAddressResult> {
    if (payload.recovery !== undefined && payload.mnemonic !== undefined)
        throw new Error('Ambiguous account recovery.');
    const mnemonic = payload.recovery ?? assertString(payload.mnemonic, 'Mnemonic');
    const address = await deriveAddressFromSecret(mnemonic, payload.cryptoType ?? DEFAULT_CRYPTO_TYPE, {
        deriveProfileAddress,
    });
    return { address };
}

/** Reveals the seed phrase after password/passkey check. */
export async function exportMnemonic(
    ctx: WalletControllerContext,
    payload: ExportMnemonicPayload,
): Promise<ExportMnemonicResult> {
    ctx.requireInitialized();
    ctx.vault.requireUnlockedState();

    const address = assertString(payload.address, 'Address');

    await ctx.verifyAuthForTransaction(payload.password, payload.passkeyPrfOutput);

    const encrypted = ctx.vault.requireVault();
    const session = ctx.vault.requireUnlockSession();
    const plainVault = await decryptVaultWithSession(encrypted, session);
    const account = plainVault.accounts.find((a) => a.address === address);
    if (!account) throw new Error('Account not found.');
    if (account.signer.kind !== KIND.software) {
        throw new Error('Seed export is only available for software accounts.');
    }

    if (isCryptoProfile(account.cryptoType) && account.signer.recovery)
        return { cryptoType: account.cryptoType, recovery: account.signer.recovery };
    if (typeof account.signer.mnemonic !== 'string') throw new Error('Invalid account recovery.');
    return { mnemonic: account.signer.mnemonic };
}

/** Verifies password or passkey without accessing vault data. */
export async function verifyAuth(ctx: WalletControllerContext, payload: VerifyAuthPayload): Promise<void> {
    ctx.requireInitialized();
    ctx.vault.requireUnlockedState();
    await ctx.verifyAuthForTransaction(payload.password, payload.passkeyPrfOutput);
}

/** Encrypts the vault into a downloadable backup envelope. */
export async function exportBackup(
    ctx: WalletControllerContext,
    payload: ExportBackupPayload,
): Promise<WalletBackupEnvelope> {
    ctx.requireInitialized();
    const password = assertString(payload.password, 'Password');
    ctx.vault.requireVault();
    return ctx.vault.runExclusiveWithPassword(password, async (unlocked) => {
        const backupAccounts = unlocked.vault.accounts.filter((a) => a.signer.kind !== KIND.dev);
        // Keep only known-network data (Finney + Testnet), drop custom. If active network is
        // unknown, reset to Finney so a restored wallet lands on a known chain.
        const backupVault: VaultPlaintext = normalizeVaultForBackup({
            ...unlocked.vault,
            accounts: backupAccounts,
            version: compatiblePlaintextVersion(backupAccounts),
        });

        let vault;
        const customPassword = typeof payload.customPassword === 'string' ? payload.customPassword.trim() : '';
        if (customPassword) {
            assertNewPassword(customPassword);
            vault = await encryptVault(backupVault, customPassword);
        } else {
            vault = await encryptVault(backupVault, password);
        }

        const hint = typeof payload.hint === 'string' ? payload.hint.trim() : '';
        const envelope: WalletBackupEnvelope = {
            format: 'taoapp-wallet-backup',
            version: backupVault.version,
            createdAt: new Date().toISOString(),
            accountCount: backupAccounts.length,
            vault,
        };
        if (hint) envelope.hint = hint;
        return envelope;
    });
}

/** A Pure Proxy's creation metadata in every network of the vault that keeps one; none, undefined. */
function pureProxyMetasOf(
    vault: VaultPlaintext,
    address: string,
): Record<string, Pick<NetworkScopedData, 'pureProxyMetas'>> | undefined {
    const entries = Object.entries(vault.networkData ?? {}).flatMap(([genesis, data]) => {
        const metas = (data.pureProxyMetas ?? []).filter((meta) => meta.address === address);
        return metas.length > 0 ? [[genesis, { pureProxyMetas: metas }] as const] : [];
    });
    return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

/**
 * One account sealed for the mobile app with a fresh confirmation code. Authorised like a seed
 * export — unlocked wallet, then password or passkey — because the sealed account carries its key.
 */
export async function exportAccountTransfer(
    ctx: WalletControllerContext,
    payload: ExportAccountTransferPayload,
): Promise<ExportAccountTransferResult> {
    ctx.requireInitialized();
    ctx.vault.requireUnlockedState();

    const address = assertString(payload.address, 'Address');

    await ctx.verifyAuthForTransaction(payload.password, payload.passkeyPrfOutput);

    const encrypted = ctx.vault.requireVault();
    const session = ctx.vault.requireUnlockSession();
    const plainVault = await decryptVaultWithSession(encrypted, session);
    const account = plainVault.accounts.find((a) => a.address === address);
    // Every account goes as it is stored; the phone decides what it can do with it.
    if (!account) throw new Error('Account not found.');

    // A Pure Proxy goes with its creation metadata, network by network: the phone proves the
    // account by it and needs it to destroy the account later.
    const pureMetas =
        account.signer.kind === KIND.pure_proxy ? pureProxyMetasOf(plainVault, account.address) : undefined;

    const code = generateTransferCode();
    const version = compatiblePlaintextVersion([account]);
    const vault = await encryptVault(
        {
            version,
            accounts: [account],
            ...(pureMetas ? { networkData: pureMetas } : {}),
        },
        code,
    );
    return {
        envelope: {
            format: ACCOUNT_TRANSFER_FORMAT,
            version,
            createdAt: new Date().toISOString(),
            accountCount: 1,
            vault,
        },
        code,
    };
}

/** Wipes vault and site permissions after password check. */
export async function deleteWallet(ctx: WalletControllerContext, payload: DeleteWalletPayload): Promise<PopupState> {
    ctx.requireInitialized();

    const password = String(payload?.password ?? '').trim();
    if (password) {
        ctx.vault.requireVault();
    }

    await ctx.permissionCoordinator.deleteWallet(password || undefined);
    try {
        await ctx.vault.clearUnlockSession();
    } catch (error) {
        debug('[wallet]', 'clear unlock session after wallet deletion failed', errDetail(error));
    }
    await clearPasskeyAfterWalletLifecycleCommit(ctx);
    await clearWalletScopedLocalStateAfterCommit();
    await persistLockoutAfterWalletLifecycleCommit(ctx);
    ctx.lastNetwork = { ...DEFAULT_NETWORK };
    await resetWalletScopedSessionAfterCommit(null);
    return ctx.getPopupState();
}

/** Replaces the vault from an encrypted backup file. */
export async function restoreBackup(ctx: WalletControllerContext, payload: RestoreBackupPayload): Promise<PopupState> {
    ctx.requireInitialized();

    if (!payload?.backup || typeof payload.backup !== 'object') {
        throw new Error('Backup file is invalid.');
    }
    if (payload.backup.format !== 'taoapp-wallet-backup') {
        throw new Error('Unsupported backup format.');
    }
    if (payload.backup.version !== 1 && payload.backup.version !== 2) {
        throw new Error('Unsupported backup version.');
    }

    const backupPassword = assertString(payload.password, 'Password');
    const backupVault = validateEncryptedVault(payload.backup.vault);
    // Normalize on restore: keep only known-network data (Finney + Testnet), drop custom.
    // SSOT: same helper used by exportBackup.
    const decoded = await decryptVault(backupVault, backupPassword);
    if (decoded.version !== payload.backup.version) throw new Error('Backup versions do not match.');
    const decryptedVault = withRestorableNetwork(
        normalizeVaultForBackup({ ...decoded, version: VAULT_PLAINTEXT_VERSION }),
    );

    let reEncrypted: EncryptedVault;
    const savedSession = !payload.newPassword ? ctx.vault.unlockSession : null;

    if (payload.newPassword) {
        const newPassword = assertString(payload.newPassword, 'New password');
        assertNewPassword(newPassword);
        reEncrypted = await encryptVault(decryptedVault, newPassword);
    } else {
        if (!savedSession) {
            throw new Error('Wallet must be unlocked to keep current password.');
        }
        reEncrypted = await encryptVaultWithSession(decryptedVault, savedSession);
    }

    let nextSession;
    if (payload.newPassword) {
        nextSession = await createUnlockSession(payload.newPassword, reEncrypted);
    } else {
        nextSession = savedSession;
    }
    if (!nextSession) {
        throw new Error('Wallet must be unlocked to keep current password.');
    }
    await ctx.permissionCoordinator.replaceWalletVault(reEncrypted, decryptedVault, nextSession);
    await finalizeWalletReplacementAfterCommit(ctx);

    return ctx.getPopupState();
}

/** Re-encrypts the vault with a new password. */
export async function changePassword(
    ctx: WalletControllerContext,
    payload: ChangePasswordPayload,
): Promise<PopupState> {
    ctx.requireInitialized();
    ctx.vault.requireUnlockedState();

    const currentPassword = assertString(payload.currentPassword, 'Current password');
    const newPassword = assertString(payload.newPassword, 'New password');
    assertNewPassword(newPassword);

    if (ctx.permissionState?.getSnapshot().pending) {
        await ctx.permissionCoordinator.reconcile();
    }
    await ctx.vault.runExclusiveVaultMaintenance(async () => {
        const encrypted = ctx.vault.requireVault();
        const session = ctx.vault.requireUnlockSession();
        const vault = await decryptVaultWithSession(encrypted, session);
        await decryptVault(encrypted, currentPassword);

        const upgraded = await upgradeSessionIterations(newPassword, vault, encrypted);
        await ctx.vault.persistEncryptedVaultCandidate(upgraded.encryptedVault);
        ctx.vault.encryptedVault = upgraded.encryptedVault;
        ctx.vault.unlockSession = upgraded.session;
        try {
            await ctx.vault.persistUnlockSession();
        } catch (error) {
            debug('[wallet]', 'persist unlock session after password change failed', errDetail(error));
        }
        try {
            await ctx.vault.clearPasskeyBlob();
        } catch (error) {
            debug('[wallet]', 'clear passkey after password change failed', errDetail(error));
        }
    });

    return ctx.getPopupState();
}
