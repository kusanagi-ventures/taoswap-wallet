/** One lazy SDK WASM instance per JS context; no derived-key cache. */
import init, * as sdk from './generated/wallet_crypto';
import { SDK_U64_MAX, SDK_INITIAL_GENERATION } from '../../shared/constants';
import { debug } from '../../shared/logger';
import {
    CRYPTO_PROFILES,
    type CryptoIdentity,
    type CryptoProfile,
    type RecoverySecret,
} from '../../domain/subtensor-crypto/types';
export * from '../../domain/subtensor-crypto/types';

let ready: Promise<typeof sdk> | undefined;
export function loadCryptoSdk(): Promise<typeof sdk> {
    ready ??= init({ module_or_path: new URL('./generated/wallet_crypto_bg.wasm', import.meta.url) })
        .then(() => sdk)
        .catch((error: unknown) => {
            debug('[crypto-sdk]', { message: 'Bundled crypto initialization failed.' });
            ready = undefined;
            throw error;
        });
    return ready;
}
export function requireU64(value: bigint): bigint {
    if (typeof value !== 'bigint' || value < 0n || value > SDK_U64_MAX)
        throw new Error('Expected an exact u64 bigint.');
    return value;
}
/**
 * Consumes the supplied secret buffers; the SDK clears its owned copies on drop.
 * The key is valid only during the synchronous callback. Return independent
 * values, never a Promise/thenable, and do not retain the key after the callback.
 */
export async function withCryptoKey<T>(
    profile: CryptoProfile,
    secret: RecoverySecret,
    generation: bigint,
    use: (
        key: sdk.Keypair,
        sdk: typeof import('./generated/wallet_crypto'),
    ) => T & (Extract<T, PromiseLike<unknown>> extends never ? unknown : never),
    assertActive: () => void = () => {},
): Promise<T> {
    let base: sdk.Keypair | undefined;
    let key: sdk.Keypair | undefined;
    try {
        requireU64(generation);
        const config = CRYPTO_PROFILES[profile];
        if (!config) throw new Error('Unsupported account profile.');
        if (config.mode === 'fixed' && generation !== SDK_INITIAL_GENERATION)
            throw new Error('Fixed accounts require generation zero.');
        const sdk = await loadCryptoSdk();
        assertActive();
        base =
            secret.kind === 'seed'
                ? sdk.Keypair.fromSeed(secret.bytes, config.code)
                : sdk.Keypair.fromMnemonic(secret.bytes, config.code, secret.password ?? new Uint8Array());
        key = base.atGeneration(generation);
        const result = use(key, sdk);
        assertActive();
        return result;
    } finally {
        key?.free();
        base?.free();
        secret.bytes.fill(0);
        if (secret.kind === 'mnemonic') secret.password?.fill(0);
    }
}
export function readCryptoIdentity(key: sdk.Keypair): CryptoIdentity {
    return {
        accountId: key.accountId,
        descriptor: key.descriptor,
        currentCommitment: key.currentCommitment,
    };
}

/** Decode descriptor-bearing recipients only; SS58 never implies a crypto profile. */
export async function decodeReceivingAddress(address: string): Promise<{
    accountId: Uint8Array;
    descriptor: Uint8Array;
    profile: CryptoProfile;
    receivingAddress: string;
    registrationDescriptor: {
        type: string;
        value: { version: number; initial_commitment: Uint8Array; algorithm?: number; scheme?: { type: string } };
    };
}> {
    const sdk = await loadCryptoSdk();
    const receiver = new sdk.Receiver(address);
    try {
        const profile = (Object.keys(CRYPTO_PROFILES) as CryptoProfile[]).find(
            (candidate) => CRYPTO_PROFILES[candidate].code === receiver.profile,
        );
        if (!profile || CRYPTO_PROFILES[profile].mode !== 'rotating') throw new Error('Unsupported receiving profile.');
        return {
            accountId: receiver.accountId,
            descriptor: receiver.descriptor,
            profile,
            receivingAddress: receiver.receivingAddress,
            registrationDescriptor: {
                type: receiver.registrationKind,
                value: {
                    version: receiver.version,
                    initial_commitment: receiver.initialCommitment,
                    ...(receiver.algorithm === undefined
                        ? { scheme: { type: receiver.scheme } }
                        : { algorithm: receiver.algorithm }),
                },
            },
        };
    } finally {
        receiver.free();
    }
}
