import { blake2b } from '@noble/hashes/blake2b';
import { toHex } from '@polkadot-api/utils';
import type { ChainHandle } from '../chain';
import { PALLETS, CALLS } from '../chain/pallets';
import { ROOT_SUBNET } from '../../shared/constants';

export interface BatchEntry {
    hotkey: string;
    amountRao: string;
}

export interface StakingProxyFor {
    realAddress: string;
    proxyType: string;
    delay: number;
}

export interface StakingProxyAnnouncedFor {
    delegateAddress: string;
    realAddress: string;
    proxyType: string;
}

export interface StakingAnnouncementCallData {
    callData: Uint8Array;
    callHash: string;
    callDataHex: string;
}

export const SWAP_SAME_SUBNET_SAME_HOTKEY_ERROR = 'Cannot swap stake within the same subnet and validator.';

const DEFAULT_LIMIT_PRICE = '0';
const RAO_SQUARED = 1_000_000_000n * 1_000_000_000n;

export function buildStakeCallData(
    chain: ChainHandle,
    hotkey: string,
    netuid: number,
    amountRao: string | bigint,
    limitPrice: string,
    allowPartial: boolean,
): Uint8Array {
    if (netuid === ROOT_SUBNET.netuid) {
        return chain.buildCall(PALLETS.SubtensorModule, CALLS.SubtensorModule.add_stake, [
            hotkey,
            ROOT_SUBNET.netuid,
            amountRao,
        ]);
    }
    return chain.buildCall(PALLETS.SubtensorModule, CALLS.SubtensorModule.add_stake_limit, [
        hotkey,
        netuid,
        amountRao,
        limitPrice || DEFAULT_LIMIT_PRICE,
        allowPartial,
    ]);
}

export function buildUnstakeCallData(
    chain: ChainHandle,
    hotkey: string,
    netuid: number,
    amountRao: string | bigint,
    limitPrice: string,
    unstakeAll: boolean,
    allowPartial: boolean,
): Uint8Array {
    if (netuid === ROOT_SUBNET.netuid) {
        return chain.buildCall(PALLETS.SubtensorModule, CALLS.SubtensorModule.remove_stake, [
            hotkey,
            ROOT_SUBNET.netuid,
            amountRao,
        ]);
    }
    if (unstakeAll) {
        return chain.buildCall(PALLETS.SubtensorModule, CALLS.SubtensorModule.remove_stake_full_limit, [
            hotkey,
            netuid,
            limitPrice || DEFAULT_LIMIT_PRICE,
        ]);
    }
    return chain.buildCall(PALLETS.SubtensorModule, CALLS.SubtensorModule.remove_stake_limit, [
        hotkey,
        netuid,
        amountRao,
        limitPrice || DEFAULT_LIMIT_PRICE,
        allowPartial,
    ]);
}

/** The runtime holds a swap to origin price over destination price: out of root, whose price is 1, a ceiling on the price of
 *  alpha goes in as its inverse. */
function swapLimitPrice(originNetuid: number, destinationNetuid: number, limitPrice: string): string {
    const limit = BigInt(limitPrice || DEFAULT_LIMIT_PRICE);
    const buysOutOfRoot = originNetuid === ROOT_SUBNET.netuid && destinationNetuid !== ROOT_SUBNET.netuid;
    return (buysOutOfRoot && limit > 0n ? RAO_SQUARED / limit : limit).toString();
}

/** `limitPrice` is in rao of TAO per alpha when root is one of the two, else in alpha bought per alpha sold times 1e9. */
export function buildSwapStakeCallData(
    chain: ChainHandle,
    hotkey: string,
    originNetuid: number,
    destinationNetuid: number,
    amountRao: string | bigint,
    limitPrice: string,
    allowPartial: boolean,
): Uint8Array {
    return chain.buildCall(PALLETS.SubtensorModule, CALLS.SubtensorModule.swap_stake_limit, [
        hotkey,
        originNetuid,
        destinationNetuid,
        amountRao,
        swapLimitPrice(originNetuid, destinationNetuid, limitPrice),
        allowPartial,
    ]);
}

/** Takes the limit of `buildSwapStakeCallData`, except within a subnet, where a move trades nothing. */
export function buildMoveStakeCallData(
    chain: ChainHandle,
    originHotkey: string,
    destinationHotkey: string,
    originNetuid: number,
    destinationNetuid: number,
    amountRao: string | bigint,
    limitPrice: string,
    allowPartial: boolean,
): Uint8Array {
    const move = [originHotkey, destinationHotkey, originNetuid, destinationNetuid, amountRao];
    if (originNetuid === destinationNetuid) {
        return chain.buildCall(PALLETS.SubtensorModule, CALLS.SubtensorModule.move_stake, move);
    }
    return chain.buildCall(PALLETS.SubtensorModule, CALLS.SubtensorModule.move_stake_limit, [
        ...move,
        swapLimitPrice(originNetuid, destinationNetuid, limitPrice),
        allowPartial,
    ]);
}

export function buildTransferStakeCallData(
    chain: ChainHandle,
    destinationColdkey: string,
    hotkey: string,
    originNetuid: number,
    destinationNetuid: number,
    amountRao: string | bigint,
): Uint8Array {
    return chain.buildCall(PALLETS.SubtensorModule, CALLS.SubtensorModule.transfer_stake, [
        destinationColdkey,
        hotkey,
        originNetuid,
        destinationNetuid,
        amountRao,
    ]);
}

export function buildLockStakeCallData(
    chain: ChainHandle,
    hotkey: string,
    netuid: number,
    amountRao: string | bigint,
): Uint8Array {
    return chain.buildCall(PALLETS.SubtensorModule, CALLS.SubtensorModule.lock_stake, [hotkey, netuid, amountRao]);
}

export function buildMoveLockCallData(chain: ChainHandle, destinationHotkey: string, netuid: number): Uint8Array {
    return chain.buildCall(PALLETS.SubtensorModule, CALLS.SubtensorModule.move_lock, [destinationHotkey, netuid]);
}

export function buildSetPerpetualLockCallData(chain: ChainHandle, netuid: number, enabled: boolean): Uint8Array {
    return chain.buildCall(PALLETS.SubtensorModule, CALLS.SubtensorModule.set_perpetual_lock, [netuid, enabled]);
}

export interface LockStakeBatchParams {
    hotkey: string;
    netuid: number;
    amountRao: string | bigint;
    moveExistingLock?: boolean;
    setPerpetual?: boolean;
}

/**
 * Composes a lock operation as a single call or an atomic batch:
 *   [moveLock(hotkey, netuid)?, lockStake(hotkey, netuid, amount), setPerpetualLock(netuid, value)?]
 *
 * `moveLock` is prepended first so that, when relocating an existing lock to a new
 * hotkey, the following `lockStake` satisfies the chain's single-lock-per-hotkey
 * constraint (LockHotkeyMismatch). `setPerpetualLock` is appended only when a mode
 * change is requested.
 */
export function buildLockStakeBatchCallData(chain: ChainHandle, params: LockStakeBatchParams): Uint8Array {
    const calls: Uint8Array[] = [];
    if (params.moveExistingLock) calls.push(buildMoveLockCallData(chain, params.hotkey, params.netuid));
    calls.push(buildLockStakeCallData(chain, params.hotkey, params.netuid, params.amountRao));
    if (params.setPerpetual !== undefined) {
        calls.push(buildSetPerpetualLockCallData(chain, params.netuid, params.setPerpetual));
    }
    return calls.length === 1 ? calls[0] : chain.buildBatchAll(calls);
}

export function callDataHash(callData: Uint8Array): string {
    return toHex(blake2b(callData, { dkLen: 32 }));
}

export function callDataHex(callData: Uint8Array): string {
    return toHex(callData);
}

export function buildProxyStakeCallData(
    chain: ChainHandle,
    innerCallData: Uint8Array,
    proxyFor: StakingProxyFor,
): Uint8Array {
    if (proxyFor.delay > 0) {
        throw new Error('Delayed proxy staking must be built as an announcement.');
    }
    return chain.buildCall(PALLETS.Proxy, CALLS.Proxy.proxy, [proxyFor.realAddress, proxyFor.proxyType, innerCallData]);
}

/** The batch goes inside, all of it or none: a proxy succeeds whatever becomes of the call it carries. */
export function buildProxyBatchStakeCallData(
    chain: ChainHandle,
    innerCalls: Uint8Array[],
    proxyFor: StakingProxyFor,
): Uint8Array {
    if (proxyFor.delay > 0) {
        throw new Error('Delayed proxy staking batches must be built as announcements.');
    }
    return buildProxyStakeCallData(
        chain,
        innerCalls.length === 1 ? innerCalls[0] : chain.buildBatchAll(innerCalls),
        proxyFor,
    );
}

export function buildProxyAnnouncementCallData(
    chain: ChainHandle,
    innerCallData: Uint8Array,
    proxyFor: StakingProxyFor,
): StakingAnnouncementCallData {
    const hash = callDataHash(innerCallData);
    return {
        callData: chain.buildCall(PALLETS.Proxy, CALLS.Proxy.announce, [proxyFor.realAddress, hash]),
        callHash: hash,
        callDataHex: callDataHex(innerCallData),
    };
}

export function buildProxyAnnouncedCallData(
    chain: ChainHandle,
    innerCallData: Uint8Array,
    proxyFor: StakingProxyAnnouncedFor,
): Uint8Array {
    return chain.buildCall(PALLETS.Proxy, CALLS.Proxy.proxy_announced, [
        proxyFor.delegateAddress,
        proxyFor.realAddress,
        proxyFor.proxyType,
        innerCallData,
    ]);
}

export function shouldUseMoveStakeForSwap(
    originNetuid: number,
    destinationNetuid: number,
    hotkey: string,
    destinationHotkey?: string,
): boolean {
    const destHotkey = destinationHotkey?.trim() || hotkey;
    const sameSubnet = originNetuid === destinationNetuid;

    if (sameSubnet && destHotkey === hotkey) {
        throw new Error(SWAP_SAME_SUBNET_SAME_HOTKEY_ERROR);
    }
    if (sameSubnet) {
        return true;
    }
    return destHotkey !== hotkey;
}

export function shouldUseMoveStakeForSwapBatch(
    originNetuid: number,
    destinationNetuid: number,
    destinationHotkey?: string,
): boolean {
    const sameSubnet = originNetuid === destinationNetuid;
    if (sameSubnet && !destinationHotkey?.trim()) {
        throw new Error(SWAP_SAME_SUBNET_SAME_HOTKEY_ERROR);
    }
    if (sameSubnet) {
        return true;
    }
    return Boolean(destinationHotkey?.trim());
}

export function buildBatchUnstakeCallData(
    chain: ChainHandle,
    entries: BatchEntry[],
    netuid: number,
    limitPrice: string,
): Uint8Array {
    const calls = entries.map((e) =>
        netuid === ROOT_SUBNET.netuid
            ? chain.buildCall(PALLETS.SubtensorModule, CALLS.SubtensorModule.remove_stake, [
                  e.hotkey,
                  netuid,
                  e.amountRao,
              ])
            : chain.buildCall(PALLETS.SubtensorModule, CALLS.SubtensorModule.remove_stake_full_limit, [
                  e.hotkey,
                  netuid,
                  limitPrice || DEFAULT_LIMIT_PRICE,
              ]),
    );
    return calls.length === 1 ? calls[0] : chain.buildBatchAll(calls);
}

export function buildBatchUnstakeCalls(
    chain: ChainHandle,
    entries: BatchEntry[],
    netuid: number,
    limitPrice: string,
): Uint8Array[] {
    return entries.map((e) =>
        netuid === ROOT_SUBNET.netuid
            ? chain.buildCall(PALLETS.SubtensorModule, CALLS.SubtensorModule.remove_stake, [
                  e.hotkey,
                  netuid,
                  e.amountRao,
              ])
            : chain.buildCall(PALLETS.SubtensorModule, CALLS.SubtensorModule.remove_stake_full_limit, [
                  e.hotkey,
                  netuid,
                  limitPrice || DEFAULT_LIMIT_PRICE,
              ]),
    );
}

export function buildBatchSwapStakeCallData(
    chain: ChainHandle,
    entries: BatchEntry[],
    originNetuid: number,
    destinationNetuid: number,
    limitPrice: string,
    allowPartial: boolean,
): Uint8Array {
    const calls = entries.map((e) =>
        buildSwapStakeCallData(chain, e.hotkey, originNetuid, destinationNetuid, e.amountRao, limitPrice, allowPartial),
    );
    return calls.length === 1 ? calls[0] : chain.buildBatchAll(calls);
}

export function buildBatchSwapStakeCalls(
    chain: ChainHandle,
    entries: BatchEntry[],
    originNetuid: number,
    destinationNetuid: number,
    limitPrice: string,
    allowPartial: boolean,
): Uint8Array[] {
    return entries.map((e) =>
        buildSwapStakeCallData(chain, e.hotkey, originNetuid, destinationNetuid, e.amountRao, limitPrice, allowPartial),
    );
}

export function buildBatchMoveStakeCallData(
    chain: ChainHandle,
    entries: BatchEntry[],
    destinationHotkey: string,
    originNetuid: number,
    destinationNetuid: number,
    limitPrice: string,
    allowPartial: boolean,
): Uint8Array {
    const calls = buildBatchMoveStakeCalls(
        chain,
        entries,
        destinationHotkey,
        originNetuid,
        destinationNetuid,
        limitPrice,
        allowPartial,
    );
    return calls.length === 1 ? calls[0] : chain.buildBatchAll(calls);
}

export function buildBatchMoveStakeCalls(
    chain: ChainHandle,
    entries: BatchEntry[],
    destinationHotkey: string,
    originNetuid: number,
    destinationNetuid: number,
    limitPrice: string,
    allowPartial: boolean,
): Uint8Array[] {
    return entries.map((e) =>
        buildMoveStakeCallData(
            chain,
            e.hotkey,
            destinationHotkey,
            originNetuid,
            destinationNetuid,
            e.amountRao,
            limitPrice,
            allowPartial,
        ),
    );
}
