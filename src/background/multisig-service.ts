/**
 * Service worker module: multisig service.
 */
import { trackCallStart, trackCallEnd } from './chain/transport';
import { fetchBalances } from './balance';
import { hexToBytes, multisigEntriesPrefix, extractCallHashFromKey } from './chain-utils';
import { getChainHandle, type ChainHandle, PALLETS, CALLS, STORAGE, CONSTANTS } from './chain';
import { debug, errDetail } from '../shared/logger';
import { decodeAddress } from '@polkadot/util-crypto';
import type { PendingMultisigOp } from '../shared/types';
import { MULTISIG_OPENING_MAX_WEIGHT } from '../shared/constants';

/** Timepoint and max_weight of an as_multi approval that executes the call. */
export interface MultisigFinalApproval {
    timepoint: { height: number; index: number };
    maxWeight: { refTime: bigint; proofSize: bigint };
}

/**
 * Shared builder for asMulti / asMultiThreshold1 call data.
 * Returns SCALE-encoded call data (Uint8Array) instead of a SubmittableExtrinsic.
 * Without `finalApproval` it builds an opening approval: no timepoint and zero max_weight.
 */
export function buildAsMultiExtrinsic(
    chain: ChainHandle,
    threshold: number,
    allSignatories: string[],
    signatoryAddress: string,
    innerCallData: Uint8Array,
    finalApproval?: MultisigFinalApproval,
): Uint8Array {
    const otherSignatories = getOtherSignatories(allSignatories, signatoryAddress);
    if (threshold === 1) {
        return chain.buildCall(PALLETS.Multisig, CALLS.Multisig.as_multi_threshold1, [otherSignatories, innerCallData]);
    }
    const maxWeight = finalApproval
        ? { ref_time: finalApproval.maxWeight.refTime, proof_size: finalApproval.maxWeight.proofSize }
        : {
              ref_time: BigInt(MULTISIG_OPENING_MAX_WEIGHT.refTime),
              proof_size: BigInt(MULTISIG_OPENING_MAX_WEIGHT.proofSize),
          };
    return chain.buildCall(PALLETS.Multisig, CALLS.Multisig.as_multi, [
        threshold,
        otherSignatories,
        finalApproval?.timepoint,
        innerCallData,
        maxWeight,
    ]);
}

/** Shared builder for non-final approveAsMulti call data. */
export function buildApproveAsMultiExtrinsic(
    chain: ChainHandle,
    threshold: number,
    allSignatories: string[],
    signatoryAddress: string,
    timepoint: { height: number; index: number },
    callHash: string,
): Uint8Array {
    const otherSignatories = getOtherSignatories(allSignatories, signatoryAddress);
    return chain.buildCall(PALLETS.Multisig, CALLS.Multisig.approve_as_multi, [
        threshold,
        otherSignatories,
        timepoint,
        callHash,
        { ref_time: 0n, proof_size: 0n },
    ]);
}

export function getOtherSignatories(allSignatories: string[], callerAddress: string): string[] {
    return allSignatories
        .filter((address) => address !== callerAddress)
        .sort((left, right) => {
            const leftKey = decodeAddress(left);
            const rightKey = decodeAddress(right);
            for (let index = 0; index < leftKey.length; index += 1) {
                if (leftKey[index] !== rightKey[index]) {
                    return leftKey[index] - rightKey[index];
                }
            }
            return 0;
        });
}

export function isFinalApproval(currentApprovals: string[], threshold: number): boolean {
    return currentApprovals.length + 1 >= threshold;
}

export function isDepositor(depositorAddress: string, callerAddress: string): boolean {
    return depositorAddress === callerAddress;
}

export interface MultisigFundingInput {
    free: bigint | null | undefined;
    reserved: bigint | null | undefined;
    frozen: bigint | null | undefined;
    existentialDeposit: bigint | null | undefined;
    estimatedFee: bigint | null | undefined;
    reserveAmount: bigint | null | undefined;
}

export function hasSufficientMultisigFunding({
    free,
    reserved,
    frozen,
    existentialDeposit,
    estimatedFee,
    reserveAmount,
}: MultisigFundingInput): boolean {
    if (
        free == null ||
        reserved == null ||
        frozen == null ||
        existentialDeposit == null ||
        estimatedFee == null ||
        reserveAmount == null
    ) {
        return false;
    }
    if (
        free < 0n ||
        reserved < 0n ||
        frozen < 0n ||
        existentialDeposit < 0n ||
        estimatedFee < 0n ||
        reserveAmount < 0n
    ) {
        return false;
    }

    const frozenMinusReserved = frozen > reserved ? frozen - reserved : 0n;
    const feeWithdrawalFloor = existentialDeposit > frozenMinusReserved ? existentialDeposit : frozenMinusReserved;
    if (free < estimatedFee) return false;

    const postFeeFree = free - estimatedFee;
    if (postFeeFree < feeWithdrawalFloor) return false;
    if (reserveAmount === 0n) return true;

    if (postFeeFree < reserveAmount) return false;
    const postReserveFree = postFeeFree - reserveAmount;
    // Currency::reserve applies the full frozen floor to post-reserve free balance.
    return postReserveFree >= frozen;
}

export async function getPendingMultisigOps(
    rpcEndpoint: string,
    multisigAddress: string,
): Promise<PendingMultisigOp[]> {
    trackCallStart();
    try {
        return await parseMultisigEntries(rpcEndpoint, multisigAddress);
    } finally {
        trackCallEnd();
    }
}

async function parseMultisigEntries(rpcEndpoint: string, multisigAddress: string): Promise<PendingMultisigOp[]> {
    const pubKey = decodeAddress(multisigAddress);
    const prefix = multisigEntriesPrefix(pubKey);

    const chain = await getChainHandle(rpcEndpoint);
    const keys = await chain.getRawStorageKeys(prefix, 100);
    if (keys.length === 0) return [];

    const decoded = (await chain.batchDecodeStorage(PALLETS.Multisig, STORAGE.Multisig.Multisigs, keys)) as Array<
        { when: { height: number; index: number }; deposit: bigint; depositor: string; approvals: string[] } | undefined
    >;

    const ops: PendingMultisigOp[] = [];
    for (let i = 0; i < keys.length; i++) {
        const value = decoded[i];
        if (!value) continue;
        try {
            const callHash = extractCallHashFromKey(keys[i]);
            ops.push({
                callHash,
                when: value.when,
                depositRao: value.deposit.toString(),
                depositor: value.depositor,
                approvals: value.approvals,
                callDataHex: null,
                decodedCall: null,
            });
        } catch (err) {
            debug('[multisig-service]', 'failed to parse multisig entry, skipping', {
                storageKey: keys[i],
                error: errDetail(err),
            });
            continue;
        }
    }
    return ops;
}

export async function getMultisigDepositInfo(
    rpcEndpoint: string,
): Promise<{ depositBase: bigint; depositFactor: bigint }> {
    trackCallStart();
    try {
        const chain = await getChainHandle(rpcEndpoint);
        return {
            depositBase: BigInt(chain.getConstant(PALLETS.Multisig, CONSTANTS.Multisig.DepositBase) as number | bigint),
            depositFactor: BigInt(
                chain.getConstant(PALLETS.Multisig, CONSTANTS.Multisig.DepositFactor) as number | bigint,
            ),
        };
    } finally {
        trackCallEnd();
    }
}

export function calculateMultisigDeposit(depositBase: bigint, depositFactor: bigint, threshold: number): bigint {
    return depositBase + BigInt(threshold) * depositFactor;
}

export async function estimateMultisigFee(
    rpcEndpoint: string,
    signatoryAddress: string,
    threshold: number,
    allSignatories: string[],
    innerCallHex: string,
    authorizationProfile?: import('../domain/subtensor-crypto/types').CryptoProfile,
): Promise<{ partialFeeRao: string }> {
    trackCallStart();
    try {
        const chain = await getChainHandle(rpcEndpoint);
        const innerCallData = hexToBytes(innerCallHex);
        const callData = buildAsMultiExtrinsic(chain, threshold, allSignatories, signatoryAddress, innerCallData);
        const { payload } = await chain.getSignerPayload(callData, signatoryAddress);
        const fee = await chain.getFeeEstimate(authorizationProfile ? { ...payload, authorizationProfile } : payload);
        return { partialFeeRao: fee.toString() };
    } finally {
        trackCallEnd();
    }
}

export async function verifyMultisigOnChain(
    rpcEndpoint: string,
    address: string,
): Promise<{ exists: boolean; freeBalance: bigint }> {
    trackCallStart();
    try {
        const balances = await fetchBalances([address], rpcEndpoint);
        const balance = balances[address];
        const freeBalance = balance ?? 0n;
        return { exists: freeBalance > 0n, freeBalance };
    } finally {
        trackCallEnd();
    }
}
