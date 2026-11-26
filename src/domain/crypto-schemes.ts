/**
 * Strategy abstraction for crypto-type-specific key derivation and signing.
 */
import { sr25519PairFromSeed, sr25519Sign, ed25519PairFromSeed, ed25519Sign } from '@polkadot/util-crypto';
import type { AccountType, LegacyAccountType } from '../shared/types';
import { CRYPTO_TYPE } from '../shared/types';
import { MULTI_SIGNATURE_PREFIX } from '../shared/codec';

export interface Keypair {
    publicKey: Uint8Array;
    secretKey: Uint8Array;
}

export interface CryptoScheme {
    readonly type: AccountType;
    pairFromSeed(seed: Uint8Array): Keypair;
    sign(message: Uint8Array, keypair: Keypair): Uint8Array;
    readonly multiSignaturePrefix: Uint8Array;
}

const SR25519_PREFIX = new Uint8Array([MULTI_SIGNATURE_PREFIX.Sr25519]);
const ED25519_PREFIX = new Uint8Array([MULTI_SIGNATURE_PREFIX.Ed25519]);

const sr25519Scheme: CryptoScheme = {
    type: CRYPTO_TYPE.sr25519,
    pairFromSeed: (seed) => sr25519PairFromSeed(seed),
    sign: (message, keypair) => sr25519Sign(message, keypair),
    multiSignaturePrefix: SR25519_PREFIX,
};

const ed25519Scheme: CryptoScheme = {
    type: CRYPTO_TYPE.ed25519,
    pairFromSeed: (seed) => ed25519PairFromSeed(seed),
    sign: (message, keypair) => ed25519Sign(message, keypair),
    multiSignaturePrefix: ED25519_PREFIX,
};

const schemes: Record<LegacyAccountType, CryptoScheme> = {
    [CRYPTO_TYPE.sr25519]: sr25519Scheme,
    [CRYPTO_TYPE.ed25519]: ed25519Scheme,
};

export function getCryptoScheme(cryptoType: AccountType): CryptoScheme {
    if (cryptoType !== CRYPTO_TYPE.sr25519 && cryptoType !== CRYPTO_TYPE.ed25519)
        throw Object.assign(new Error('Versioned accounts require a prepared signing context.'), {
            i18nKey: 'common:operationFailed',
        });
    return schemes[cryptoType];
}
