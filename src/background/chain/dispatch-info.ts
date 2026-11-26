/** Runtime-derived call weights and extrinsic admission limits. */
import { u32 } from '@polkadot-api/substrate-bindings';
import { toHex } from '@polkadot-api/utils';
import { MAX_U64, RPC_TIMEOUT_MS } from '../../shared/constants';
import { TX_WEIGHT_ERROR_MESSAGES } from '../../shared/tx-messages';
import { debug, errDetail } from '../../shared/logger';
import { withTimeout } from '../utils';
import { invalidateChainHandle } from './index';
import type { ChainHandle, SignerPayloadJSON } from './types';
import { RPC_METHODS } from './consts';
import { CONSTANTS, PALLETS, RUNTIME_APIS, RUNTIME_API_METHODS } from './pallets';

export interface DispatchWeight {
    refTime: bigint;
    proofSize: bigint;
}

interface DispatchInfo {
    weight: DispatchWeight;
    dispatchClass: 'normal' | 'operational' | 'mandatory';
}

export class TransactionWeightError extends Error {}

function readWeight(value: unknown): DispatchWeight {
    const weight = value as { ref_time?: unknown; proof_size?: unknown } | null;
    const valid = (component: unknown): component is bigint =>
        typeof component === 'bigint' && component >= 0n && component <= BigInt(MAX_U64);
    if (!valid(weight?.ref_time) || !valid(weight?.proof_size)) {
        throw new TransactionWeightError(TX_WEIGHT_ERROR_MESSAGES.unavailable);
    }
    return { refTime: weight.ref_time, proofSize: weight.proof_size };
}

function readDispatchInfo(value: unknown): DispatchInfo {
    const info = value as { weight?: unknown; class?: { type?: unknown } } | null;
    const weight = readWeight(info?.weight);
    switch (info?.class?.type) {
        case 'Normal':
            return { weight, dispatchClass: 'normal' };
        case 'Operational':
            return { weight, dispatchClass: 'operational' };
        case 'Mandatory':
            return { weight, dispatchClass: 'mandatory' };
        default:
            throw new TransactionWeightError(TX_WEIGHT_ERROR_MESSAGES.unavailable);
    }
}

/** Keep technical RPC/codec details in verbose logs, never in operation errors. */
export async function withWeightCheck<T>(check: () => Promise<T>): Promise<T> {
    try {
        return await withTimeout(check(), RPC_TIMEOUT_MS, 'Runtime weight check');
    } catch (error) {
        debug('[chain/weight]', 'runtime weight check failed', errDetail(error));
        if (error instanceof TransactionWeightError) throw error;
        throw new TransactionWeightError(TX_WEIGHT_ERROR_MESSAGES.unavailable);
    }
}

/** Pin queries to one best block and reject metadata from a different runtime. */
export async function getWeightQueryBlock(chain: ChainHandle, payload?: SignerPayloadJSON): Promise<string> {
    const blockHash = await chain.request(RPC_METHODS.chain_getBlockHash, []);
    if (typeof blockHash !== 'string' || !/^0x[\da-f]{64}$/i.test(blockHash)) {
        throw new TransactionWeightError(TX_WEIGHT_ERROR_MESSAGES.unavailable);
    }
    const version = (await chain.request(RPC_METHODS.state_getRuntimeVersion, [blockHash])) as {
        specVersion?: unknown;
        transactionVersion?: unknown;
    } | null;
    if (
        version?.specVersion !== chain.specVersion ||
        version?.transactionVersion !== chain.transactionVersion ||
        (payload &&
            (payload.genesisHash !== chain.genesisHash ||
                Number(payload.specVersion) !== chain.specVersion ||
                Number(payload.transactionVersion) !== chain.transactionVersion))
    ) {
        invalidateChainHandle();
        throw new TransactionWeightError(TX_WEIGHT_ERROR_MESSAGES.changed);
    }
    return blockHash;
}

/**
 * Subtensor query_call_info returns RuntimeCall.call_weight, including dispatch guards.
 * It is the same value as_multi checks, without a multiplier or a fee conversion.
 */
export async function getCallDispatchInfo(
    chain: ChainHandle,
    callData: Uint8Array,
    blockHash: string,
): Promise<DispatchInfo> {
    const decoded = chain.decodeCall(toHex(callData));
    if (toHex(chain.buildCall(decoded.palletName, decoded.methodName, decoded.args)) !== toHex(callData)) {
        throw new TransactionWeightError(TX_WEIGHT_ERROR_MESSAGES.unavailable);
    }
    const call = { type: decoded.palletName, value: { type: decoded.methodName, value: decoded.args } };
    return readDispatchInfo(
        await chain.runtimeCall(
            RUNTIME_APIS.TransactionPaymentCallApi,
            RUNTIME_API_METHODS.TransactionPaymentCallApi.query_call_info,
            [call, callData.length],
            blockHash,
        ),
    );
}

/** Equality is sufficient; neither component may understate the runtime declaration. */
export function assertSufficientWeight(required: DispatchWeight, supplied: DispatchWeight): void {
    if (required.refTime > supplied.refTime || required.proofSize > supplied.proofSize) {
        throw new TransactionWeightError(TX_WEIGHT_ERROR_MESSAGES.changed);
    }
}

/** Query the complete extrinsic, using SCALE to preserve u64 precision and dispatch class. */
export async function assertExtrinsicWithinLimits(
    chain: ChainHandle,
    signedTxBytes: Uint8Array,
    blockHash: string,
): Promise<void> {
    // Runtime API arguments are Extrinsic followed by a fixed-width u32 length.
    // The extrinsic already carries its own SCALE length prefix.
    const args = new Uint8Array([...signedTxBytes, ...u32.enc(signedTxBytes.length)]);
    const result = await chain.request(RPC_METHODS.state_call, [
        `${RUNTIME_APIS.TransactionPaymentApi}_${RUNTIME_API_METHODS.TransactionPaymentApi.query_info}`,
        toHex(args),
        blockHash,
    ]);
    if (typeof result !== 'string' || result === '0x') {
        throw new TransactionWeightError(TX_WEIGHT_ERROR_MESSAGES.unavailable);
    }
    const info = readDispatchInfo(
        chain.decodeRuntimeCallResult(
            RUNTIME_APIS.TransactionPaymentApi,
            RUNTIME_API_METHODS.TransactionPaymentApi.query_info,
            result,
        ),
    );
    const weights = chain.getConstant(PALLETS.System, CONSTANTS.System.BlockWeights) as {
        per_class?: Record<string, { max_extrinsic?: unknown }>;
    } | null;
    const limits = weights?.per_class?.[info.dispatchClass];
    if (!limits || !Object.hasOwn(limits, 'max_extrinsic')) {
        throw new TransactionWeightError(TX_WEIGHT_ERROR_MESSAGES.unavailable);
    }
    // Option<Weight>::None has no per-extrinsic cap; block limits still apply on chain.
    if (limits.max_extrinsic != null) {
        const max = readWeight(limits.max_extrinsic);
        if (info.weight.refTime > max.refTime || info.weight.proofSize > max.proofSize) {
            throw new TransactionWeightError(TX_WEIGHT_ERROR_MESSAGES.exceedsLimit);
        }
    }
    // PAPI unwraps the single-field BlockLength { max: PerDispatchClass<u32> } struct.
    // The decoded constant has dispatch-class keys directly, without a `max` property.
    const lengths = chain.getConstant(PALLETS.System, CONSTANTS.System.BlockLength) as Record<string, unknown> | null;
    const maxLength = lengths?.[info.dispatchClass];
    if (typeof maxLength !== 'number' || !Number.isSafeInteger(maxLength) || maxLength < 0) {
        throw new TransactionWeightError(TX_WEIGHT_ERROR_MESSAGES.unavailable);
    }
    if (signedTxBytes.length > maxLength) throw new TransactionWeightError(TX_WEIGHT_ERROR_MESSAGES.exceedsLimit);
}
