/** SDK profile identifiers. These are never authorization wire discriminants. */
export const CRYPTO_PROFILES = {
    'sr25519-hashed': {
        code: 4,
        mode: 'rotating',
        authorization: 'subtensor-authorization-v1',
        message: 'subtensor-hashed-message-v1',
    },
    'ed25519-hashed': {
        code: 6,
        mode: 'rotating',
        authorization: 'subtensor-authorization-v1',
        message: 'subtensor-hashed-message-v1',
    },
    'mldsa65-rotating': {
        code: 7,
        mode: 'rotating',
        authorization: 'subtensor-authorization-v2',
        message: null,
    },
    'mldsa65-fixed': {
        code: 8,
        mode: 'fixed',
        authorization: 'subtensor-authorization-v2',
        message: null,
    },
    'falcon512-fixed': {
        code: 9,
        mode: 'fixed',
        authorization: 'subtensor-authorization-v2',
        message: null,
    },
    'falcon512-rotating': {
        code: 10,
        mode: 'rotating',
        authorization: 'subtensor-authorization-v2',
        message: null,
    },
    'falcon1024-fixed': {
        code: 11,
        mode: 'fixed',
        authorization: 'subtensor-authorization-v2',
        message: null,
    },
    'falcon1024-rotating': {
        code: 12,
        mode: 'rotating',
        authorization: 'subtensor-authorization-v2',
        message: null,
    },
} as const;
export type CryptoProfile = keyof typeof CRYPTO_PROFILES;
export type Hex = `0x${string}`;
export type AuthorizationFormat = (typeof CRYPTO_PROFILES)[CryptoProfile]['authorization'];
export type MessageFormat = NonNullable<(typeof CRYPTO_PROFILES)[CryptoProfile]['message']>;
export type RecoverySecret =
    { kind: 'seed'; bytes: Uint8Array } | { kind: 'mnemonic'; bytes: Uint8Array; password?: Uint8Array };
export interface CryptoIdentity {
    accountId: Uint8Array;
    descriptor: Uint8Array;
    currentCommitment: Uint8Array;
}

/** The sole durable recovery representation for a versioned software account. */
export type Recovery = { kind: 'mnemonic'; phrase: string; passphrase?: string } | { kind: 'seed'; seedHex: string };

export function isCryptoProfile(value: unknown): value is CryptoProfile {
    return typeof value === 'string' && Object.prototype.hasOwnProperty.call(CRYPTO_PROFILES, value);
}
export function isPostQuantumProfile(value: unknown): boolean {
    return isCryptoProfile(value) && CRYPTO_PROFILES[value].authorization === 'subtensor-authorization-v2';
}
