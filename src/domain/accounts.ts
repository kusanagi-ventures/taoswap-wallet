/**
 * Account creation, import, signing, and public metadata for vault accounts.
 */
import {
    blake2AsU8a,
    cryptoWaitReady,
    encodeAddress,
    mnemonicGenerate,
    mnemonicToMiniSecret,
    mnemonicValidate,
    sr25519DeriveHard,
    sr25519PairFromSeed,
} from '@polkadot/util-crypto';
import { compactAddLength, hexToU8a, stringToU8a, u8aConcat, u8aToHex, u8aWrapBytes } from '@polkadot/util';
import { getPjsTxHelper } from '@polkadot-api/tx-utils';
import { getPublicKey } from '@scure/sr25519';
import { BITTENSOR_SS58_PREFIX, DEFAULT_CRYPTO_TYPE, DEV_ACCOUNTS, DEV_MNEMONIC } from '../shared/constants';
import { nextSoftwareAccountIndex, softwareAccountLabel } from '../shared/account-labels';
import type {
    AccountSigningKey,
    AccountType,
    NetworkConfig,
    PublicSigner,
    SignPayloadRequest,
    SignRawRequest,
    VaultAccount,
    VaultAccountPublicInfo,
    WalletAccountPublic,
} from '../shared/types';
import { CRYPTO_TYPE, getCryptoType, KIND, resolveSignerKind } from '../shared/types';
import { hasCapability, type CapabilityContext } from './capabilities';
import { messageBytes } from '../shared/codec';
import { createId, isHexSeed, isHexSr25519SecretKey, nowIso } from '../shared/utils';
import { getCryptoScheme } from './crypto-schemes';

import { isCryptoProfile, isPostQuantumProfile, type Recovery } from './subtensor-crypto/types';
import { recoveryFromInput, type SoftwareAccountOptions } from './subtensor-crypto/recovery';
import { PQ_MNEMONIC_WORDS } from '../shared/constants';

let cryptoReady = false;

async function ensureCryptoReady(): Promise<void> {
    if (cryptoReady) return;
    await cryptoWaitReady();
    cryptoReady = true;
}

function normalizeSoftwareSignerPayload(payload: SignPayloadRequest) {
    return {
        address: payload.address,
        blockHash: payload.blockHash,
        blockNumber: payload.blockNumber,
        era: payload.era,
        genesisHash: payload.genesisHash,
        method: payload.method,
        nonce: payload.nonce,
        specVersion: payload.specVersion,
        tip: payload.tip,
        transactionVersion: payload.transactionVersion,
        version: payload.version,
        signedExtensions: payload.signedExtensions,
        assetId: payload.assetId,
        mode: payload.mode ?? 0,
        metadataHash: payload.metadataHash ?? null,
        withSignedTransaction: Boolean(payload.withSignedTransaction),
    };
}

function normalizeMnemonic(value: string): string {
    return value.trim().replace(/\s+/g, ' ');
}

function derivePairFromSecret(
    secret: string,
    cryptoType: AccountType = DEFAULT_CRYPTO_TYPE,
): {
    publicKey: Uint8Array;
    secretKey: Uint8Array;
    address: string;
} {
    const scheme = getCryptoScheme(cryptoType);

    if (isHexSeed(secret)) {
        const seed = hexToU8a(secret);
        try {
            const pair = scheme.pairFromSeed(seed);
            const address = encodeAddress(pair.publicKey, BITTENSOR_SS58_PREFIX);
            return {
                publicKey: pair.publicKey,
                secretKey: pair.secretKey,
                address,
            };
        } finally {
            seed.fill(0);
        }
    }

    if (isHexSr25519SecretKey(secret)) {
        if (cryptoType === CRYPTO_TYPE.ed25519) {
            throw new Error('128-character expanded secret keys are only valid for sr25519.');
        }
        const sk = hexToU8a(secret);
        try {
            const publicKey = getPublicKey(sk);
            const address = encodeAddress(publicKey, BITTENSOR_SS58_PREFIX);
            const secretKey = Uint8Array.from(sk);
            return { publicKey, secretKey, address };
        } finally {
            sk.fill(0);
        }
    }

    const seed = mnemonicToMiniSecret(secret);
    try {
        const pair = scheme.pairFromSeed(seed);
        const address = encodeAddress(pair.publicKey, BITTENSOR_SS58_PREFIX);

        return {
            publicKey: pair.publicKey,
            secretKey: pair.secretKey,
            address,
        };
    } finally {
        seed.fill(0);
    }
}

function buildAccount(secret: string, label: string, cryptoType: AccountType = DEFAULT_CRYPTO_TYPE): VaultAccount {
    const pair = derivePairFromSecret(secret, cryptoType);

    try {
        return {
            id: createId('acct'),
            label,
            address: pair.address,
            createdAt: nowIso(),
            cryptoType,
            signer: { kind: KIND.software, mnemonic: secret },
        };
    } finally {
        pair.secretKey.fill(0);
    }
}

/**
 * A 64-byte sr25519 secret as this wallet signs with it: eight times the scalar, then the nonce. The private key of a
 * Bittensor keyfile holds the scalar itself, which shows unless that is a multiple of eight too.
 */
function expandedSecret(hex: string): string {
    const secret = hexToU8a(hex);
    try {
        if (secret[0] % 8 === 0 || secret[31] >= 0x10) return hex;
        for (let i = 31; i >= 0; i--) secret[i] = (secret[i] << 3) | (i > 0 ? secret[i - 1] >> 5 : 0);
        return u8aToHex(secret);
    } finally {
        secret.fill(0);
    }
}

/** A secret that imports as the account it was kept for: of a 64-byte one, signing leaves out the low three bits. */
export function exportedSecret(secret: string): string {
    if (!isHexSr25519SecretKey(secret)) return secret;
    const bytes = hexToU8a(secret);
    try {
        bytes[0] &= 0xf8;
        return u8aToHex(bytes);
    } finally {
        bytes.fill(0);
    }
}

function validateSecret(input: string, cryptoType: AccountType = DEFAULT_CRYPTO_TYPE): string {
    const trimmed = input.trim();

    if (isHexSr25519SecretKey(trimmed)) {
        if (cryptoType === CRYPTO_TYPE.ed25519) {
            throw new Error('128-character expanded secret keys are only valid for sr25519.');
        }
        return expandedSecret(trimmed);
    }

    if (isHexSeed(trimmed)) return trimmed;

    const normalized = normalizeMnemonic(trimmed);
    if (!mnemonicValidate(normalized)) {
        throw new Error('Invalid mnemonic phrase.');
    }
    return normalized;
}

export async function deriveAddressFromSecret(
    secret: string | Recovery,
    cryptoType: AccountType = DEFAULT_CRYPTO_TYPE,
    options: SoftwareAccountOptions = {},
): Promise<string> {
    if (isCryptoProfile(cryptoType)) {
        if (!options.deriveProfileAddress) throw new Error('Account profile derivation is unavailable.');
        return options.deriveProfileAddress(cryptoType, recoveryFromInput(secret, cryptoType));
    }
    if (typeof secret !== 'string') throw new Error('Legacy accounts require a mnemonic or secret.');
    await ensureCryptoReady();
    const validated = validateSecret(secret, cryptoType);
    const pair = derivePairFromSecret(validated, cryptoType);
    pair.secretKey.fill(0);
    return pair.address;
}

export async function previewGeneratedAccount(
    numWords: 12 | 15 | 18 | 21 | 24 = 12,
    cryptoType: AccountType = DEFAULT_CRYPTO_TYPE,
    options: SoftwareAccountOptions = {},
): Promise<{ mnemonic: string; address: string }> {
    await ensureCryptoReady();
    const mnemonic = mnemonicGenerate(isPostQuantumProfile(cryptoType) ? PQ_MNEMONIC_WORDS : numWords);
    return { mnemonic, address: await deriveAddressFromSecret(mnemonic, cryptoType, options) };
}

export async function createGeneratedAccount(
    label?: string,
    cryptoType: AccountType = DEFAULT_CRYPTO_TYPE,
    options: SoftwareAccountOptions = {},
): Promise<VaultAccount> {
    await ensureCryptoReady();

    const mnemonic = mnemonicGenerate(isPostQuantumProfile(cryptoType) ? PQ_MNEMONIC_WORDS : 12);
    return createImportedAccount(mnemonic, label, cryptoType, options);
}

export async function createImportedAccount(
    secret: string | Recovery,
    label?: string,
    cryptoType: AccountType = DEFAULT_CRYPTO_TYPE,
    options: SoftwareAccountOptions = {},
): Promise<VaultAccount> {
    if (isCryptoProfile(cryptoType)) {
        const recovery = recoveryFromInput(secret, cryptoType);
        const address = await deriveAddressFromSecret(recovery, cryptoType, options);
        return {
            id: createId('acct'),
            label: label?.trim() || softwareAccountLabel(nextSoftwareAccountIndex(0)),
            address,
            createdAt: nowIso(),
            cryptoType,
            signer: { kind: KIND.software, recovery },
        };
    }
    if (typeof secret !== 'string') throw new Error('Legacy accounts require a mnemonic or secret.');
    await ensureCryptoReady();
    const validated = validateSecret(secret, cryptoType);
    return buildAccount(validated, label?.trim() || softwareAccountLabel(nextSoftwareAccountIndex(0)), cryptoType);
}

export function toPublicAccounts(
    accounts: VaultAccountPublicInfo[],
    genesisHash: string | null,
    opts?: { developerMode?: boolean },
): WalletAccountPublic[] {
    const ctx: CapabilityContext | undefined =
        opts?.developerMode != null ? { developerMode: opts.developerMode } : undefined;
    return accounts
        .filter((a) => hasCapability(a, 'can_connect_dapp', ctx))
        .map((a) => ({
            address: a.address,
            name: a.label,
            type: getCryptoType(a),
            genesisHash,
            signerKind: resolveSignerKind(a),
        }));
}

export function toPublicAccountInfo(account: VaultAccount): VaultAccountPublicInfo {
    const signer: PublicSigner = account.signer.kind === KIND.software ? { kind: KIND.software } : account.signer;
    return {
        id: account.id,
        label: account.label,
        address: account.address,
        createdAt: account.createdAt,
        pinned: account.pinned,
        cryptoType: account.cryptoType,
        signer,
    };
}

export function buildSigningKey(account: VaultAccount): AccountSigningKey {
    if (account.signer.kind !== KIND.software) {
        throw new Error('Cannot build signing key for non-software account.');
    }
    const ct = getCryptoType(account);
    if (isCryptoProfile(ct) || typeof account.signer.mnemonic !== 'string')
        throw Object.assign(new Error('Versioned accounts require a prepared signing context.'), {
            i18nKey: 'common:operationFailed',
        });
    const pair = derivePairFromSecret(account.signer.mnemonic, ct);
    const signingKey: AccountSigningKey = {
        address: account.address,
        publicKey: pair.publicKey.slice(),
        secretKey: pair.secretKey.slice(),
        cryptoType: ct,
    };
    pair.secretKey.fill(0);
    return signingKey;
}

/**
 * Normalizes signRaw request data into the exact bytes every signer must sign:
 * hex/utf-8 decode, then ensure the `<Bytes>…</Bytes>` wrap. `u8aWrapBytes`
 * is a no-op when the dApp already wrapped the data, so this never
 * double-wraps. The wrap is applied regardless of `request.type`, matching
 * polkadot-js extension and Talisman: Polkadot Vault and Ledger refuse
 * unwrapped messages, and verifiers (`signatureVerify`, SIWS) retry with the
 * wrap toggled, so signatures over wrapped bytes always validate.
 */
export function signableMessageBytes(data: string): Uint8Array {
    return u8aWrapBytes(messageBytes(data));
}

export async function signRawWithKey(key: AccountSigningKey, request: SignRawRequest): Promise<string> {
    await ensureCryptoReady();

    if (key.address !== request.address) {
        throw new Error('signRaw address mismatch.');
    }

    const scheme = getCryptoScheme(key.cryptoType);
    const signature = scheme.sign(signableMessageBytes(request.data), {
        publicKey: key.publicKey,
        secretKey: key.secretKey,
    });
    return u8aToHex(signature);
}

export async function signPayloadWithKey(
    key: AccountSigningKey,
    payload: SignPayloadRequest,
    network: NetworkConfig,
): Promise<string> {
    await ensureCryptoReady();

    if (key.address !== payload.address) {
        throw new Error('signPayload address mismatch.');
    }

    if (
        network.genesisHash &&
        payload.genesisHash &&
        network.genesisHash.toLowerCase() !== payload.genesisHash.toLowerCase()
    ) {
        throw new Error(
            `Network mismatch: payload genesis ${payload.genesisHash} does not match configured ${network.genesisHash}.`,
        );
    }

    if (!payload.metadataRpc) {
        throw new Error('metadataRpc is required for signing (PJS fallback removed).');
    }
    const helper = getPjsTxHelper(payload.metadataRpc);
    const txData = helper(normalizeSoftwareSignerPayload(payload) as any);
    const signingPayload: Uint8Array = u8aConcat(txData.callData, txData.extra, txData.additionalSigned);

    const toSign = signingPayload.length > 256 ? blake2AsU8a(signingPayload) : signingPayload;
    const scheme = getCryptoScheme(key.cryptoType);
    const signature = scheme.sign(toSign, {
        publicKey: key.publicKey,
        secretKey: key.secretKey,
    });
    return u8aToHex(u8aConcat(scheme.multiSignaturePrefix, signature));
}

export async function signRawWithAccount(account: VaultAccount, request: SignRawRequest): Promise<string> {
    if (account.signer.kind !== KIND.software) throw new Error('Can only sign with software accounts.');
    await ensureCryptoReady();

    if (account.address !== request.address) {
        throw new Error('signRaw address mismatch.');
    }

    const ct = getCryptoType(account);
    if (isCryptoProfile(ct) || typeof account.signer.mnemonic !== 'string')
        throw Object.assign(new Error('Versioned accounts require a prepared signing context.'), {
            i18nKey: 'common:operationFailed',
        });
    const scheme = getCryptoScheme(ct);
    const pair = derivePairFromSecret(account.signer.mnemonic, ct);

    try {
        const signature = scheme.sign(signableMessageBytes(request.data), {
            publicKey: pair.publicKey,
            secretKey: pair.secretKey,
        });

        return u8aToHex(signature);
    } finally {
        pair.secretKey.fill(0);
    }
}

export async function signPayloadWithAccount(
    account: VaultAccount,
    payload: SignPayloadRequest,
    network: NetworkConfig,
): Promise<string> {
    const key = buildSigningKey(account);
    try {
        return await signPayloadWithKey(key, payload, network);
    } finally {
        key.secretKey.fill(0);
        key.publicKey.fill(0);
    }
}

function hardJunctionChainCode(junction: string): Uint8Array {
    const raw = compactAddLength(stringToU8a(junction));
    if (raw.length > 32) {
        return blake2AsU8a(raw);
    }
    const cc = new Uint8Array(32);
    cc.set(raw);
    return cc;
}

export function deriveDevKeyPair(name: string): AccountSigningKey {
    const seed = mnemonicToMiniSecret(DEV_MNEMONIC);
    const masterPair = sr25519PairFromSeed(seed);
    seed.fill(0);

    const capitalName = name.charAt(0).toUpperCase() + name.slice(1);
    const chainCode = hardJunctionChainCode(capitalName);
    const derived = sr25519DeriveHard(masterPair, chainCode);
    masterPair.secretKey.fill(0);

    const address = encodeAddress(derived.publicKey, BITTENSOR_SS58_PREFIX);

    return {
        address,
        publicKey: derived.publicKey.slice(),
        secretKey: derived.secretKey.slice(),
        cryptoType: CRYPTO_TYPE.sr25519,
    };
}

export function buildDevAccountPublicInfo(name: string): VaultAccountPublicInfo | null {
    const def = DEV_ACCOUNTS.find((d) => d.name === name);
    if (!def) return null;

    return {
        id: `dev-${def.name}`,
        label: def.label,
        address: def.address,
        createdAt: '2024-01-01T00:00:00.000Z',
        signer: { kind: KIND.dev, name: def.name },
    };
}
