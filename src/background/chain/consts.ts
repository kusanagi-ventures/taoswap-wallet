/**
 * RPC method name constants and numeric parameters for the chain facade.
 *
 * All raw RPC method strings used in wsRpcCall / substrate-client calls
 * must come from this file -- no inline string literals.
 */

export const RPC_METHODS = {
    system_accountNextIndex: 'system_accountNextIndex',
    system_chain: 'system_chain',
    chain_getBlockHash: 'chain_getBlockHash',
    chain_getHeader: 'chain_getHeader',
    chain_getBlock: 'chain_getBlock',
    chain_getFinalizedHead: 'chain_getFinalizedHead',
    chain_subscribeNewHeads: 'chain_subscribeNewHeads',
    state_call: 'state_call',
    state_getMetadata: 'state_getMetadata',
    state_getRuntimeVersion: 'state_getRuntimeVersion',
    state_getStorage: 'state_getStorage',
    state_getKeys: 'state_getKeys',
    state_getKeysPaged: 'state_getKeysPaged',
    state_queryStorageAt: 'state_queryStorageAt',
    author_submitExtrinsic: 'author_submitExtrinsic',
    author_submitAndWatchExtrinsic: 'author_submitAndWatchExtrinsic',
    author_unwatchExtrinsic: 'author_unwatchExtrinsic',
} as const;

/** The account of 32 zero bytes, which nobody holds. */
export const ZERO_ACCOUNT = '5C4hrfjw9DjXZTzV3MwzrrAr9P1MJhSrvWGWqi1eSuyUpnhM';

/**
 * Transaction status kinds reported by author_submitAndWatchExtrinsic
 * (Substrate TransactionStatus JSON serialization).
 */
export const TX_STATUS = {
    future: 'future',
    ready: 'ready',
    broadcast: 'broadcast',
    inBlock: 'inBlock',
    retracted: 'retracted',
    finalityTimeout: 'finalityTimeout',
    finalized: 'finalized',
    usurped: 'usurped',
    dropped: 'dropped',
    invalid: 'invalid',
} as const;

/** Default mortal era period (blocks) for normal transactions. */
export const DEFAULT_ERA_PERIOD = 64;

/** Upper bound for mortal era period (Substrate runtime maximum). */
export const MAX_ERA_PERIOD = 65536;

/** Bit-shift factor for quantizing the era phase to reduce variance. */
export const ERA_QUANTIZE_SHIFT = 12;

/**
 * Nonce offset for MEV Shield inner transaction when wrapper is submitted
 * on-chain by the same account. The wrapper uses `currNonce`, the inner
 * uses `currNonce + MEV_INNER_NONCE_OFFSET`.
 */
export const MEV_INNER_NONCE_OFFSET = 1;

/** Size of a sr25519/ed25519 signature in bytes (1 type prefix + 64 signature). */
export const SIGNATURE_SIZE_BYTES = 65;

/** Fake signature byte array size for fee estimation (type byte + 64 zero bytes). */
export const FAKE_SIGNATURE_SIZE = 66;

/**
 * Payload byte length threshold: ExtrinsicPayload bytes longer than this
 * are blake2b-hashed before signing (Polkadot standard).
 */
export const PAYLOAD_HASH_THRESHOLD = 256;

/** Preferred metadata version to request via Metadata runtime API. */
export const PREFERRED_METADATA_VERSION = 15;

/**
 * Extrinsic format version for PAPI v4 extrinsics.
 * Used with createV4Tx from @polkadot-api/tx-utils.
 */
export const EXTRINSIC_VERSION = 4;
