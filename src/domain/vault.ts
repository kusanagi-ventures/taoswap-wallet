import { VAULT_PLAINTEXT_VERSION } from '../shared/constants';
import type { Recovery } from './subtensor-crypto/types';
import type { SoftwareAccountOptions } from './subtensor-crypto/recovery';
/**
 * Vault CRUD: encrypt/decrypt, permissions, multisig/pure-proxy helpers on plaintext vault.
 */
import {
    BITTENSOR_SS58_PREFIX,
    DEFAULT_AUTO_LOCK_MINUTES,
    DEFAULT_CRYPTO_TYPE,
    DEFAULT_NETWORK,
    endpointRequiresDevMode,
    KNOWN_GENESIS_HASHES,
} from '../shared/constants';
import {
    nextSoftwareAccountIndex,
    nextVaultAccountIndex,
    softwareAccountLabel,
    vaultAccountLabel,
} from '../shared/account-labels';
import { normalizeOrigin, nowIso, createId } from '../shared/utils';
import type {
    AccountSigner,
    AccountType,
    EncryptedVault,
    NetworkConfig,
    NetworkScopedData,
    OriginPermission,
    PendingAnnouncement,
    PendingOperation,
    PureProxyMeta,
    ProxyRelationship,
    VaultAccount,
    VaultPlaintext,
    WalletSettings,
} from '../shared/types';
import { isPureProxy, KIND } from '../shared/types';
import { findAccountByAddress, accountAddressesEqual } from '../shared/identity';
import { ed25519, ristretto255 } from '@noble/curves/ed25519.js';
import { bnToU8a, compactAddLength, compactToU8a, stringToU8a, u8aConcat, u8aSorted } from '@polkadot/util';
import { blake2AsU8a, createKeyMulti, decodeAddress, encodeAddress } from '@polkadot/util-crypto';
import { debug, errDetail } from '../shared/logger';
import { decodeKeyJson, isKeyJsonImportError, keyJsonImportDuplicateError, KeyJsonImportError } from './key-json';

export const EMPTY_NETWORK_DATA: NetworkScopedData = {
    proxyRelationships: [],
    pendingAnnouncements: [],
    pendingOperations: [],
    pureProxyMetas: [],
    multisigCallDataCache: {},
    announcementCallDataCache: {},
    regularProxySyncCheckedAt: {},
    pureProxySyncCheckedAt: {},
};

export function getNetworkDataForHash(vault: VaultPlaintext, hash: string): NetworkScopedData {
    return vault.networkData[hash] ?? EMPTY_NETWORK_DATA;
}

export function withNetworkDataForHash(
    vault: VaultPlaintext,
    hash: string,
    updater: (data: NetworkScopedData) => NetworkScopedData,
): VaultPlaintext {
    const current = vault.networkData[hash] ?? { ...EMPTY_NETWORK_DATA };
    return {
        ...vault,
        networkData: {
            ...vault.networkData,
            [hash]: updater(current),
        },
    };
}

export function withGenesisHash(vault: VaultPlaintext, genesisHash: string): VaultPlaintext {
    if (vault.settings.network.genesisHash === genesisHash) return vault;
    return {
        ...vault,
        settings: { ...vault.settings, network: { ...vault.settings.network, genesisHash } },
    };
}

export function getNetworkData(vault: VaultPlaintext): NetworkScopedData {
    return getNetworkDataForHash(vault, vault.settings.network.genesisHash);
}

export function withNetworkData(
    vault: VaultPlaintext,
    updater: (data: NetworkScopedData) => NetworkScopedData,
): VaultPlaintext {
    return withNetworkDataForHash(vault, vault.settings.network.genesisHash, updater);
}

export function withAllNetworkData(
    vault: VaultPlaintext,
    updater: (data: NetworkScopedData, hash: string) => NetworkScopedData,
): VaultPlaintext {
    const updated: Record<string, NetworkScopedData> = {};
    for (const [hash, data] of Object.entries(vault.networkData)) {
        updated[hash] = updater(data, hash);
    }
    return { ...vault, networkData: updated };
}

/**
 * Produces a backup-safe copy of the vault: keeps network-scoped data for all known networks
 * (Finney, Testnet) and drops custom-network entries. If the active network is not a known
 * network, resets to the default Finney network so a restored wallet lands on a known chain.
 */
export function normalizeVaultForBackup(vault: VaultPlaintext): VaultPlaintext {
    const networkData: Record<string, NetworkScopedData> = {};
    for (const [hash, data] of Object.entries(vault.networkData)) {
        if (KNOWN_GENESIS_HASHES.has(hash)) {
            networkData[hash] = data;
        }
    }
    const network = KNOWN_GENESIS_HASHES.has(vault.settings.network.genesisHash)
        ? vault.settings.network
        : DEFAULT_NETWORK;
    return {
        ...vault,
        settings: { ...vault.settings, network },
        networkData,
    };
}

/** A restored node that only Developer Mode allows, such as a retired preset, gives way to the default network while it is off. */
export function withRestorableNetwork(vault: VaultPlaintext): VaultPlaintext {
    const { settings } = vault;
    if (settings.developerMode || !endpointRequiresDevMode(settings.network.rpcEndpoint)) return vault;
    return { ...vault, settings: { ...settings, network: DEFAULT_NETWORK } };
}

interface VaultRef {
    accounts: { id: string; address: string }[];
    permissions: Record<string, OriginPermission>;
}

export function prunePermissionsForAccountIds(
    permissions: Record<string, OriginPermission>,
    removedAccountIds: ReadonlySet<string>,
): Record<string, OriginPermission> {
    const next: Record<string, OriginPermission> = {};
    let changed = false;
    for (const [origin, permission] of Object.entries(permissions)) {
        const accountIds = [...new Set(permission.accountIds)].filter((accountId) => !removedAccountIds.has(accountId));
        if (accountIds.length === 0) {
            changed = true;
            continue;
        }
        const unchanged =
            accountIds.length === permission.accountIds.length &&
            accountIds.every((accountId, index) => accountId === permission.accountIds[index]);
        if (!unchanged) changed = true;
        next[origin] = unchanged ? permission : { ...permission, accountIds };
    }
    return changed ? next : permissions;
}
import { createGeneratedAccount, createImportedAccount } from './accounts';
import {
    createUnlockSession,
    decryptVaultWithSession,
    encryptVault,
    encryptVaultWithSession,
    assertNewPassword,
    type VaultUnlockSession,
} from './crypto';

function defaultSettings(): WalletSettings {
    return {
        autoLockMinutes: DEFAULT_AUTO_LOCK_MINUTES,
        network: { ...DEFAULT_NETWORK },
    };
}

function bumpUpdatedAt(vault: VaultPlaintext): VaultPlaintext {
    return {
        ...vault,
        updatedAt: nowIso(),
    };
}

function ensureAccountUniqueness(vault: VaultPlaintext, account: VaultAccount): void {
    const duplicate = vault.accounts.find((item) => item.address === account.address);

    if (duplicate) {
        throw new Error('This account already exists in the vault.');
    }
}

function createPlainVault(account: VaultAccount): VaultPlaintext {
    const timestamp = nowIso();

    return {
        version: VAULT_PLAINTEXT_VERSION,
        updatedAt: timestamp,
        settings: defaultSettings(),
        accounts: [account],
        permissions: {},
        networkData: {},
    };
}

function createLedgerAccount(params: {
    label?: string;
    address: string;
    publicKeyHex: string;
    derivationPath: string;
    ledgerAccountIndex: number;
    ledgerAddressOffset: number;
    ledgerDeviceName?: string;
    ledgerKeyHint?: string;
}): VaultAccount {
    return {
        id: `acct_${crypto.randomUUID().replace(/-/g, '')}`,
        label: params.label?.trim() || `Ledger ${params.ledgerAccountIndex}`,
        address: params.address,
        createdAt: nowIso(),
        signer: {
            kind: KIND.ledger,
            publicKeyHex: params.publicKeyHex,
            derivationPath: params.derivationPath,
            ledgerAccountIndex: params.ledgerAccountIndex,
            ledgerAddressOffset: params.ledgerAddressOffset,
            ...(params.ledgerDeviceName ? { ledgerDeviceName: params.ledgerDeviceName } : {}),
            ...(params.ledgerKeyHint ? { ledgerKeyHint: params.ledgerKeyHint } : {}),
        },
    };
}

export async function createVaultWithGeneratedAccount(
    password: string,
    label?: string,
    cryptoType: AccountType = DEFAULT_CRYPTO_TYPE,
    options: SoftwareAccountOptions = {},
): Promise<{ encryptedVault: EncryptedVault; vault: VaultPlaintext; mnemonic: string }> {
    assertNewPassword(password);
    const account = await createGeneratedAccount(label, cryptoType, options);
    const vault = createPlainVault(account);

    if (account.signer.kind !== KIND.software) throw new Error('Expected software account.');
    return {
        encryptedVault: await encryptVault(vault, password),
        vault,
        mnemonic:
            account.signer.mnemonic ??
            (account.signer.recovery?.kind === 'mnemonic' ? account.signer.recovery.phrase : ''),
    };
}

export async function createVaultWithImportedAccount(
    mnemonic: string | Recovery,
    password: string,
    label?: string,
    cryptoType: AccountType = DEFAULT_CRYPTO_TYPE,
    options: SoftwareAccountOptions = {},
): Promise<{ encryptedVault: EncryptedVault; vault: VaultPlaintext }> {
    assertNewPassword(password);
    const account = await createImportedAccount(mnemonic, label, cryptoType, options);
    const vault = createPlainVault(account);

    return {
        encryptedVault: await encryptVault(vault, password),
        vault,
    };
}

export async function createVaultWithLedgerAccount(
    password: string,
    params: {
        label?: string;
        address: string;
        publicKeyHex: string;
        derivationPath: string;
        ledgerAccountIndex: number;
        ledgerAddressOffset: number;
        ledgerDeviceName?: string;
        ledgerKeyHint?: string;
    },
): Promise<{ encryptedVault: EncryptedVault; vault: VaultPlaintext }> {
    assertNewPassword(password);
    const account = createLedgerAccount(params);
    const vault = createPlainVault(account);

    return {
        encryptedVault: await encryptVault(vault, password),
        vault,
    };
}

export async function createVaultWithQrSignerAccount(
    password: string,
    params: {
        label?: string;
        address: string;
        publicKeyHex: string;
        cryptoType: AccountType;
    },
): Promise<{ encryptedVault: EncryptedVault; vault: VaultPlaintext }> {
    if (params.cryptoType !== 'sr25519' && params.cryptoType !== 'ed25519')
        throw new Error('Unsupported QR signer crypto type.');
    assertNewPassword(password);
    const account: VaultAccount = {
        id: createId('acct'),
        label: params.label?.trim() || vaultAccountLabel(1),
        address: params.address,
        createdAt: nowIso(),
        cryptoType: params.cryptoType,
        signer: {
            kind: KIND.qr_signer,
            publicKeyHex: params.publicKeyHex,
        },
    };
    const vault = createPlainVault(account);
    return {
        encryptedVault: await encryptVault(vault, password),
        vault,
    };
}

export interface UnlockVaultResult {
    vault: VaultPlaintext;
    session: VaultUnlockSession;
}

export async function unlockVault(encryptedVault: EncryptedVault, password: string): Promise<UnlockVaultResult> {
    const session = await createUnlockSession(password, encryptedVault);
    const vault = await decryptVaultWithSession(encryptedVault, session);

    return {
        vault,
        session,
    };
}

export async function lockVaultWithSession(
    vault: VaultPlaintext,
    session: VaultUnlockSession,
    encryptedVault?: EncryptedVault,
): Promise<EncryptedVault> {
    return encryptVaultWithSession(vault, session, encryptedVault);
}

export async function addGeneratedAccountToVault(
    vault: VaultPlaintext,
    label?: string,
    cryptoType: AccountType = DEFAULT_CRYPTO_TYPE,
    options: SoftwareAccountOptions = {},
): Promise<{ vault: VaultPlaintext; mnemonic: string; address: string }> {
    const account = await createGeneratedAccount(
        label || softwareAccountLabel(nextSoftwareAccountIndex(vault.accounts.length)),
        cryptoType,
        options,
    );
    ensureAccountUniqueness(vault, account);

    const next = bumpUpdatedAt({
        ...vault,
        accounts: [...vault.accounts, account],
    });

    if (account.signer.kind !== KIND.software) throw new Error('Expected software account.');
    return {
        vault: next,
        mnemonic:
            account.signer.mnemonic ??
            (account.signer.recovery?.kind === 'mnemonic' ? account.signer.recovery.phrase : ''),
        address: account.address,
    };
}

export async function addImportedAccountToVault(
    vault: VaultPlaintext,
    mnemonic: string | Recovery,
    label?: string,
    cryptoType: AccountType = DEFAULT_CRYPTO_TYPE,
    options: SoftwareAccountOptions = {},
): Promise<VaultPlaintext> {
    const account = await createImportedAccount(
        mnemonic,
        label || softwareAccountLabel(nextSoftwareAccountIndex(vault.accounts.length)),
        cryptoType,
        options,
    );
    ensureAccountUniqueness(vault, account);

    return bumpUpdatedAt({
        ...vault,
        accounts: [...vault.accounts, account],
    });
}

/** Adds one verified password-protected PolkadotJS-compatible key JSON export. */
export async function addKeyJsonAccountToVault(
    vault: VaultPlaintext,
    encryptedJson: string,
    password: string,
    label?: string,
): Promise<{ vault: VaultPlaintext; address: string }> {
    try {
        const decoded = decodeKeyJson(encryptedJson, password);
        const patched = await addImportedAccountToVault(vault, decoded.secret, label, decoded.cryptoType);
        const account = patched.accounts.at(-1);
        if (!account) throw new KeyJsonImportError('invalid_key');
        return { vault: patched, address: account.address };
    } catch (error) {
        if (isKeyJsonImportError(error)) {
            debug('[key-json]', 'key JSON vault import failed', error.category);
            throw error;
        }
        if (error instanceof Error && error.message === 'This account already exists in the vault.') {
            debug('[key-json]', 'key JSON vault import failed', 'duplicate');
            throw keyJsonImportDuplicateError();
        }
        debug('[key-json]', 'key JSON vault import failed', 'invalid_key');
        throw new KeyJsonImportError('invalid_key');
    }
}

export function addLedgerAccountToVault(
    vault: VaultPlaintext,
    params: {
        label?: string;
        address: string;
        publicKeyHex: string;
        derivationPath: string;
        ledgerAccountIndex: number;
        ledgerAddressOffset: number;
        ledgerDeviceName?: string;
        ledgerKeyHint?: string;
    },
): VaultPlaintext {
    const existing = vault.accounts.find((a) => a.address === params.address);
    if (existing) {
        if (existing.signer.kind === KIND.watch_only) {
            return upgradeAccountSigner(
                vault,
                params.address,
                {
                    kind: KIND.ledger,
                    publicKeyHex: params.publicKeyHex,
                    derivationPath: params.derivationPath,
                    ledgerAccountIndex: params.ledgerAccountIndex,
                    ledgerAddressOffset: params.ledgerAddressOffset,
                    ...(params.ledgerDeviceName ? { ledgerDeviceName: params.ledgerDeviceName } : {}),
                    ...(params.ledgerKeyHint ? { ledgerKeyHint: params.ledgerKeyHint } : {}),
                },
                params.label,
            );
        }
        throw new Error('An account with this address already exists.');
    }

    const account = createLedgerAccount({
        ...params,
        label: params.label || `Ledger ${params.ledgerAccountIndex}`,
    });

    return bumpUpdatedAt({
        ...vault,
        accounts: [...vault.accounts, account],
    });
}

export function addQrSignerAccountToVault(
    vault: VaultPlaintext,
    params: {
        label?: string;
        address: string;
        publicKeyHex: string;
        cryptoType: AccountType;
    },
): VaultPlaintext {
    if (params.cryptoType !== 'sr25519' && params.cryptoType !== 'ed25519')
        throw new Error('Unsupported QR signer crypto type.');
    const existing = vault.accounts.find((a) => a.address === params.address);
    if (existing) {
        if (existing.signer.kind === KIND.watch_only) {
            return upgradeAccountSigner(
                vault,
                params.address,
                {
                    kind: KIND.qr_signer,
                    publicKeyHex: params.publicKeyHex,
                },
                params.label,
                params.cryptoType,
            );
        }
        throw new Error('An account with this address already exists.');
    }

    const account: VaultAccount = {
        id: createId('acct'),
        label: params.label?.trim() || vaultAccountLabel(nextVaultAccountIndex(vault.accounts)),
        address: params.address,
        createdAt: nowIso(),
        cryptoType: params.cryptoType,
        signer: {
            kind: KIND.qr_signer,
            publicKeyHex: params.publicKeyHex,
        },
    };

    return bumpUpdatedAt({
        ...vault,
        accounts: [...vault.accounts, account],
    });
}

export function addMultisigAccountToVault(
    vault: VaultPlaintext,
    signatories: string[],
    threshold: number,
    label?: string,
): VaultPlaintext {
    if (threshold < 1 || threshold > signatories.length) {
        throw new Error(`Threshold must be between 1 and ${signatories.length}.`);
    }
    if (signatories.length < 2) {
        throw new Error('At least 2 signatories are required.');
    }
    if (signatories.length > 100) {
        throw new Error('Maximum 100 signatories.');
    }
    const normalized = signatories.map((value) => value.trim()).filter(Boolean);
    if (new Set(normalized).size !== normalized.length) {
        throw new Error('Duplicate signatories are not allowed.');
    }

    const publicKey = createKeyMulti(normalized, threshold);
    const address = encodeAddress(publicKey, BITTENSOR_SS58_PREFIX);
    const account: VaultAccount = {
        id: `acct_${crypto.randomUUID().replace(/-/g, '')}`,
        label: label?.trim() || `Multisig ${threshold}/${normalized.length}`,
        address,
        createdAt: nowIso(),
        signer: { kind: KIND.multisig, signatories: normalized, threshold },
    };
    ensureAccountUniqueness(vault, account);
    return bumpUpdatedAt({
        ...vault,
        accounts: [...vault.accounts, account],
    });
}

export function addWatchOnlyAccountToVault(vault: VaultPlaintext, address: string, label?: string): VaultPlaintext {
    const trimmed = address.trim();
    if (!trimmed) throw new Error('Address is required.');

    let publicKey: Uint8Array;
    try {
        publicKey = decodeAddress(trimmed);
    } catch (err) {
        debug('[vault]', 'decode SS58 address failed', errDetail(err));
        throw new Error('Invalid SS58 address.');
    }
    const normalizedAddress = encodeAddress(publicKey, BITTENSOR_SS58_PREFIX);

    const account: VaultAccount = {
        id: `acct_${crypto.randomUUID().replace(/-/g, '')}`,
        label: label?.trim() || 'Watch only',
        address: normalizedAddress,
        createdAt: nowIso(),
        signer: { kind: KIND.watch_only },
    };
    ensureAccountUniqueness(vault, account);
    return bumpUpdatedAt({
        ...vault,
        accounts: [...vault.accounts, account],
    });
}

export function addPureProxyAccount(
    vault: VaultPlaintext,
    address: string,
    meta: PureProxyMeta,
    label?: string,
): { vault: VaultPlaintext; account: VaultAccount } {
    const trimmed = address.trim();
    if (!trimmed) throw new Error('Address is required.');

    let publicKey: Uint8Array;
    try {
        publicKey = decodeAddress(trimmed);
    } catch (err) {
        debug('[vault]', 'decode SS58 address failed', errDetail(err));
        throw new Error('Invalid SS58 address.');
    }
    const normalizedAddress = encodeAddress(publicKey, BITTENSOR_SS58_PREFIX);

    const existing = vault.accounts.find((a) => a.address === normalizedAddress);
    if (existing) {
        if (existing.signer.kind === KIND.watch_only) {
            return upgradeAccountToPureProxy(vault, normalizedAddress, meta, label);
        }
        throw new Error('An account with this address already exists.');
    }

    const account: VaultAccount = {
        id: `acct_${crypto.randomUUID().replace(/-/g, '')}`,
        label: label?.trim() || 'Pure Proxy',
        address: normalizedAddress,
        createdAt: nowIso(),
        signer: { kind: KIND.pure_proxy },
    };
    const withAccount = bumpUpdatedAt({
        ...vault,
        accounts: [...vault.accounts, account],
    });
    const updated = withNetworkData(withAccount, (nd) => ({
        ...nd,
        pureProxyMetas: [...nd.pureProxyMetas, { ...meta, address: normalizedAddress }],
    }));
    return { vault: updated, account };
}

/** Replace the stored creation metadata of an existing pure-proxy account (network-scoped). */
export function updatePureProxyMeta(vault: VaultPlaintext, address: string, meta: PureProxyMeta): VaultPlaintext {
    const target = vault.accounts.find((a) => a.address === address);
    if (!target) throw new Error('Account not found.');
    return withNetworkData(bumpUpdatedAt(vault), (nd) => ({
        ...nd,
        pureProxyMetas: [...nd.pureProxyMetas.filter((m) => m.address !== address), { ...meta, address }],
    }));
}

export function upgradeAccountSigner(
    vault: VaultPlaintext,
    address: string,
    newSigner: AccountSigner,
    label?: string,
    cryptoType?: AccountType,
): VaultPlaintext {
    const target = vault.accounts.find((a) => a.address === address);
    if (!target) throw new Error('Account not found.');
    if (target.signer.kind !== KIND.watch_only) {
        throw new Error('Can only upgrade watch only accounts.');
    }
    return bumpUpdatedAt({
        ...vault,
        accounts: vault.accounts.map((a) =>
            a.address === address
                ? { ...a, signer: newSigner, label: label?.trim() || a.label, ...(cryptoType ? { cryptoType } : {}) }
                : a,
        ),
    });
}

export function upgradeAccountToPureProxy(
    vault: VaultPlaintext,
    address: string,
    meta: PureProxyMeta,
    label?: string,
): { vault: VaultPlaintext; account: VaultAccount } {
    const target = vault.accounts.find((a) => a.address === address);
    if (!target) throw new Error('Account not found.');
    if (target.signer.kind !== KIND.watch_only && target.signer.kind !== KIND.pure_proxy) {
        throw new Error('Can only upgrade watch only accounts to Pure Proxy.');
    }
    const upgraded: VaultAccount = {
        ...target,
        label: label?.trim() || target.label,
        signer: { kind: KIND.pure_proxy },
    };
    const withUpgraded = bumpUpdatedAt({
        ...vault,
        accounts: vault.accounts.map((a) => (a.address === address ? upgraded : a)),
    });
    const updated = withNetworkData(withUpgraded, (nd) => ({
        ...nd,
        pureProxyMetas: [...nd.pureProxyMetas.filter((m) => m.address !== address), { ...meta, address }],
    }));
    return { vault: updated, account: upgraded };
}

export function deriveMultisigAddress(signatories: string[], threshold: number): string {
    const normalized = signatories.map((value) => value.trim()).filter(Boolean);
    const publicKey = createKeyMulti(normalized, threshold);
    return encodeAddress(publicKey, BITTENSOR_SS58_PREFIX);
}

const SAFE_MULTISIG_DOMAIN = 'subtensor/safe-multisig/v1';
const SAFE_DERIVATION_ATTEMPTS = 64;

/** Whether the runtime reads these bytes as an Ed25519 or an Sr25519 public key. */
function encodesPublicKey(account: Uint8Array): boolean {
    const reads = (decode: () => unknown) => {
        try {
            decode();
            return true;
        } catch {
            return false;
        }
    };
    return reads(() => ed25519.Point.fromBytes(account, true)) || reads(() => ristretto255.Point.fromBytes(account));
}

/** The account behind the `_safe` calls of a multisig: the first hash of its signatories that is no public key. */
export function deriveSafeMultisigAddress(signatories: string[], threshold: number): string {
    const manifest = u8aConcat(
        compactAddLength(stringToU8a(SAFE_MULTISIG_DOMAIN)),
        compactToU8a(signatories.length),
        ...u8aSorted(signatories.map((address) => decodeAddress(address))),
        bnToU8a(threshold, { bitLength: 16, isLe: true }),
    );
    for (let attempt = 0; attempt < SAFE_DERIVATION_ATTEMPTS; attempt++) {
        const account = blake2AsU8a(u8aConcat(manifest, [attempt]));
        if (!encodesPublicKey(account)) return encodeAddress(account, BITTENSOR_SS58_PREFIX);
    }
    throw new Error('The account of this multisig could not be derived.');
}

export function renameAccountInVault(vault: VaultPlaintext, address: string, newLabel: string): VaultPlaintext {
    const trimmed = newLabel.trim();
    if (!trimmed) throw new Error('Account name cannot be empty.');

    const target = vault.accounts.find((a) => a.address === address);
    if (!target) throw new Error('Account not found.');

    return bumpUpdatedAt({
        ...vault,
        accounts: vault.accounts.map((a) => (a.address === address ? { ...a, label: trimmed } : a)),
    });
}

export function setPinAccountInVault(vault: VaultPlaintext, address: string, pinned: boolean): VaultPlaintext {
    const target = vault.accounts.find((a) => a.address === address);
    if (!target) throw new Error('Account not found.');

    if (!pinned) {
        const pinnedCount = vault.accounts.filter((a) => a.pinned !== false).length;
        if (pinnedCount <= 1) throw new Error('At least one account must be pinned.');
    }

    return bumpUpdatedAt({
        ...vault,
        accounts: vault.accounts.map((a) => (a.address === address ? { ...a, pinned: pinned ? undefined : false } : a)),
    });
}

export function removeAccountFromVault(
    vault: VaultPlaintext,
    address: string,
    force = false,
    externalRelationships?: ProxyRelationship[],
    forceIgnorePureProxy?: boolean,
): VaultPlaintext {
    const target = vault.accounts.find((a) => a.address === address);
    if (!target) {
        throw new Error('Account not found.');
    }

    if (!force) {
        const vaultRels = Object.values(vault.networkData).flatMap((nd) => nd.proxyRelationships);
        const allRelationships = [...vaultRels, ...(externalRelationships ?? [])];

        if (!forceIgnorePureProxy) {
            const controlledPures = allRelationships.filter(
                (r) => r.kind === KIND.pure_proxy && r.delegateAddress === address,
            );
            if (controlledPures.length > 0) {
                const pureAddresses = controlledPures.map((r) => r.realAddress);
                const existingPures = vault.accounts.filter((a) => pureAddresses.includes(a.address) && isPureProxy(a));
                if (existingPures.length > 0) {
                    const addrs = existingPures.map((a) => a.address).join(', ');
                    throw new Error(
                        `Cannot remove this account. It controls Pure Proxy account(s): ${addrs}. Kill or transfer Pure Proxies first.`,
                    );
                }
            }
        }

        if (isPureProxy(target)) {
            const linkedMultisigs = allRelationships.filter(
                (r) => r.kind === KIND.pure_proxy && r.realAddress === target.address,
            );
            const multisigDelegates = linkedMultisigs
                .map((r) =>
                    vault.accounts.find((a) => a.address === r.delegateAddress && a.signer.kind === KIND.multisig),
                )
                .filter(Boolean);
            if (multisigDelegates.length > 0) {
                const names = multisigDelegates.map((m) => m!.label || m!.address).join(', ');
                throw new Error(
                    `Cannot remove this Pure Proxy. It is linked to: ${names}. Remove it from the multisig first.`,
                );
            }
        }
    }

    const accounts = vault.accounts.filter((a) => a.address !== address);

    const cleaned = withAllNetworkData(vault, (nd) => ({
        ...nd,
        proxyRelationships: nd.proxyRelationships.filter(
            (r) => r.delegateAddress !== address && r.realAddress !== address,
        ),
        pendingAnnouncements: nd.pendingAnnouncements.filter(
            (a) => a.delegateAddress !== address && a.realAddress !== address,
        ),
        pendingOperations: nd.pendingOperations.filter(
            (op) =>
                op.kind !== KIND.pure_proxy_setup ||
                (op.data.pureAddress !== address && op.data.controllerAddress !== address),
        ),
        pureProxyMetas: nd.pureProxyMetas.filter((m) => m.address !== address),
    }));

    const permissions = prunePermissionsForAccountIds(vault.permissions, new Set([target.id]));

    return bumpUpdatedAt({ ...cleaned, accounts, permissions });
}

export function addDevAccountToVault(
    vault: VaultPlaintext,
    name: string,
    address: string,
    label: string,
): VaultPlaintext {
    const existing = vault.accounts.find((a) => a.address === address);
    if (existing) return vault;

    const account: VaultAccount = {
        id: `dev-${name}`,
        label,
        address,
        createdAt: new Date().toISOString(),
        signer: { kind: KIND.dev, name },
    };

    return bumpUpdatedAt({
        ...vault,
        accounts: [...vault.accounts, account],
    });
}

export function removeDevAccountFromVault(vault: VaultPlaintext, address: string): VaultPlaintext {
    const removedIds = new Set(
        vault.accounts
            .filter((account) => account.address === address && account.signer.kind === KIND.dev)
            .map((account) => account.id),
    );
    const filtered = vault.accounts.filter((a) => !(a.address === address && a.signer.kind === KIND.dev));
    if (filtered.length === vault.accounts.length) return vault;
    return bumpUpdatedAt({
        ...vault,
        accounts: filtered,
        permissions: prunePermissionsForAccountIds(vault.permissions, removedIds),
    });
}

export function removeAllDevAccountsFromVault(vault: VaultPlaintext): VaultPlaintext {
    const removedIds = new Set(
        vault.accounts.filter((account) => account.signer.kind === KIND.dev).map((account) => account.id),
    );
    const filtered = vault.accounts.filter((a) => a.signer.kind !== KIND.dev);
    if (filtered.length === vault.accounts.length) return vault;
    return bumpUpdatedAt({
        ...vault,
        accounts: filtered,
        permissions: prunePermissionsForAccountIds(vault.permissions, removedIds),
    });
}

export function allowOriginForAllAccounts(vault: VaultPlaintext, origin: string, appName?: string): VaultPlaintext {
    return allowOriginForAccountIds(
        vault,
        origin,
        vault.accounts.map((account) => account.id),
        appName,
    );
}

export function allowOriginForAccountIds(
    vault: VaultPlaintext,
    origin: string,
    accountIds: string[],
    appName?: string,
): VaultPlaintext {
    const normalizedOrigin = normalizeOrigin(origin);
    const timestamp = nowIso();
    const existing = vault.permissions[normalizedOrigin];
    const accountIdSet = new Set(vault.accounts.map((account) => account.id));
    const selectedIds = [...new Set(accountIds)].filter((id) => accountIdSet.has(id));

    if (selectedIds.length === 0) {
        throw new Error('Select at least one account to connect.');
    }

    const permission: OriginPermission = {
        origin: normalizedOrigin,
        accountIds: selectedIds,
        updatedAt: timestamp,
        appName: appName || existing?.appName,
    };

    return bumpUpdatedAt({
        ...vault,
        permissions: {
            ...vault.permissions,
            [normalizedOrigin]: permission,
        },
    });
}

export function getAllowedAccountIdsForOrigin(vault: VaultRef, origin: string): string[] {
    const permission = vault.permissions[normalizeOrigin(origin)];
    return permission ? permission.accountIds : [];
}

export function revokeOrigin(vault: VaultPlaintext, origin: string): VaultPlaintext {
    const normalizedOrigin = normalizeOrigin(origin);

    if (!vault.permissions[normalizedOrigin]) {
        return vault;
    }

    const permissions = { ...vault.permissions };
    delete permissions[normalizedOrigin];

    return bumpUpdatedAt({
        ...vault,
        permissions,
    });
}

export function isOriginAllowed(vault: VaultRef, origin: string): boolean {
    return Boolean(vault.permissions[normalizeOrigin(origin)]);
}

export function canOriginAccessAddress(vault: VaultRef, origin: string, address: string): boolean {
    const permission = vault.permissions[normalizeOrigin(origin)];
    if (!permission) return false;

    const account = findAccountByAddress(vault.accounts, address);
    if (!account) return false;

    return permission.accountIds.includes(account.id);
}

export function updateNetwork(vault: VaultPlaintext, network: NetworkConfig): VaultPlaintext {
    return bumpUpdatedAt({
        ...vault,
        settings: {
            ...vault.settings,
            network,
        },
    });
}

export function updateAutoLockMinutes(vault: VaultPlaintext, minutes: number): VaultPlaintext {
    return bumpUpdatedAt({
        ...vault,
        settings: {
            ...vault.settings,
            autoLockMinutes: Math.max(1, Math.floor(minutes)),
        },
    });
}

export function updateDeveloperMode(
    vault: VaultPlaintext,
    developerMode: boolean,
    autoDisableHours?: number,
    enabledAt?: string,
): VaultPlaintext {
    return bumpUpdatedAt({
        ...vault,
        settings: {
            ...vault.settings,
            developerMode,
            ...(autoDisableHours !== undefined ? { devModeAutoDisableHours: autoDisableHours } : {}),
            devModeEnabledAt: developerMode ? (enabledAt ?? new Date().toISOString()) : undefined,
            ...(!developerMode ? { verboseLogging: false, showTxCountdown: false } : {}),
        },
    });
}

export function updateVerboseLogging(vault: VaultPlaintext, enabled: boolean): VaultPlaintext {
    if (!vault.settings.developerMode) {
        return vault;
    }
    return bumpUpdatedAt({
        ...vault,
        settings: {
            ...vault.settings,
            verboseLogging: enabled,
        },
    });
}

export function updateShowTxCountdown(vault: VaultPlaintext, enabled: boolean): VaultPlaintext {
    if (!vault.settings.developerMode) {
        return vault;
    }
    return bumpUpdatedAt({
        ...vault,
        settings: {
            ...vault.settings,
            showTxCountdown: enabled,
        },
    });
}

export function addPendingAnnouncement(vault: VaultPlaintext, announcement: PendingAnnouncement): VaultPlaintext {
    return bumpUpdatedAt(
        withNetworkData(vault, (nd) => {
            // The chain keeps them by delegate: two may announce one call for one account.
            const isSame = (a: PendingAnnouncement) =>
                a.callHash === announcement.callHash &&
                accountAddressesEqual(a.realAddress, announcement.realAddress) &&
                accountAddressesEqual(a.delegateAddress, announcement.delegateAddress);
            const existing = nd.pendingAnnouncements.find(isSame);
            const filtered = nd.pendingAnnouncements.filter((a) => !isSame(a));
            const merged =
                existing && existing.callDataHex && !announcement.callDataHex
                    ? {
                          ...announcement,
                          callDataHex: existing.callDataHex,
                          description: existing.description,
                          decodedArgs: existing.decodedArgs,
                      }
                    : announcement;
            const updatedCache = merged.callDataHex
                ? { ...(nd.announcementCallDataCache ?? {}), [merged.callHash]: merged.callDataHex }
                : (nd.announcementCallDataCache ?? {});
            return { ...nd, pendingAnnouncements: [...filtered, merged], announcementCallDataCache: updatedCache };
        }),
    );
}

export function assertNoDuplicateAnnouncement(
    pendingAnnouncements: readonly PendingAnnouncement[],
    realAddress: string,
    delegateAddress: string,
    callHash: string,
): void {
    const existing = pendingAnnouncements.find(
        (a) =>
            a.callHash === callHash &&
            accountAddressesEqual(a.realAddress, realAddress) &&
            accountAddressesEqual(a.delegateAddress, delegateAddress),
    );
    if (existing) {
        throw new Error('An identical pending announcement already exists. Cancel or execute the existing one first.');
    }
}

export function removePendingAnnouncement(vault: VaultPlaintext, announcementId: string): VaultPlaintext {
    return bumpUpdatedAt(
        withNetworkData(vault, (nd) => {
            const removed = nd.pendingAnnouncements.find((a) => a.id === announcementId);
            const pendingAnnouncements = nd.pendingAnnouncements.filter((a) => a.id !== announcementId);
            // Drop the removed announcement's cached call data, unless another surviving
            // announcement still references the same callHash (shared inner call).
            let announcementCallDataCache = nd.announcementCallDataCache;
            if (
                removed &&
                announcementCallDataCache &&
                announcementCallDataCache[removed.callHash] !== undefined &&
                !pendingAnnouncements.some((a) => a.callHash === removed.callHash)
            ) {
                const next = { ...announcementCallDataCache };
                delete next[removed.callHash];
                announcementCallDataCache = next;
            }
            return { ...nd, pendingAnnouncements, announcementCallDataCache };
        }),
    );
}

export function updateAnnouncementStatus(
    vault: VaultPlaintext,
    announcementId: string,
    status: PendingAnnouncement['status'],
    confirmedOnChain?: true,
    announcedAtBlock?: number,
): VaultPlaintext {
    // Only overwrite announcedAtBlock with a real on-chain height (> 0). This heals stale
    // values left by crash-safe persistence (0) without clobbering a known height with a
    // placeholder when the caller omits it.
    const syncHeight = typeof announcedAtBlock === 'number' && announcedAtBlock > 0;
    return bumpUpdatedAt(
        withNetworkData(vault, (nd) => ({
            ...nd,
            pendingAnnouncements: nd.pendingAnnouncements.map((a) =>
                a.id === announcementId
                    ? {
                          ...a,
                          status,
                          ...(confirmedOnChain ? { confirmedOnChain } : {}),
                          ...(syncHeight ? { announcedAtBlock } : {}),
                      }
                    : a,
            ),
        })),
    );
}

export function addPendingOperation(vault: VaultPlaintext, op: PendingOperation): VaultPlaintext {
    return bumpUpdatedAt(
        withNetworkData(vault, (nd) => ({
            ...nd,
            pendingOperations: [...nd.pendingOperations, op],
        })),
    );
}

export function removePendingOperation(vault: VaultPlaintext, opId: string): VaultPlaintext {
    return bumpUpdatedAt(
        withNetworkData(vault, (nd) => ({
            ...nd,
            pendingOperations: nd.pendingOperations.filter((op) => op.id !== opId),
        })),
    );
}

/**
 * Idempotent migration: moves `cryptoType` from QR signer to `VaultAccount`.
 * Legacy QR accounts without `account.cryptoType` get `sr25519` as default.
 */
export function migrateAccountCryptoTypes(vault: VaultPlaintext): VaultPlaintext {
    let changed = false;
    const accounts = vault.accounts.map((a) => {
        if (a.signer.kind !== KIND.qr_signer) return a;
        if (a.cryptoType) return a;
        const signer = a.signer as { cryptoType?: AccountType; publicKeyHex: string; kind: string };
        const ct: AccountType = signer.cryptoType ?? DEFAULT_CRYPTO_TYPE;
        changed = true;
        return { ...a, cryptoType: ct };
    });
    return changed ? { ...vault, accounts } : vault;
}

/**
 * Idempotent normalization for the public accounts cache (used for locked QR bypass).
 * Ensures every QR account has `account.cryptoType` populated.
 */
export function normalizePublicAccountsCryptoTypes(
    accounts: import('../shared/types').VaultAccountPublicInfo[],
): import('../shared/types').VaultAccountPublicInfo[] {
    let changed = false;
    const result = accounts.map((a) => {
        if (a.signer.kind !== KIND.qr_signer) return a;
        if (a.cryptoType) return a;
        const signer = a.signer as { cryptoType?: AccountType; publicKeyHex: string; kind: string };
        const ct: AccountType = signer.cryptoType ?? DEFAULT_CRYPTO_TYPE;
        changed = true;
        return { ...a, cryptoType: ct };
    });
    return changed ? result : accounts;
}
