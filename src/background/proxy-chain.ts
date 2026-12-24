import type { PureProxyCreationQuote } from '../shared/messages';
import { canAffordFeeAndReserve } from './balance';
import type { CryptoProfile } from '../domain/subtensor-crypto/types';
/**
 * Service worker module: proxy chain.
 */
import { blake2AsU8a, decodeAddress, encodeAddress } from '@polkadot/util-crypto';
import { blake2b } from '@noble/hashes/blake2b';
import { toHex, fromHex } from '@polkadot-api/utils';
import { BITTENSOR_SS58_PREFIX, PURE_CREATED_EVENT } from '../shared/constants';
import { parseExtrinsicIndexFromEventValue } from '../shared/utils';
import type {
    SignPayloadRequest,
    PendingAnnouncement,
    PureProxyChainDelegate,
    PureProxyHoldings,
    PureProxyMeta,
} from '../shared/types';
import { trackCallStart, trackCallEnd } from './chain/transport';
import { getProxyFilterData, getProxyTypeIndex } from './proxy-filter';
import { withTimeout } from './utils';
import { debug, errDetail } from '../shared/logger';
import type { TxSubmitResult } from './signing';
import { buildAsMultiExtrinsic } from './multisig-service';
import {
    getChainHandle,
    type ChainHandle,
    type InclusionEvent,
    type RawDecodedCall,
    PALLETS,
    CALLS,
    STORAGE,
    CONSTANTS,
    RPC_METHODS,
} from './chain';
import { RUNTIME_APIS, RUNTIME_API_METHODS } from './chain/pallets';

interface ChainHandleLike {
    buildCall(pallet: string, method: string, args: unknown): Uint8Array;
}

const PROXY_QUERY_TIMEOUT_MS = 30_000;

const PURE_PROXY_DERIVATION_PREFIX = new TextEncoder().encode('modlpy/proxy____');

/**
 * Deterministically derive the SS58 address of a pure proxy from its creation parameters.
 * Replicates the Substrate `pure_account` function (pallet-proxy).
 *
 * SCALE payload layout (59 bytes):
 *   [0..16)  prefix          — b"modlpy/proxy____"  [u8;16] raw
 *   [16..48) spawner         — AccountId32          [u8;32] raw
 *   [48..52) blockHeight     — u32 LE
 *   [52..56) extrinsicIndex  — u32 LE
 *   [56]     proxyType       — enum variant u8
 *   [57..59) spawnerIndex    — u16 LE
 */
export function derivePureProxyAddress(
    spawner: string,
    proxyType: string,
    spawnerIndex: number,
    blockHeight: number,
    extrinsicIndex: number,
): string {
    const typeIndex = getProxyTypeIndex(proxyType);

    const spawnerBytes = decodeAddress(spawner);
    const payload = new Uint8Array(59);
    payload.set(PURE_PROXY_DERIVATION_PREFIX, 0);
    payload.set(spawnerBytes, 16);
    new DataView(payload.buffer).setUint32(48, blockHeight, true);
    new DataView(payload.buffer).setUint32(52, extrinsicIndex, true);
    payload[56] = typeIndex;
    new DataView(payload.buffer).setUint16(57, spawnerIndex, true);

    const hash = blake2AsU8a(payload, 256);
    return encodeAddress(hash, BITTENSOR_SS58_PREFIX);
}

/** Whether `address` is the pure proxy these creation terms make: anyone can write terms beside an account of their own. */
export async function isPureProxyOf(rpcEndpoint: string, address: string, meta: PureProxyMeta): Promise<boolean> {
    const chain = await getChainHandle(rpcEndpoint);
    await getProxyFilterData(chain, rpcEndpoint);
    try {
        const { spawner, proxyType, spawnerIndex, creationHeight, creationExtrinsicIndex } = meta;
        return (
            derivePureProxyAddress(spawner, proxyType, spawnerIndex, creationHeight, creationExtrinsicIndex) === address
        );
    } catch {
        return false;
    }
}

/** Proxy pallet consts used for deposit math (shape is stable; generated types may omit fields). */
export type ProxyDepositConsts = {
    proxyDepositBase: { toString(): string };
    proxyDepositFactor: { toString(): string };
};

export type AnnouncementDepositConsts = {
    announcementDepositBase: { toString(): string };
    announcementDepositFactor: { toString(): string };
};

export async function getAnnouncementDepositInfo(
    rpcEndpoint: string,
): Promise<{ depositBase: bigint; depositFactor: bigint }> {
    const chain = await getChainHandle(rpcEndpoint);
    const depositBase = chain.getConstant(PALLETS.Proxy, CONSTANTS.Proxy.AnnouncementDepositBase) as bigint;
    const depositFactor = chain.getConstant(PALLETS.Proxy, CONSTANTS.Proxy.AnnouncementDepositFactor) as bigint;
    return { depositBase, depositFactor };
}

export interface ChainProxyEntry {
    delegate: string;
    proxyType: string;
    delay: number;
}

/** Estimate fee for call data via ChainHandle's getSignerPayload + getFeeEstimate. */
async function estimateFeeForCallData(
    chain: ChainHandle,
    callData: Uint8Array,
    address: string,
    label: string,
    authorizationProfile?: CryptoProfile,
): Promise<bigint> {
    const { payload } = await withTimeout(
        chain.getSignerPayload(callData, address),
        PROXY_QUERY_TIMEOUT_MS,
        `${label} payload`,
    );
    return withTimeout(
        chain.getFeeEstimate(authorizationProfile ? { ...payload, authorizationProfile } : payload),
        PROXY_QUERY_TIMEOUT_MS,
        label,
    );
}

/** Extract proxy entry count from decoded proxy.proxies storage (tuple: [Vec<ProxyDef>, Balance]). */
function extractProxyCount(proxiesResult: unknown): number {
    if (!proxiesResult) return 0;
    if (Array.isArray(proxiesResult)) {
        const first = proxiesResult[0];
        return Array.isArray(first) ? first.length : 0;
    }
    return 0;
}

/** Runtime authentication_kind precedence, evaluated for the dispatch origin, never its signer profile. */
export async function requiresProtectedPure(chain: ChainHandle, origin: string, blockHash: string): Promise<boolean> {
    if (chain.getPalletIndex(PALLETS.HashedAccounts) < 0) return false;
    if (await chain.getStorage(PALLETS.HashedAccounts, STORAGE.HashedAccounts.Accounts, [origin], blockHash))
        return false;
    if (await chain.getStorage(PALLETS.HashedAccounts, STORAGE.HashedAccounts.MlDsaAccounts, [origin], blockHash))
        return true;
    return Boolean(
        await chain.getStorage(PALLETS.HashedAccounts, STORAGE.HashedAccounts.DerivedAuthorities, [origin], blockHash),
    );
}

export async function assertPureProxySetupCompatible(
    chain: ChainHandle,
    origin: string,
    target: string,
    atBlock?: string,
): Promise<void> {
    const blockHash = atBlock ?? ((await chain.request(RPC_METHODS.chain_getFinalizedHead, [])) as string);
    if (
        (await requiresProtectedPure(chain, origin, blockHash)) &&
        !(await requiresProtectedPure(chain, target, blockHash))
    )
        throw Object.assign(new Error('Protected Pure Proxy requires a registered PQ controller.'), {
            i18nKey: 'accounts:pureProxy.create.incompatibleMultisig',
        });
}

export function assertPureCreationQuote(actual: PureProxyCreationQuote, expected?: PureProxyCreationQuote): void {
    // Existing callers without a quote retain ordinary creation; a new permanent charge needs explicit review.
    if (!expected && !actual.protected) return;
    if (
        !expected ||
        Object.keys(actual).some(
            (key) => actual[key as keyof PureProxyCreationQuote] !== expected[key as keyof PureProxyCreationQuote],
        )
    )
        throw Object.assign(new Error('Pure Proxy costs changed.'), {
            i18nKey: 'accounts:pureProxy.create.termsChanged',
        });
}

/** What an account holds, which its destruction loses: `kill_pure` drops the only key to it and moves nothing out. */
export async function readPureProxyHoldings(chain: ChainHandle, pureAddress: string): Promise<PureProxyHoldings> {
    const [account, stakes, lending] = await Promise.all([
        chain.getStorage(PALLETS.System, STORAGE.System.Account, [pureAddress]) as Promise<
            { data: { free: bigint; reserved: bigint } } | undefined
        >,
        chain.runtimeCall(
            RUNTIME_APIS.StakeInfoRuntimeApi,
            RUNTIME_API_METHODS.StakeInfoRuntimeApi.getStakeInfoForColdkeys,
            [[pureAddress]],
        ) as Promise<Array<[string, Array<{ netuid: number; stake: bigint }>]> | undefined>,
        chain.getPalletIndex(PALLETS.Lending) < 0
            ? undefined
            : (chain.getStorage(PALLETS.Lending, STORAGE.Lending.HolderPositions, [pureAddress]) as Promise<
                  unknown[] | undefined
              >),
    ]);
    const staked = new Map<number, bigint>();
    for (const { netuid, stake } of (stakes ?? []).flatMap(([, positions]) => positions)) {
        if (stake > 0n) staked.set(netuid, (staked.get(netuid) ?? 0n) + stake);
    }
    return {
        address: pureAddress,
        taoRao: String(account ? account.data.free + account.data.reserved : 0n),
        stakes: [...staked].map(([netuid, stake]) => ({ netuid, amountRao: stake.toString() })),
        lendingPositions: (lending ?? []).length,
    };
}

/** Whether an account holds more than was shown. A stake grows at each epoch: a hundredth more is still what was shown. */
export function holdsMoreThan(now: PureProxyHoldings, shown?: PureProxyHoldings): boolean {
    const more = (held: string, seen: string | undefined) => BigInt(held) * 100n > BigInt(seen ?? 0) * 101n;
    return (
        more(now.taoRao, shown?.taoRao) ||
        now.lendingPositions > (shown?.lendingPositions ?? 0) ||
        now.stakes.some(({ netuid, amountRao }) =>
            more(amountRao, shown?.stakes.find((stake) => stake.netuid === netuid)?.amountRao),
        )
    );
}

/** Refuses to destroy a pure proxy that holds more than its signer was shown and gave up. */
export async function assertPureProxyEmpty(
    chain: ChainHandle,
    pureAddress: string,
    givenUp: readonly PureProxyHoldings[] = [],
): Promise<void> {
    const shown = givenUp.find(({ address }) => address === pureAddress);
    if (holdsMoreThan(await readPureProxyHoldings(chain, pureAddress), shown))
        throw new Error('accounts:pureProxy.details.destroyHasFundsTitle');
}

interface KillPureTerms {
    spawner: { type: string; value: string };
    proxy_type: { type: string };
    index: number;
    height: number;
    ext_index: number;
}

/** The pure proxies a call destroys, whatever wraps it: only the account its own terms derive can dispatch `kill_pure`. */
async function pureProxiesDestroyedBy(chain: ChainHandle, rpcEndpoint: string, callDataHex: string): Promise<string[]> {
    const destructions: KillPureTerms[] = [];
    const visit = ({ palletName, methodName, args, innerCalls }: RawDecodedCall): void => {
        innerCalls?.forEach(visit);
        if (palletName !== PALLETS.Proxy || methodName !== CALLS.Proxy.kill_pure) return;
        const terms = args as unknown as KillPureTerms;
        // The runtime resolves an account written as `Id` alone: any other form fails there.
        if (terms.spawner.type === 'Id') destructions.push(terms);
    };
    visit(chain.decodeCallRecursive(callDataHex));
    if (destructions.length > 0) await getProxyFilterData(chain, rpcEndpoint);
    return destructions.map(({ spawner, proxy_type, index, height, ext_index }) =>
        derivePureProxyAddress(spawner.value, proxy_type.type, index, height, ext_index),
    );
}

/** What signing `callDataHex` would lose for good; empty unless it destroys a pure proxy that still holds something. */
export async function readDestroyedHoldings(rpcEndpoint: string, callDataHex: string): Promise<PureProxyHoldings[]> {
    const chain = await getChainHandle(rpcEndpoint);
    const destroyed = await pureProxiesDestroyedBy(chain, rpcEndpoint, callDataHex);
    const holdings = await Promise.all(destroyed.map((address) => readPureProxyHoldings(chain, address)));
    return holdings.filter((held) => holdsMoreThan(held));
}

/** Refuses a call that destroys a pure proxy holding more than its signer was shown and gave up. */
export async function assertNothingLost(
    rpcEndpoint: string,
    callDataHex: string,
    givenUp?: readonly PureProxyHoldings[],
): Promise<void> {
    const chain = await getChainHandle(rpcEndpoint);
    const destroyed = await pureProxiesDestroyedBy(chain, rpcEndpoint, callDataHex);
    await Promise.all(destroyed.map((address) => assertPureProxyEmpty(chain, address, givenUp)));
}

/** Build kill_pure call data via ChainHandle. */
function killPureCallData(
    chain: ChainHandleLike,
    spawner: string,
    proxyType: string,
    index: number,
    height: number,
    extIndex: number,
): Uint8Array {
    return chain.buildCall(PALLETS.Proxy, CALLS.Proxy.kill_pure, {
        spawner: { Id: spawner },
        proxy_type: proxyType,
        index,
        height,
        ext_index: extIndex,
    });
}

export async function queryChainProxies(
    rpcEndpoint: string,
    realAddress: string,
    blockHash?: string,
): Promise<ChainProxyEntry[]> {
    trackCallStart();
    try {
        const chain = await getChainHandle(rpcEndpoint);
        try {
            await getProxyFilterData(chain, rpcEndpoint);
        } catch (err) {
            debug('[proxy-chain]', 'proxy type metadata unavailable for proxy query', errDetail(err));
        }

        const decoded = (await chain.getStorage(PALLETS.Proxy, STORAGE.Proxy.Proxies, [realAddress], blockHash)) as
            [Array<{ delegate: string; proxy_type: { type: string }; delay: number }>, bigint] | undefined;
        if (!decoded) return [];

        return decoded[0].map((e) => ({
            delegate: e.delegate,
            proxyType: e.proxy_type.type,
            delay: e.delay,
        }));
    } finally {
        trackCallEnd();
    }
}

/** Call data granting that the signing real account pays fees for proxy calls made by `delegateAddress`. */
export function buildRealPaysFeeOptInCallData(chain: ChainHandleLike, delegateAddress: string): Uint8Array {
    try {
        return chain.buildCall(PALLETS.Proxy, CALLS.Proxy.set_real_pays_fee, {
            delegate: { Id: delegateAddress },
            pays_fee: true,
        });
    } catch (err) {
        debug('[proxy-chain]', 'set_real_pays_fee call build failed', errDetail(err));
        throw new Error('setRealPaysFee is not available on this network version.');
    }
}

export async function queryRealPaysFee(
    rpcEndpoint: string,
    realAddress: string,
    delegateAddress: string,
): Promise<boolean> {
    trackCallStart();
    try {
        const chain = await getChainHandle(rpcEndpoint);
        const storageKey = chain.buildStorageKey(PALLETS.Proxy, STORAGE.Proxy.RealPaysFeeConsentV1, [
            realAddress,
            delegateAddress,
        ]);
        const raw = (await chain.request(RPC_METHODS.state_getStorage, [storageKey])) as string | null;
        return raw !== null;
    } catch (err) {
        debug('[proxy-chain]', 'realPaysFee storage lookup failed', errDetail(err));
        return false;
    } finally {
        trackCallEnd();
    }
}

/**
 * Queries chain for all delegates of a pure proxy, including realPaysFee flag.
 * Uses Promise.allSettled for realPaysFee to allow partial results on RPC failure.
 */
export async function queryPureProxyDelegatesWithFee(
    rpcEndpoint: string,
    pureAddress: string,
): Promise<PureProxyChainDelegate[]> {
    const proxies = await queryChainProxies(rpcEndpoint, pureAddress);
    if (proxies.length === 0) return [];

    const feeResults = await Promise.allSettled(
        proxies.map((p) => queryRealPaysFee(rpcEndpoint, pureAddress, p.delegate)),
    );

    return proxies.map((p, i) => ({
        delegate: p.delegate,
        proxyType: p.proxyType,
        delay: p.delay,
        realPaysFee: feeResults[i].status === 'fulfilled' ? feeResults[i].value : false,
    }));
}

export async function estimateProxyTransferFee(
    rpcEndpoint: string,
    delegateAddress: string,
    realAddress: string,
    proxyType: string,
    toAddress: string,
    amountRao: bigint,
    isMaxSend?: boolean,
    authorizationProfile?: CryptoProfile,
): Promise<{ partialFeeRao: string }> {
    trackCallStart();
    try {
        const chain = await getChainHandle(rpcEndpoint);
        const innerCallData = isMaxSend
            ? chain.buildCall(PALLETS.Balances, CALLS.Balances.transfer_all, {
                  dest: { Id: toAddress },
                  keep_alive: false,
              })
            : chain.buildCall(PALLETS.Balances, CALLS.Balances.transfer_keep_alive, {
                  dest: { Id: toAddress },
                  value: amountRao,
              });
        const proxyCallData = chain.buildCall(PALLETS.Proxy, CALLS.Proxy.proxy, {
            real: { Id: realAddress },
            force_proxy_type: proxyType,
            call: innerCallData,
        });
        const fee = await estimateFeeForCallData(
            chain,
            proxyCallData,
            delegateAddress,
            'Proxy fee estimation',
            authorizationProfile,
        );
        return { partialFeeRao: fee.toString() };
    } finally {
        trackCallEnd();
    }
}

export async function estimateCreateProxyFee(
    rpcEndpoint: string,
    realAddress: string,
    delegateAddress: string,
    proxyType: string,
    delay: number,
    withRealPaysFee: boolean,
    authorizationProfile?: CryptoProfile,
): Promise<{ partialFeeRao: string; depositRao: string; realPaysFeeEstimateRao?: string }> {
    trackCallStart();
    try {
        const chain = await getChainHandle(rpcEndpoint);
        const addProxyCallData = chain.buildCall(PALLETS.Proxy, CALLS.Proxy.add_proxy, {
            delegate: { Id: delegateAddress },
            proxy_type: proxyType,
            delay,
        });

        if (withRealPaysFee) {
            const setFeeCallData = buildRealPaysFeeOptInCallData(chain, delegateAddress);
            const batchCallData = chain.buildBatchAll([addProxyCallData, setFeeCallData]);
            const [baseFee, combinedFee, proxiesResult] = await Promise.all([
                estimateFeeForCallData(chain, addProxyCallData, realAddress, 'Base proxy fee', authorizationProfile),
                estimateFeeForCallData(chain, batchCallData, realAddress, 'Combined fee', authorizationProfile),
                withTimeout(
                    chain.getStorage(PALLETS.Proxy, STORAGE.Proxy.Proxies, [realAddress]),
                    PROXY_QUERY_TIMEOUT_MS,
                    'Proxy count',
                ),
            ]);

            let depositRao = '0';
            try {
                const base = chain.getConstant(PALLETS.Proxy, CONSTANTS.Proxy.ProxyDepositBase) as bigint;
                const factor = chain.getConstant(PALLETS.Proxy, CONSTANTS.Proxy.ProxyDepositFactor) as bigint;
                const currentCount = extractProxyCount(proxiesResult);
                const newTotal = base + factor * BigInt(currentCount + 1);
                const oldTotal = currentCount === 0 ? 0n : base + factor * BigInt(currentCount);
                depositRao = (newTotal - oldTotal).toString();
            } catch (err) {
                debug('[proxy-chain]', 'create proxy deposit consts lookup failed', errDetail(err));
            }

            return {
                partialFeeRao: baseFee.toString(),
                depositRao,
                realPaysFeeEstimateRao: (combinedFee - baseFee).toString(),
            };
        }

        const [fee, proxiesResult] = await Promise.all([
            estimateFeeForCallData(
                chain,
                addProxyCallData,
                realAddress,
                'Create proxy fee estimation',
                authorizationProfile,
            ),
            withTimeout(
                chain.getStorage(PALLETS.Proxy, STORAGE.Proxy.Proxies, [realAddress]),
                PROXY_QUERY_TIMEOUT_MS,
                'Proxy count query',
            ),
        ]);

        let depositRao = '0';
        try {
            const base = chain.getConstant(PALLETS.Proxy, CONSTANTS.Proxy.ProxyDepositBase) as bigint;
            const factor = chain.getConstant(PALLETS.Proxy, CONSTANTS.Proxy.ProxyDepositFactor) as bigint;
            const currentCount = extractProxyCount(proxiesResult);
            const newTotal = base + factor * BigInt(currentCount + 1);
            const oldTotal = currentCount === 0 ? 0n : base + factor * BigInt(currentCount);
            depositRao = (newTotal - oldTotal).toString();
        } catch (err) {
            debug('[proxy-chain]', 'create proxy deposit consts lookup failed', errDetail(err));
        }

        return { partialFeeRao: fee.toString(), depositRao };
    } finally {
        trackCallEnd();
    }
}

export async function estimateRevokeProxyFee(
    rpcEndpoint: string,
    realAddress: string,
    delegateAddress: string,
    proxyType: string,
    delay: number,
    authorizationProfile?: CryptoProfile,
): Promise<{ partialFeeRao: string }> {
    trackCallStart();
    try {
        const chain = await getChainHandle(rpcEndpoint);
        const callData = chain.buildCall(PALLETS.Proxy, CALLS.Proxy.remove_proxy, {
            delegate: { Id: delegateAddress },
            proxy_type: proxyType,
            delay,
        });
        const fee = await estimateFeeForCallData(
            chain,
            callData,
            realAddress,
            'Revoke proxy fee estimation',
            authorizationProfile,
        );
        return { partialFeeRao: fee.toString() };
    } finally {
        trackCallEnd();
    }
}

export async function estimateBatchRevokeProxyFee(
    rpcEndpoint: string,
    realAddress: string,
    definitions: Array<{ delegateAddress: string; proxyType: string; delay: number }>,
    authorizationProfile?: CryptoProfile,
): Promise<{ partialFeeRao: string }> {
    trackCallStart();
    try {
        const chain = await getChainHandle(rpcEndpoint);
        let callData: Uint8Array;
        if (definitions.length === 1) {
            const d = definitions[0];
            callData = chain.buildCall(PALLETS.Proxy, CALLS.Proxy.remove_proxy, {
                delegate: { Id: d.delegateAddress },
                proxy_type: d.proxyType,
                delay: d.delay,
            });
        } else {
            const calls = definitions.map((d) =>
                chain.buildCall(PALLETS.Proxy, CALLS.Proxy.remove_proxy, {
                    delegate: { Id: d.delegateAddress },
                    proxy_type: d.proxyType,
                    delay: d.delay,
                }),
            );
            callData = chain.buildBatchAll(calls);
        }
        const fee = await estimateFeeForCallData(
            chain,
            callData,
            realAddress,
            'Batch revoke proxy fee estimation',
            authorizationProfile,
        );
        return { partialFeeRao: fee.toString() };
    } finally {
        trackCallEnd();
    }
}

export async function estimateAddPureProxyTypeFee(
    rpcEndpoint: string,
    pureProxyAddress: string,
    controllerAddress: string,
    controllerProxyType: string,
    newProxyType: string,
    delay: number,
    authorizationProfile?: CryptoProfile,
): Promise<{ partialFeeRao: string; depositRao: string }> {
    trackCallStart();
    try {
        const chain = await getChainHandle(rpcEndpoint);
        const innerCallData = chain.buildCall(PALLETS.Proxy, CALLS.Proxy.add_proxy, {
            delegate: { Id: controllerAddress },
            proxy_type: newProxyType,
            delay,
        });
        const proxyCallData = chain.buildCall(PALLETS.Proxy, CALLS.Proxy.proxy, {
            real: { Id: pureProxyAddress },
            force_proxy_type: controllerProxyType,
            call: innerCallData,
        });
        const fee = await estimateFeeForCallData(
            chain,
            proxyCallData,
            controllerAddress,
            'Add Pure Proxy type fee estimation',
            authorizationProfile,
        );
        let depositRao = '0';
        try {
            const factor = chain.getConstant(PALLETS.Proxy, CONSTANTS.Proxy.ProxyDepositFactor) as bigint;
            depositRao = factor.toString();
        } catch (err) {
            debug('[proxy-chain]', 'add Pure Proxy type deposit consts lookup failed', errDetail(err));
        }
        return { partialFeeRao: fee.toString(), depositRao };
    } finally {
        trackCallEnd();
    }
}

/**
 * ChainHandle-based version of buildProxyCallOrAnnounce.
 * Works with raw callData (Uint8Array) instead of PJS SubmittableExtrinsic.
 */
export function buildProxyCallDataOrAnnounce(
    chain: ChainHandleLike,
    innerCallData: Uint8Array,
    realAddress: string,
    proxyType: string,
    delay: number,
): { tx: Uint8Array; isAnnounce: boolean; callHash?: string } {
    if (delay > 0) {
        const hash = blake2b(innerCallData, { dkLen: 32 });
        const callHash = '0x' + Buffer.from(hash).toString('hex');
        const announceCallData = chain.buildCall(PALLETS.Proxy, CALLS.Proxy.announce, {
            real: { Id: realAddress },
            call_hash: callHash,
        });
        return { tx: announceCallData, isAnnounce: true, callHash };
    }
    const proxyCallData = chain.buildCall(PALLETS.Proxy, CALLS.Proxy.proxy, {
        real: { Id: realAddress },
        force_proxy_type: proxyType,
        call: innerCallData,
    });
    return { tx: proxyCallData, isAnnounce: false };
}

/** Wrap call hex in `proxy.proxy` or `proxy.announce` depending on delay.
 *  Proxy-pallet calls are wrapped like any other call: skipping the wrap would
 *  dispatch them from the delegate instead of the real account. */
export async function wrapCallForProxyOrAnnounce(
    rpcEndpoint: string,
    methodHex: string,
    realAddress: string,
    proxyType: string,
    delay: number,
): Promise<{ wrappedHex: string; isAnnounce: boolean; callHash?: string; callDataHex?: string }> {
    const chain = await getChainHandle(rpcEndpoint);
    const innerCallData = fromHex(methodHex);
    const { tx, isAnnounce, callHash } = buildProxyCallDataOrAnnounce(
        chain,
        innerCallData,
        realAddress,
        proxyType,
        delay,
    );
    return {
        wrappedHex: toHex(tx),
        isAnnounce,
        callHash,
        callDataHex: isAnnounce ? methodHex : undefined,
    };
}

export interface AnnounceMetadata {
    callHash: string;
    callDataHex: string;
    delay: number;
    realAddress: string;
    delegateAddress: string;
    proxyType: string;
    multisigAddress?: string;
    postExecuteAction?: PendingAnnouncement['postExecuteAction'];
    mevShield?: boolean;
}

export interface WrapResult {
    request: SignPayloadRequest;
    announceMetadata?: AnnounceMetadata;
}

export async function maybeWrapForProxy(
    request: SignPayloadRequest,
    proxyFor: import('../domain/proxy-signing-plan').ProxyForPayload | undefined,
    rpcEndpoint: string,
    signerAddress: string,
    multisigAddress?: string,
): Promise<WrapResult> {
    if (!proxyFor) return { request };
    trackCallStart();
    try {
        const { wrappedHex, isAnnounce, callHash, callDataHex } = await wrapCallForProxyOrAnnounce(
            rpcEndpoint,
            request.method,
            proxyFor.realAddress,
            proxyFor.proxyType,
            proxyFor.delay,
        );

        let nonce = request.nonce;
        if (signerAddress !== request.address) {
            const chain = await getChainHandle(rpcEndpoint);
            nonce = await withTimeout(chain.getNonce(signerAddress), PROXY_QUERY_TIMEOUT_MS, 'Nonce fetch');
        }

        const wrappedRequest: SignPayloadRequest = {
            ...request,
            address: signerAddress,
            method: wrappedHex,
            nonce,
            withSignedTransaction: true,
            payloadToSignHex: undefined,
        };
        if (isAnnounce && callHash && callDataHex) {
            return {
                request: wrappedRequest,
                announceMetadata: {
                    callHash,
                    callDataHex,
                    delay: proxyFor.delay,
                    realAddress: proxyFor.realAddress,
                    delegateAddress: signerAddress,
                    proxyType: proxyFor.proxyType,
                    multisigAddress,
                },
            };
        }
        return { request: wrappedRequest };
    } finally {
        trackCallEnd();
    }
}

export async function estimateCreatePureProxyFee(
    rpcEndpoint: string,
    controllerAddress: string,
    proxyType: string,
    delay: number,
    withRealPaysFee?: boolean,
    authorizationProfile?: CryptoProfile,
    setupTarget?: string,
): Promise<{
    partialFeeRao: string;
    depositRao: string;
    realPaysFeeEstimateRao?: string;
    pureCreationQuote: PureProxyCreationQuote;
}> {
    trackCallStart();
    try {
        const chain = await getChainHandle(rpcEndpoint);
        const blockHash = (await chain.request(RPC_METHODS.chain_getFinalizedHead, [])) as string;
        const protectedPure = await requiresProtectedPure(chain, controllerAddress, blockHash);
        if (setupTarget) await assertPureProxySetupCompatible(chain, controllerAddress, setupTarget, blockHash);
        const callData = chain.buildCall(
            PALLETS.Proxy,
            protectedPure ? CALLS.Proxy.create_protected_pure : CALLS.Proxy.create_pure,
            { proxy_type: proxyType, delay, index: 0 },
        );
        const permanentDepositRao = protectedPure
            ? String(chain.getConstant(PALLETS.HashedAccounts, CONSTANTS.HashedAccounts.DerivedRegistrationDeposit))
            : '0';
        const fee = await estimateFeeForCallData(
            chain,
            callData,
            controllerAddress,
            'Create Pure Proxy fee estimation',
            authorizationProfile,
        );

        let depositRao = '0';
        try {
            const base = chain.getConstant(PALLETS.Proxy, CONSTANTS.Proxy.ProxyDepositBase) as bigint;
            const factor = chain.getConstant(PALLETS.Proxy, CONSTANTS.Proxy.ProxyDepositFactor) as bigint;
            depositRao = (base + factor).toString();
        } catch (err) {
            debug('[proxy-chain]', 'create Pure Proxy deposit consts lookup failed', errDetail(err));
            if (protectedPure) throw err;
        }

        const pureCreationQuote: PureProxyCreationQuote = {
            protected: protectedPure,
            genesisHash: chain.genesisHash,
            controllerAddress,
            callDataHex: toHex(callData),
            feeRao: fee.toString(),
            depositRao,
            permanentDepositRao,
        };
        if (protectedPure) {
            const balance = (await chain.getStorage(
                PALLETS.System,
                STORAGE.System.Account,
                [controllerAddress],
                blockHash,
            )) as Parameters<typeof canAffordFeeAndReserve>[0];
            const ed = BigInt(String(chain.getConstant(PALLETS.Balances, CONSTANTS.Balances.ExistentialDeposit)));
            if (!canAffordFeeAndReserve(balance, fee, BigInt(depositRao) + BigInt(permanentDepositRao), ed))
                throw new Error('send:insufficientFee');
        }
        const out: {
            partialFeeRao: string;
            depositRao: string;
            realPaysFeeEstimateRao?: string;
            pureCreationQuote: PureProxyCreationQuote;
        } = {
            partialFeeRao: fee.toString(),
            depositRao,
            pureCreationQuote,
        };

        if (withRealPaysFee) {
            const setFeeCallData = buildRealPaysFeeOptInCallData(chain, controllerAddress);
            const dummyPureAddr = encodeAddress(new Uint8Array(32), BITTENSOR_SS58_PREFIX);
            const proxyWrapCallData = chain.buildCall(PALLETS.Proxy, CALLS.Proxy.proxy, {
                real: { Id: dummyPureAddr },
                force_proxy_type: proxyType,
                call: setFeeCallData,
            });
            const realPaysFee = await estimateFeeForCallData(
                chain,
                proxyWrapCallData,
                controllerAddress,
                'Set real pays fee (Pure Proxy) fee estimation',
                authorizationProfile,
            );
            out.realPaysFeeEstimateRao = realPaysFee.toString();
        }

        return out;
    } finally {
        trackCallEnd();
    }
}

/**
 * Calls a pure proxy makes on itself, in one `proxy`. Its `batch` stops at the first one the chain refuses, so a controller listed
 * after the one that replaces it leaves only once that one is in. A `batch_all` would be refused inside another.
 */
export function buildPureProxyCalls(
    chain: ChainHandle,
    pureAddress: string,
    proxyType: string,
    calls: Uint8Array[],
): Uint8Array {
    return chain.buildCall(PALLETS.Proxy, CALLS.Proxy.proxy, {
        real: { Id: pureAddress },
        force_proxy_type: proxyType,
        call: chain.buildBatch(calls),
    });
}

export async function estimateControlTransferFee(
    rpcEndpoint: string,
    controllerAddress: string,
    pureAddress: string,
    proxyType: string,
    delay: number,
    multisigAddress: string,
    authorizationProfile?: CryptoProfile,
): Promise<{ partialFeeRao: string; transferDepositRao: string }> {
    trackCallStart();
    try {
        const chain = await getChainHandle(rpcEndpoint);
        const ed = chain.getConstant(PALLETS.Balances, CONSTANTS.Balances.ExistentialDeposit) as bigint;
        const factor = chain.getConstant(PALLETS.Proxy, CONSTANTS.Proxy.ProxyDepositFactor) as bigint;
        const transferAmount = factor * 2n > ed ? factor * 2n : ed;

        const transferCallData = chain.buildCall(PALLETS.Balances, CALLS.Balances.transfer_keep_alive, {
            dest: { Id: pureAddress },
            value: transferAmount,
        });
        const handover = buildPureProxyCalls(chain, pureAddress, proxyType, [
            chain.buildCall(PALLETS.Proxy, CALLS.Proxy.add_proxy, {
                delegate: { Id: multisigAddress },
                proxy_type: proxyType,
                delay,
            }),
            chain.buildCall(PALLETS.Proxy, CALLS.Proxy.remove_proxy, {
                delegate: { Id: controllerAddress },
                proxy_type: proxyType,
                delay,
            }),
        ]);

        const batchCallData = chain.buildBatchAll([transferCallData, handover]);
        const fee = await estimateFeeForCallData(
            chain,
            batchCallData,
            controllerAddress,
            'Control transfer fee estimation',
            authorizationProfile,
        );

        return {
            partialFeeRao: fee.toString(),
            transferDepositRao: transferAmount.toString(),
        };
    } finally {
        trackCallEnd();
    }
}

/** `proxy.PureCreated` event data field names (Substrate metadata, snake_case). */
const PURE_CREATED_FIELDS = {
    pure: 'pure',
    who: 'who',
    proxyType: 'proxy_type',
    disambiguationIndex: 'disambiguation_index',
} as const;

export interface PureCreatedEventInfo {
    pure: string;
    who: string;
    proxyType: string;
    disambiguationIndex: number;
    extrinsicIndex?: number;
}

type EventRecords = TxSubmitResult['events'] | InclusionEvent[] | undefined;

/**
 * Parse one PureCreated event record decoded by ChainHandle.getBlockEvents.
 * PAPI exposes named snake_case fields; `proxy_type` is an enum variant
 * decoded as `{ type: "Any" }`. Returns null (with a verbose log) when the
 * shape is unexpected, so corrupted values are never persisted.
 */
function parsePureCreatedRecord(record: {
    phase?: { isApplyExtrinsic?: boolean; asApplyExtrinsic?: number };
    event: { data: Record<string, unknown> };
}): PureCreatedEventInfo | null {
    const data = record.event.data;
    const pure = data[PURE_CREATED_FIELDS.pure];
    const who = data[PURE_CREATED_FIELDS.who];
    const proxyTypeRaw = data[PURE_CREATED_FIELDS.proxyType];
    const disambiguationIndex = Number(data[PURE_CREATED_FIELDS.disambiguationIndex]);

    let proxyType: string | undefined;
    if (typeof proxyTypeRaw === 'string') {
        proxyType = proxyTypeRaw;
    } else if (
        proxyTypeRaw !== null &&
        typeof proxyTypeRaw === 'object' &&
        'type' in proxyTypeRaw &&
        typeof (proxyTypeRaw as { type: unknown }).type === 'string'
    ) {
        proxyType = (proxyTypeRaw as { type: string }).type;
    }

    if (typeof pure !== 'string' || typeof who !== 'string' || !proxyType || !Number.isFinite(disambiguationIndex)) {
        debug('[proxy-chain]', 'PureCreated event has unexpected shape', {
            hasPure: typeof pure === 'string',
            hasWho: typeof who === 'string',
            proxyType,
            disambiguationIndex,
        });
        return null;
    }

    return {
        pure,
        who,
        proxyType,
        disambiguationIndex,
        extrinsicIndex: record.phase?.isApplyExtrinsic
            ? parseExtrinsicIndexFromEventValue(record.phase.asApplyExtrinsic)
            : undefined,
    };
}

/** First valid PureCreated event, optionally filtered by the spawner (`who`). */
export function parsePureCreatedEvent(events: EventRecords, expectedSpawner?: string): PureCreatedEventInfo | null {
    if (!events) return null;
    for (const record of events) {
        if (record.event.section !== PURE_CREATED_EVENT.section || record.event.method !== PURE_CREATED_EVENT.method) {
            continue;
        }
        const parsed = parsePureCreatedRecord(record);
        if (!parsed) continue;
        if (expectedSpawner && parsed.who !== expectedSpawner) continue;
        return parsed;
    }
    return null;
}

/** First valid PureCreated event whose `pure` matches the given address. */
export function findPureCreatedEventByPure(events: EventRecords, pureAddress: string): PureCreatedEventInfo | null {
    if (!events) return null;
    for (const record of events) {
        if (record.event.section !== PURE_CREATED_EVENT.section || record.event.method !== PURE_CREATED_EVENT.method) {
            continue;
        }
        const parsed = parsePureCreatedRecord(record);
        if (parsed?.pure === pureAddress) return parsed;
    }
    return null;
}

/**
 * Re-read the PureCreated event for a pure proxy from its creation block.
 * Used to heal vault metadata that was corrupted by the pre-PAPI event parser.
 */
export async function fetchPureCreatedEventAtBlock(
    rpcEndpoint: string,
    creationHeight: number,
    pureAddress: string,
): Promise<PureCreatedEventInfo | null> {
    trackCallStart();
    try {
        const chain = await getChainHandle(rpcEndpoint);
        const blockHash = (await chain.request(RPC_METHODS.chain_getBlockHash, [creationHeight])) as string | null;
        if (!blockHash) return null;
        const events = await chain.getBlockEvents(blockHash);
        return findPureCreatedEventByPure(events, pureAddress);
    } finally {
        trackCallEnd();
    }
}

/**
 * Wrap a sign payload request in asMulti if multisigFor is present.
 * Returns the modified request (address swapped to signatory) and the original call data hex for caching.
 */
export async function maybeWrapForMultisig(
    request: SignPayloadRequest,
    multisigFor: import('../domain/proxy-signing-plan').MultisigForPayload | undefined,
    rpcEndpoint: string,
): Promise<{ request: SignPayloadRequest; callDataHex?: string }> {
    if (!multisigFor) return { request };
    trackCallStart();
    try {
        const chain = await getChainHandle(rpcEndpoint);
        const innerCallData = fromHex(request.method);
        const wrappedCallData = buildAsMultiExtrinsic(
            chain,
            multisigFor.threshold,
            multisigFor.allSignatories,
            multisigFor.signatoryAddress,
            innerCallData,
        );

        const nonce = await withTimeout(
            chain.getNonce(multisigFor.signatoryAddress),
            PROXY_QUERY_TIMEOUT_MS,
            'Nonce fetch',
        );

        return {
            request: {
                ...request,
                address: multisigFor.signatoryAddress,
                method: toHex(wrappedCallData),
                nonce,
                withSignedTransaction: true,
                payloadToSignHex: undefined,
            },
            callDataHex: request.method,
        };
    } finally {
        trackCallEnd();
    }
}

export async function estimateRevokePureProxyTypesFee(
    rpcEndpoint: string,
    pureAddress: string,
    controllerAddress: string,
    controllerProxyType: string,
    definitions: Array<{ delegate: string; proxyType: string; delay: number }>,
    authorizationProfile?: CryptoProfile,
): Promise<{ partialFeeRao: string; depositRefundRao: string }> {
    if (definitions.length === 0) {
        return { partialFeeRao: '0', depositRefundRao: '0' };
    }
    trackCallStart();
    try {
        const chain = await getChainHandle(rpcEndpoint);
        const wrapped = definitions.map((def) => {
            const removeCallData = chain.buildCall(PALLETS.Proxy, CALLS.Proxy.remove_proxy, {
                delegate: { Id: def.delegate },
                proxy_type: def.proxyType,
                delay: def.delay,
            });
            return chain.buildCall(PALLETS.Proxy, CALLS.Proxy.proxy, {
                real: { Id: pureAddress },
                force_proxy_type: controllerProxyType,
                call: removeCallData,
            });
        });
        const callData = wrapped.length === 1 ? wrapped[0]! : chain.buildBatchAll(wrapped);
        const fee = await estimateFeeForCallData(
            chain,
            callData,
            controllerAddress,
            'Revoke Pure Proxy types fee estimation',
            authorizationProfile,
        );
        let depositRefundRao = '0';
        try {
            const factor = chain.getConstant(PALLETS.Proxy, CONSTANTS.Proxy.ProxyDepositFactor) as bigint;
            depositRefundRao = (factor * BigInt(definitions.length)).toString();
        } catch (err) {
            debug('[proxy-chain]', 'revoke Pure Proxy types deposit consts lookup failed', errDetail(err));
        }
        return { partialFeeRao: fee.toString(), depositRefundRao };
    } finally {
        trackCallEnd();
    }
}

export async function estimateKillPureProxyFee(
    rpcEndpoint: string,
    pureAddress: string,
    controllerAddress: string,
    controllerProxyType: string,
    spawner: string,
    proxyType: string,
    spawnerIndex: number,
    creationHeight: number,
    creationExtrinsicIndex: number,
    authorizationProfile?: CryptoProfile,
): Promise<{ partialFeeRao: string }> {
    trackCallStart();
    try {
        const chain = await getChainHandle(rpcEndpoint);
        const innerCallData = killPureCallData(
            chain,
            spawner,
            proxyType,
            spawnerIndex,
            creationHeight,
            creationExtrinsicIndex,
        );
        const proxyCallData = chain.buildCall(PALLETS.Proxy, CALLS.Proxy.proxy, {
            real: { Id: pureAddress },
            force_proxy_type: controllerProxyType,
            call: innerCallData,
        });
        const fee = await estimateFeeForCallData(
            chain,
            proxyCallData,
            controllerAddress,
            'Kill Pure Proxy fee estimation',
            authorizationProfile,
        );
        return { partialFeeRao: fee.toString() };
    } finally {
        trackCallEnd();
    }
}
