import { SDK_PQ_MESSAGE_UNSUPPORTED } from '../../shared/constants';
/** Prepared authority is supplied by the existing vault/chain pipeline, never by a page request. */
import {
    SDK_U32_MAX,
    SDK_U128_LIMIT,
    SDK_EXTRINSIC_VERSION,
    SDK_METADATA_HASH_DISABLED,
    SDK_METADATA_HASH_ENABLED,
} from '../../shared/constants';
import { decodeAddress } from '@polkadot/util-crypto';
import { hexToU8a, u8aConcat, u8aEq, u8aToHex } from '@polkadot/util';
import { signableMessageBytes } from '../../shared/codec';
import { assertEndsWithDigest } from '../../domain/signed-payload';
import {
    CRYPTO_PROFILES,
    requireU64,
    withCryptoKey,
    type CryptoProfile,
    type Hex,
    type RecoverySecret,
} from '../../platform/subtensor-crypto';
import type {
    NetworkConfig,
    SignPayloadRequest,
    SignRawRequest,
    AuthorizationSignResult,
    MessageSignResult,
} from '../../shared/types';

export interface PreparedCryptoContext {
    profile: CryptoProfile;
    nonce?: bigint;
    specVersion?: bigint;
    transactionVersion?: bigint;
    recheck?(): Promise<void>;
    generation: bigint;
    descriptor: Uint8Array;
    currentCommitment: Uint8Array;
    genesisHash: Hex;
    /** Returns fresh owned recovery buffers, consumed and cleared by this module. */
    loadSecret(): RecoverySecret;
    /** Must reject after lock, network/account replacement, or authority invalidation. */
    assertActive(): void;
}
function exactInteger(value: string | number, field: string): bigint {
    if (typeof value === 'number' && !Number.isSafeInteger(value)) throw new Error(`Unsafe ${field}.`);
    if (!/^(?:0x[0-9a-fA-F]+|[0-9]+)$/.test(String(value))) throw new Error(`Invalid ${field}.`);
    return BigInt(value);
}
function u32(value: string | number, field: string): number {
    const integer = exactInteger(value, field);
    if (integer < 0n || integer > SDK_U32_MAX) throw new Error(`Invalid ${field}.`);
    return Number(integer);
}
function checkNetwork(context: PreparedCryptoContext, network: NetworkConfig, requestedGenesis?: string): void {
    context.assertActive();
    if (
        !context.genesisHash ||
        context.genesisHash.toLowerCase() !== network.genesisHash.toLowerCase() ||
        (requestedGenesis && context.genesisHash.toLowerCase() !== requestedGenesis.toLowerCase())
    )
        throw new Error('Network mismatch.');
}
function checkIdentity(
    context: PreparedCryptoContext,
    key: import('../../platform/subtensor-crypto/generated/wallet_crypto').Keypair,
    address: string,
): void {
    if (
        !u8aEq(key.accountId, decodeAddress(address)) ||
        !u8aEq(key.descriptor, context.descriptor) ||
        !u8aEq(key.currentCommitment, context.currentCommitment)
    )
        throw new Error('Signing authority mismatch.');
}
export async function signSubtensorPayload(
    context: PreparedCryptoContext,
    request: SignPayloadRequest,
    network: NetworkConfig,
): Promise<AuthorizationSignResult> {
    // Required for the actual signer, including a resolved proxy/multisig controller.
    if (request.withSignedTransaction !== true) throw new Error('This signer requires withSignedTransaction: true.');
    checkNetwork(context, network, request.genesisHash);
    if (request.version !== SDK_EXTRINSIC_VERSION || !request.metadataRpc)
        throw new Error('Version 4 metadata is required.');
    if (request.assetId != null) throw new Error('Asset fee signing is not supported for this signer.');
    if (
        (request.mode ?? SDK_METADATA_HASH_DISABLED) !== SDK_METADATA_HASH_DISABLED &&
        request.mode !== SDK_METADATA_HASH_ENABLED
    )
        throw new Error('Invalid metadata hash mode.');
    if (request.mode === SDK_METADATA_HASH_ENABLED && !request.metadataHash)
        throw new Error('Metadata hash is required.');
    const spec = u32(request.specVersion, 'specVersion');
    const transaction = u32(request.transactionVersion, 'transactionVersion');
    if (
        (context.specVersion !== undefined && BigInt(spec) !== context.specVersion) ||
        (context.transactionVersion !== undefined && BigInt(transaction) !== context.transactionVersion)
    )
        throw Object.assign(new Error('Runtime changed. Review and approve the request again.'), {
            i18nKey: 'accounts:messageAuthority.changed',
        });
    const nonce = requireU64(exactInteger(request.nonce, 'nonce'));
    if (context.nonce !== undefined && nonce !== context.nonce)
        throw Object.assign(new Error('Signing nonce changed. Review and approve the request again.'), {
            i18nKey: 'accounts:messageAuthority.changed',
        });
    const tip = exactInteger(request.tip, 'tip');
    if (tip < 0n || tip >= SDK_U128_LIMIT) throw new Error('Invalid tip.');
    return withCryptoKey(
        context.profile,
        context.loadSecret(),
        context.generation,
        (key, sdk) => {
            checkIdentity(context, key, request.address);
            const runtime = new sdk.Runtime(hexToU8a(request.metadataRpc!), spec, transaction);
            try {
                if (!runtime.supportsProfile(CRYPTO_PROFILES[context.profile].code))
                    throw new Error('Runtime does not support this account profile.');
                const call = hexToU8a(request.method);
                const genesis = hexToU8a(request.genesisHash);
                const block = hexToU8a(request.blockHash);
                const metadata =
                    request.mode === SDK_METADATA_HASH_ENABLED ? hexToU8a(request.metadataHash!) : new Uint8Array();
                const parts = runtime.payloadParts(
                    hexToU8a(request.era),
                    nonce,
                    tip.toString(),
                    genesis,
                    block,
                    metadata,
                );
                const payload = u8aConcat(call, parts);
                assertEndsWithDigest(payload, request.metadataRpc!, request);
                const proof = key.signAuthorization(payload);
                const code = CRYPTO_PROFILES[context.profile].code;
                if (
                    !sdk.verifyAuthorization(
                        code,
                        context.descriptor,
                        context.generation,
                        context.currentCommitment,
                        payload,
                        proof,
                    )
                )
                    throw new Error('Authorization proof verification failed.');
                const signedTransaction = runtime.signedExtrinsic(
                    call,
                    key.accountId,
                    proof,
                    code,
                    hexToU8a(request.era),
                    nonce,
                    tip.toString(),
                    genesis,
                    block,
                    metadata,
                );
                return {
                    ...(request.id === undefined ? {} : { id: request.id }),
                    signature: u8aToHex(proof) as Hex,
                    signedTransaction: u8aToHex(signedTransaction) as Hex,
                    signatureFormat: CRYPTO_PROFILES[context.profile].authorization,
                };
            } finally {
                runtime.free();
            }
        },
        () => context.assertActive(),
    );
}
export async function signSubtensorRaw(
    context: PreparedCryptoContext,
    request: SignRawRequest,
    network: NetworkConfig,
): Promise<MessageSignResult> {
    checkNetwork(context, network);
    const config = CRYPTO_PROFILES[context.profile];
    const signatureFormat = config.message;
    if (signatureFormat === null)
        throw Object.assign(new Error(SDK_PQ_MESSAGE_UNSUPPORTED), {
            i18nKey: 'accounts:messageAuthority.unsupported',
        });
    return withCryptoKey(
        context.profile,
        context.loadSecret(),
        context.generation,
        (key, sdk) => {
            checkIdentity(context, key, request.address);
            const message = signableMessageBytes(request.data);
            const proof = key.signMessage(message);
            if (!sdk.verifyMessage(config.code, context.descriptor, message, proof))
                throw new Error('Message proof verification failed.');
            return {
                ...(request.id === undefined ? {} : { id: request.id }),
                signature: u8aToHex(proof) as Hex,
                genesisHash: context.genesisHash,
                signatureFormat,
            };
        },
        () => context.assertActive(),
    );
}
