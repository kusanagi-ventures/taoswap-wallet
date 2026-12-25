/**
 * Background controller: read-only block/extrinsic inspection for the
 * "Inspect on chain" tab. Uses ChainHandle for all chain interactions.
 */
import type { ControllerContext } from './context';
import { getChainHandle, type ChainHandle, type InclusionEvent, type RawDecodedCall } from '../chain';
import { assertString } from '../../shared/guards';
import { blake2AsHex } from '@polkadot/util-crypto';
import { getExtrinsicDecoder, type DecodedExtrinsic } from '@polkadot-api/tx-utils';
import { fromHex, toHex } from '@polkadot-api/utils';
import { stringCamelCase } from '@polkadot/util';
import {
    EXTRINSIC_FAILED_EVENT,
    FEE_PAID_ACTUAL_FEE_FIELD,
    FEE_PAID_EVENT,
    SYSTEM_EVENT_SECTION,
} from '../../shared/constants';
import { serializeArgValue } from './extrinsic';
import { toBytes, toBigIntSafeObject } from '../../shared/codec';
import { resolvePapiModuleError } from '../chain/errors';
import type {
    BlockDetailsResult,
    DecodedCallInfo,
    GetBlockByNumberPayload,
    GetBlockDetailsPayload,
    OnChainEvent,
    OnChainExtrinsic,
} from '../../shared/messages';
import { debug, errDetail } from '../../shared/logger';
import { decodeExtrinsicSigner } from '../chain/authorization';
import { papiEnumToRawDecodedCall } from '../chain/call-decoder';
import { parseMetadataHex } from '../chain/metadata';
import { verifyDispatchOutcome } from '../signing/dispatch';
import type { CryptoProfile } from '../../domain/subtensor-crypto/types';

/** True for frame_system per-extrinsic bookkeeping events (collapsed by default in the UI). */
export function isSystemEvent(section: string): boolean {
    return section === SYSTEM_EVENT_SECTION;
}

/** Canonical `${blockNumber}-${index}` extrinsic identifier (explorer convention). */
export function formatExtrinsicId(blockNumber: number, index: number): string {
    return `${blockNumber}-${index}`;
}

/** Actual fee paid (rao) from `transactionPayment.TransactionFeePaid`, or undefined when absent. */
export function extractFeeRao(events: InclusionEvent[]): string | undefined {
    const fee = events.find(
        (e) => e.event.section === FEE_PAID_EVENT.section && e.event.method === FEE_PAID_EVENT.method,
    );
    if (!fee) return undefined;
    const value = fee.event.data?.[FEE_PAID_ACTUAL_FEE_FIELD];
    return value != null ? String(value) : undefined;
}

function stringifyValue(v: unknown): string {
    return serializeArgValue(v);
}

/** Compact comma-joined summary of event data for display. */
export function summarizeEventData(data: unknown): string {
    try {
        if (data && typeof data === 'object' && 'length' in data) {
            const obj = data as Record<string, unknown>;
            const keys = Object.keys(obj).filter((k) => k !== 'length');
            return keys.map((k) => stringifyValue(obj[k])).join(', ');
        }
        const items = Array.from(data as Iterable<unknown>);
        return items.map((d) => stringifyValue(d)).join(', ');
    } catch (err) {
        debug('[block-details]', 'summarize event data failed', errDetail(err));
        return '';
    }
}

/** Scoped execution evidence; an approval does not execute the proposed call. */
export function resolveOutcome(
    chain: ChainHandle,
    events: InclusionEvent[],
    call?: RawDecodedCall,
    index: number = 0,
): { success: boolean | undefined; errorText?: string; execution?: 'executed' | 'approval' } {
    const outcome = verifyDispatchOutcome(events, index, call, chain);
    if (outcome.outcome === 'failure') {
        const failed = events.find(
            (e) =>
                e.phase?.isApplyExtrinsic &&
                e.phase.asApplyExtrinsic === index &&
                e.event.section === SYSTEM_EVENT_SECTION &&
                e.event.method === EXTRINSIC_FAILED_EVENT,
        );
        return {
            success: false,
            errorText: (failed && decodeDispatchError(chain, failed.event.data)) || outcome.error,
        };
    }
    return {
        success: outcome.outcome === 'success' ? true : undefined,
        ...(outcome.execution ? { execution: outcome.execution } : {}),
    };
}

function decodeDispatchError(chain: ChainHandle, dispatchData: Record<string, unknown>): string | undefined {
    try {
        const error = dispatchData?.['0'] ?? dispatchData?.['dispatch_error'] ?? dispatchData?.['dispatchError'];
        if (error && typeof error === 'object') {
            const pjsMod = error as { Module?: { index?: number; error?: number } };
            if (pjsMod.Module) {
                return chain.decodeModuleError(pjsMod.Module.error ?? 0, pjsMod.Module.index ?? 0);
            }
            const papiMod = error as { type?: string; value?: unknown };
            if (papiMod.type === 'Module' && papiMod.value) {
                const resolved = resolvePapiModuleError(papiMod.value);
                if (resolved) return resolved;

                const raw = papiMod.value as { index?: number; error?: unknown };
                const moduleIndex = raw.index ?? 0;
                const errorRaw = raw.error;
                let errorIndex = 0;
                if (typeof errorRaw === 'number') {
                    errorIndex = errorRaw;
                } else {
                    const bytes = toBytes(errorRaw);
                    if (bytes && bytes.length > 0) errorIndex = bytes[0];
                }
                return chain.decodeModuleError(errorIndex, moduleIndex);
            }
        }
    } catch (err) {
        debug('[block-details]', 'decode dispatch error failed', errDetail(err));
    }
    return undefined;
}

function filterPhaseEvents(allEvents: InclusionEvent[], index: number): InclusionEvent[] {
    return allEvents.filter((e) => e.phase?.isApplyExtrinsic && e.phase.asApplyExtrinsic === index);
}

function toOnChainEvent(record: InclusionEvent): OnChainEvent {
    const { section, method, data } = record.event;
    let dataJson: unknown;
    try {
        dataJson = toBigIntSafeObject(data);
    } catch (err) {
        debug('[block-details]', `failed to serialize event data for ${section}.${method}`, errDetail(err));
        dataJson = undefined;
    }
    const phase = record.phase?.isApplyExtrinsic
        ? 'applyExtrinsic'
        : ('initialization' as 'initialization' | 'finalization');
    const phaseIndex = record.phase?.isApplyExtrinsic ? record.phase.asApplyExtrinsic : undefined;
    return {
        section,
        method,
        dataSummary: summarizeEventData(data),
        dataJson,
        phase,
        phaseIndex,
        isSystem: isSystemEvent(section),
    };
}

interface ParsedExtrinsic {
    hash: string;
    isSigned: boolean;
    signer?: string;
    authorizationProfile?: CryptoProfile;
    authorizationGeneration?: string;
    rawCall?: RawDecodedCall;
    nonce?: number;
    tip?: string;
    era?: string;
    section: string;
    method: string;
    callHex: string;
    decodedCall?: DecodedCallInfo;
}

interface ParsedBlockData {
    blockNumber: number;
    parentHash: string;
    extrinsicsRoot: string;
    stateRoot: string;
    extrinsics: ParsedExtrinsic[];
}

function papiCallToDecodedInfo(call: { type: string; value: { type: string; value: unknown } }): DecodedCallInfo {
    const section = stringCamelCase(call.type);
    const method = stringCamelCase(call.value.type);
    const rawArgs = (call.value.value ?? {}) as Record<string, unknown>;

    const args = Object.entries(rawArgs).map(([name, value]) => ({
        name: stringCamelCase(name),
        value: serializeArgValue(value),
    }));
    return { section, method, args };
}

/** Immortal era SCALE encoding (single zero byte). */
const IMMORTAL_ERA_HEX = '0x00';

/**
 * Era metadata variant name prefix. sp_runtime's Era TypeInfo generates
 * variants "Mortal1".."Mortal255" where the number IS the first SCALE byte
 * (the enum describes the custom u16 encoding), and the single u8 field
 * is the second byte.
 */
const MORTAL_ERA_VARIANT_PREFIX = 'Mortal';

const MORTAL_ERA_FIRST_BYTE_MIN = 1;
const MORTAL_ERA_FIRST_BYTE_MAX = 255;

/** Reconstruct the era SCALE hex from a PAPI-decoded CheckMortality value. */
function eraEnumToHex(eraEnum: { type: string; value?: unknown }): string | undefined {
    if (eraEnum.type === 'Immortal') return IMMORTAL_ERA_HEX;
    if (eraEnum.type.startsWith(MORTAL_ERA_VARIANT_PREFIX) && typeof eraEnum.value === 'number') {
        const firstByte = Number(eraEnum.type.slice(MORTAL_ERA_VARIANT_PREFIX.length));
        if (
            Number.isInteger(firstByte) &&
            firstByte >= MORTAL_ERA_FIRST_BYTE_MIN &&
            firstByte <= MORTAL_ERA_FIRST_BYTE_MAX
        ) {
            return toHex(new Uint8Array([firstByte, eraEnum.value]));
        }
    }
    return undefined;
}

function extractSignedExtras(decoded: DecodedExtrinsic): { nonce?: number; tip?: string; era?: string } {
    if (decoded.type === 'bare') return {};
    const extra = (decoded as { extra?: Record<string, unknown> }).extra;
    if (!extra) return {};

    let nonce: number | undefined;
    const nonceVal = extra['CheckNonce'];
    if (typeof nonceVal === 'number') nonce = nonceVal;
    else if (typeof nonceVal === 'bigint') nonce = Number(nonceVal);

    let tip: string | undefined;
    const tipVal = extra['ChargeTransactionPayment'];
    if (typeof tipVal === 'bigint') tip = tipVal.toString();
    else if (typeof tipVal === 'number') tip = String(tipVal);

    let era: string | undefined;
    const mortalityVal = extra['CheckMortality'];
    if (mortalityVal && typeof mortalityVal === 'object' && 'type' in mortalityVal) {
        era = eraEnumToHex(mortalityVal as { type: string; value?: unknown });
    }

    return { nonce, tip, era };
}

async function parseBlockWithDecoder(raw: unknown, metadataHex: string): Promise<ParsedBlockData> {
    const block = (raw as { block: { header: Record<string, unknown>; extrinsics: string[] } }).block;
    const header = block.header as {
        number: string;
        parentHash: string;
        extrinsicsRoot: string;
        stateRoot: string;
    };
    const blockNumber = typeof header.number === 'string' ? parseInt(header.number, 16) : Number(header.number);

    let decode: ((bytes: Uint8Array) => DecodedExtrinsic) | null = null;
    try {
        decode = getExtrinsicDecoder(parseMetadataHex(metadataHex).raw);
    } catch (err) {
        debug('[block-details]', 'failed to create extrinsic decoder', errDetail(err));
    }

    const extrinsics: ParsedExtrinsic[] = await Promise.all(
        block.extrinsics.map(async (hexExt): Promise<ParsedExtrinsic> => {
            const txHash = blake2AsHex(hexExt);
            const bytes = fromHex(hexExt as `0x${string}`);

            if (!decode) {
                return { hash: txHash, isSigned: false, section: 'unknown', method: 'unknown', callHex: hexExt };
            }

            try {
                const decoded = decode(bytes);
                const callHex = toHex(decoded.callData);
                const decodedCall = papiCallToDecodedInfo(decoded.call);
                const isSigned = decoded.type === 'signed';
                const signer = await decodeExtrinsicSigner(decoded);
                const extras = extractSignedExtras(decoded);

                return {
                    hash: txHash,
                    isSigned,
                    signer: signer?.address,
                    authorizationProfile: signer?.profile,
                    authorizationGeneration: signer?.generation?.toString(),
                    rawCall: papiEnumToRawDecodedCall(decoded.call) ?? undefined,
                    nonce: extras.nonce,
                    tip: extras.tip,
                    era: extras.era,
                    section: decodedCall.section,
                    method: decodedCall.method,
                    callHex,
                    decodedCall,
                };
            } catch (err) {
                debug('[block-details]', 'decode extrinsic failed, using raw fallback', errDetail(err));
                return { hash: txHash, isSigned: false, section: 'unknown', method: 'unknown', callHex: hexExt };
            }
        }),
    );

    return {
        blockNumber,
        parentHash: header.parentHash,
        extrinsicsRoot: header.extrinsicsRoot,
        stateRoot: header.stateRoot,
        extrinsics,
    };
}

function buildOnChainExtrinsic(
    chain: ChainHandle,
    ext: ParsedExtrinsic,
    allEvents: InclusionEvent[],
    blockNumber: number,
    index: number,
): OnChainExtrinsic {
    const phaseEvents = filterPhaseEvents(allEvents, index);
    const outcome = resolveOutcome(chain, allEvents, ext.rawCall, index);
    const feeRao = extractFeeRao(phaseEvents);

    const resolved: OnChainExtrinsic = {
        found: true,
        hash: ext.hash,
        index,
        extrinsicId: formatExtrinsicId(blockNumber, index),
        section: ext.section,
        method: ext.method,
        success: outcome.success,
        execution: outcome.execution,
        events: phaseEvents.map(toOnChainEvent),
    };
    if (outcome.errorText) resolved.errorText = outcome.errorText;
    if (feeRao !== undefined) resolved.feeRao = feeRao;
    if (ext.decodedCall) resolved.decodedCall = ext.decodedCall;
    if (ext.isSigned) {
        resolved.signer = ext.signer;
        resolved.authorizationProfile = ext.authorizationProfile;
        resolved.authorizationGeneration = ext.authorizationGeneration;
        resolved.nonce = ext.nonce;
        resolved.tip = ext.tip;
        resolved.eraHex = ext.era;
    }
    return resolved;
}

function resolveExtrinsic(
    chain: ChainHandle,
    extrinsics: ParsedExtrinsic[],
    allEvents: InclusionEvent[],
    blockNumber: number,
    hash: string,
): OnChainExtrinsic {
    for (let index = 0; index < extrinsics.length; index++) {
        if (extrinsics[index].hash !== hash) continue;
        return buildOnChainExtrinsic(chain, extrinsics[index], allEvents, blockNumber, index);
    }
    return { found: false, hash };
}

/** Resolve every extrinsic in a block (explorer mode -- no txHash filter). */
function resolveAllExtrinsics(
    chain: ChainHandle,
    extrinsics: ParsedExtrinsic[],
    allEvents: InclusionEvent[],
    blockNumber: number,
): OnChainExtrinsic[] {
    return extrinsics.map((ext, index) => buildOnChainExtrinsic(chain, ext, allEvents, blockNumber, index));
}

async function readTimestampMs(chain: ChainHandle, blockHash: string): Promise<number | undefined> {
    try {
        const now = (await chain.getStorage('Timestamp', 'Now', [], blockHash)) as number | bigint;
        const ms = typeof now === 'bigint' ? Number(now) : Number(now);
        return Number.isFinite(ms) ? ms : undefined;
    } catch (err) {
        debug('[block-details]', 'read block timestamp failed', errDetail(err));
        return undefined;
    }
}

async function resolveFinalized(chain: ChainHandle, blockNumber: number, blockHash: string): Promise<boolean> {
    try {
        const finalizedHash = (await chain.request('chain_getFinalizedHead', [])) as string;
        const finalizedHeader = (await chain.request('chain_getHeader', [finalizedHash])) as {
            number: string;
        };
        const finalizedNumber = parseInt(finalizedHeader.number, 16);
        if (
            !Number.isSafeInteger(blockNumber) ||
            !Number.isSafeInteger(finalizedNumber) ||
            blockNumber < 0 ||
            finalizedNumber < blockNumber
        )
            return false;
        const canonicalHash = await chain.request('chain_getBlockHash', [blockNumber]);
        return typeof canonicalHash === 'string' && canonicalHash.toLowerCase() === blockHash.toLowerCase();
    } catch (err) {
        debug('[block-details]', 'resolve finalized head failed', errDetail(err));
        return false;
    }
}

async function resolveSpecVersion(chain: ChainHandle, blockHash: string): Promise<number> {
    try {
        const rv = (await chain.request('state_getRuntimeVersion', [blockHash])) as {
            specVersion: number;
        };
        return rv.specVersion;
    } catch (err) {
        debug('[block-details]', 'resolve spec version failed', errDetail(err));
        return chain.specVersion;
    }
}

/**
 * Read a single block and resolve the requested extrinsics within it.
 * One `chain_getBlock` + one `getBlockEvents()` query serves all requested hashes.
 */
export async function readBlockDetails(
    chain: ChainHandle,
    blockHash: string,
    txHashes: string[],
): Promise<BlockDetailsResult> {
    const rawBlock = await chain.request('chain_getBlock', [blockHash]);
    const allEvents = await chain.getBlockEvents(blockHash);

    const specVersion = await resolveSpecVersion(chain, blockHash);

    let metadataHex: string;
    if (specVersion !== chain.specVersion) {
        try {
            metadataHex = (await chain.request('state_getMetadata', [blockHash])) as string;
        } catch (err) {
            debug('[block-details]', 'historical metadata fetch failed, using current', errDetail(err));
            metadataHex = chain.getMetadataHex();
        }
    } else {
        metadataHex = chain.getMetadataHex();
    }

    const blockData = await parseBlockWithDecoder(rawBlock, metadataHex);
    const blockNumber = blockData.blockNumber;
    const extrinsics = blockData.extrinsics;

    const [timestampMs, finalized] = await Promise.all([
        readTimestampMs(chain, blockHash),
        resolveFinalized(chain, blockNumber, blockHash),
    ]);

    return {
        blockNumber,
        blockHash,
        parentHash: blockData.parentHash,
        extrinsicsRoot: blockData.extrinsicsRoot,
        stateRoot: blockData.stateRoot,
        specVersion,
        timestampMs,
        extrinsicsCount: extrinsics.length,
        eventsCount: allEvents.length,
        finalized,
        extrinsics:
            txHashes.length > 0
                ? txHashes.map((hash) => resolveExtrinsic(chain, extrinsics, allEvents, blockNumber, hash))
                : resolveAllExtrinsics(chain, extrinsics, allEvents, blockNumber),
    };
}

/** Controller entry point for `get_block_details` (read-only; allowed while locked). */
export async function getBlockDetails(
    ctx: ControllerContext,
    payload: GetBlockDetailsPayload,
): Promise<BlockDetailsResult> {
    ctx.requireInitialized();
    const rpcEndpoint =
        payload.rpcEndpoint ?? ctx.vault.unlockedState?.settings.network.rpcEndpoint ?? ctx.lastNetwork.rpcEndpoint;
    const blockHash = assertString(payload.blockHash, 'Block hash');
    const txHashes = Array.isArray(payload.txHashes)
        ? payload.txHashes.filter((h): h is string => typeof h === 'string' && h.length > 0)
        : [];

    const chain = await getChainHandle(rpcEndpoint);
    return readBlockDetails(chain, blockHash, txHashes);
}

/** Controller entry point for `get_block_by_number` (Developer Block Explorer; read-only). */
export async function getBlockByNumber(
    ctx: ControllerContext,
    payload: GetBlockByNumberPayload,
): Promise<BlockDetailsResult> {
    ctx.requireInitialized();
    const rpcEndpoint =
        payload.rpcEndpoint ?? ctx.vault.unlockedState?.settings.network.rpcEndpoint ?? ctx.lastNetwork.rpcEndpoint;

    const chain = await getChainHandle(rpcEndpoint);
    let blockHash: string;
    let cachedLatestNumber: number | undefined;
    if (payload.blockNumber != null) {
        const numHex = '0x' + payload.blockNumber.toString(16);
        blockHash = (await chain.request('chain_getBlockHash', [numHex])) as string;
    } else {
        const latestHeader = (await chain.request('chain_getHeader', [])) as {
            number: string;
            hash: string;
        };
        blockHash = latestHeader.hash ?? ((await chain.request('chain_getBlockHash', [latestHeader.number])) as string);
        cachedLatestNumber = parseInt(latestHeader.number, 16);
    }
    const result = await readBlockDetails(chain, blockHash, []);
    if (cachedLatestNumber != null) {
        result.latestBlockNumber = cachedLatestNumber;
    } else {
        const latestHeader = (await chain.request('chain_getHeader', [])) as { number: string };
        result.latestBlockNumber = parseInt(latestHeader.number, 16);
    }
    return result;
}
