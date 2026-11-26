import { deriveProfileAddress } from '../../platform/subtensor-crypto/recovery';
import { CRYPTO_PROFILES, isCryptoProfile, withCryptoKey, type CryptoProfile } from '../../platform/subtensor-crypto';
import { getChainHandle, RPC_METHODS } from '../chain';
import { requireCryptoNetworkProfiles } from '../chain/authorization';
import { debug, errDetail } from '../../shared/logger';
import { recoverySecret } from '../../domain/subtensor-crypto/recovery';
import { decryptVaultWithSession } from '../../domain/crypto';
import { findAccountByAddress } from '../../shared/identity';
import { decodeAddress } from '@polkadot/util-crypto';
import { u8aEq } from '@polkadot/util';
/**
 * Background controller: accounts RPC handlers and helpers.
 */
import type { ControllerContext } from './context';
import { assertString } from '../../shared/guards';
import { DEFAULT_CRYPTO_TYPE, SDK_INITIAL_GENERATION } from '../../shared/constants';
import type { PopupState } from '../../shared/types';
import {
    addMultisigAccountToVault,
    addWatchOnlyAccountToVault,
    deriveMultisigAddress,
    removeAccountFromVault,
    renameAccountInVault,
    setPinAccountInVault,
} from '../../domain/vault';
import { previewGeneratedAccount } from '../../domain/accounts';
import { isDevAccountAddress, findDevAccountName, toggleDevAccount, type DevControllerContext } from './dev';
import type { PermissionCoordinator } from '../permissions/coordinator';
import type {
    AddMultisigAccountPayload,
    AddWatchOnlyAccountPayload,
    DeriveMultisigPreviewPayload,
    DeriveMultisigPreviewResult,
    PreviewGenerateAccountPayload,
    PreviewGenerateAccountResult,
    RenameAccountPayload,
    RemoveAccountPayload,
} from '../../shared/messages';

type AccountsControllerContext = ControllerContext &
    DevControllerContext & {
        readonly permissionCoordinator: PermissionCoordinator;
    };

/** Profiles the active network can authorize now; unknown or unreachable state exposes none. */
export async function getAvailableCryptoProfiles(ctx: ControllerContext): Promise<CryptoProfile[]> {
    ctx.requireInitialized();
    const network = ctx.vault.unlockedState?.settings.network ?? ctx.lastNetwork;
    try {
        const chain = await getChainHandle(network.rpcEndpoint);
        const blockHash = (await chain.request(RPC_METHODS.chain_getFinalizedHead, [])) as string;
        const { profiles } = await requireCryptoNetworkProfiles(
            chain,
            blockHash,
            Object.keys(CRYPTO_PROFILES) as CryptoProfile[],
        );
        return profiles;
    } catch (err) {
        debug('[accounts]', 'Crypto profile availability unavailable', errDetail(err));
        return [];
    }
}

/** Public receiving data is derived on demand, never persisted with recovery. */
export async function getReceivingAddress(ctx: ControllerContext, payload: { address: string }): Promise<string> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    const account = ctx.resolveAccount(state, assertString(payload.address, 'Account address'));
    if (!account) throw new Error('Account not found.');
    if (!isCryptoProfile(account.cryptoType) || CRYPTO_PROFILES[account.cryptoType].mode === 'fixed')
        return account.address;
    const session = ctx.vault.requireUnlockSession();
    const encrypted = ctx.vault.requireVault();
    const revision = ctx.vault.signingSessionRevision;
    const assertActive = () => {
        if (
            ctx.vault.unlockSession !== session ||
            ctx.vault.encryptedVault !== encrypted ||
            ctx.vault.signingSessionRevision !== revision
        )
            throw Object.assign(new Error('Signing session changed.'), {
                i18nKey: 'accounts:messageAuthority.changed',
            });
    };
    const vault = await decryptVaultWithSession(encrypted, session);
    assertActive();
    const privateAccount = findAccountByAddress(vault.accounts, account.address);
    if (privateAccount?.signer.kind !== 'software' || !privateAccount.signer.recovery)
        throw Object.assign(new Error('Account recovery is unavailable.'), { i18nKey: 'accounts:recovery.invalid' });
    return withCryptoKey(
        account.cryptoType,
        recoverySecret(privateAccount.signer.recovery),
        SDK_INITIAL_GENERATION,
        (key) => {
            if (!u8aEq(key.accountId, decodeAddress(account.address)))
                throw Object.assign(new Error('Receiving identity mismatch.'), {
                    i18nKey: 'accounts:recovery.invalid',
                });
            return key.receivingAddress;
        },
        assertActive,
    );
}

/** Adds an on-chain multisig account to the vault. */
export async function addMultisigAccount(
    ctx: AccountsControllerContext,
    payload: AddMultisigAccountPayload,
): Promise<PopupState> {
    ctx.requireInitialized();
    ctx.vault.requireUnlockedState();

    const signatories = payload.signatories.map((value) => String(value).trim()).filter(Boolean);
    const threshold = Number(payload.threshold);
    if (threshold < 1 || threshold > signatories.length) {
        throw new Error(`Threshold must be between 1 and ${signatories.length}.`);
    }

    await ctx.vault.patchAndPersistVault((vault) => {
        const patched = addMultisigAccountToVault(vault, signatories, threshold, payload.label);
        return { patched, result: undefined };
    });

    return ctx.getPopupState();
}

/** Adds an address-only account row. */
export async function addWatchOnlyAccount(
    ctx: AccountsControllerContext,
    payload: AddWatchOnlyAccountPayload,
): Promise<PopupState> {
    ctx.requireInitialized();
    ctx.vault.requireUnlockedState();

    const address = assertString(payload.address, 'Address');

    await ctx.vault.patchAndPersistVault((vault) => {
        const patched = addWatchOnlyAccountToVault(vault, address, payload.label);
        return { patched, result: undefined };
    });

    return ctx.getPopupState();
}

/** Computes multisig address from signatories + threshold. */
export function deriveMultisigPreview(
    ctx: AccountsControllerContext,
    payload: DeriveMultisigPreviewPayload,
): DeriveMultisigPreviewResult {
    ctx.requireInitialized();
    const signatories = payload.signatories.map((value) => String(value).trim()).filter(Boolean);
    const threshold = Number(payload.threshold);
    if (threshold < 1 || threshold > signatories.length) {
        throw new Error(`Threshold must be between 1 and ${signatories.length}.`);
    }
    return { address: deriveMultisigAddress(signatories, threshold) };
}

/** Returns a mnemonic + address for onboarding preview. */
export async function previewGenerateAccount(
    ctx: AccountsControllerContext,
    payload?: PreviewGenerateAccountPayload,
): Promise<PreviewGenerateAccountResult> {
    ctx.requireInitialized();
    return previewGeneratedAccount(payload?.wordCount, payload?.cryptoType ?? DEFAULT_CRYPTO_TYPE, {
        deriveProfileAddress,
    });
}

/** Changes an account label in the vault. */
export async function renameAccount(
    ctx: AccountsControllerContext,
    payload: RenameAccountPayload,
): Promise<PopupState> {
    ctx.requireInitialized();
    ctx.vault.requireUnlockedState();

    const address = assertString(payload.address, 'Account address');
    if (isDevAccountAddress(address)) {
        throw new Error('Dev accounts cannot be renamed.');
    }
    const newLabel = assertString(payload.newLabel, 'New name');

    await ctx.permissionCoordinator.patchVaultAndRefreshProjection((vault) => {
        const patched = renameAccountInVault(vault, address, newLabel);

        return { patched, result: undefined };
    });

    return ctx.getPopupState();
}

/** Pins or unpins an account in the list. */
export async function togglePinAccount(
    ctx: AccountsControllerContext,
    payload: { address?: unknown; pinned?: unknown },
): Promise<PopupState> {
    ctx.requireInitialized();
    ctx.vault.requireUnlockedState();

    const address = assertString(payload.address, 'Address');
    const pinned = Boolean(payload.pinned);

    await ctx.vault.patchAndPersistVault((vault) => {
        const patched = setPinAccountInVault(vault, address, pinned);
        return { patched, result: undefined };
    });

    return ctx.getPopupState();
}

/** Removes an account and scrubs site permissions. */
export async function removeAccount(
    ctx: AccountsControllerContext,
    payload: RemoveAccountPayload,
): Promise<PopupState> {
    ctx.requireInitialized();
    ctx.vault.requireUnlockedState();

    const address = assertString(payload.address, 'Account address');

    const devName = findDevAccountName(address);
    if (devName && ctx.enabledDevAccounts.has(devName)) {
        return toggleDevAccount(ctx, { name: devName, enabled: false });
    }

    await ctx.permissionCoordinator.mutate((vault) => {
        const patched = removeAccountFromVault(
            vault,
            address,
            payload.force ?? false,
            ctx.vault.getCachedProxyRelationships(),
            payload.forceIgnorePureProxy,
        );

        return { patched, result: undefined };
    });

    return ctx.getPopupState();
}
