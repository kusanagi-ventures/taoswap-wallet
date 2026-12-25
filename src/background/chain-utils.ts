/**
 * Service worker module: chain utils.
 */
import { stringCamelCase, u8aToHex } from '@polkadot/util';
import { encodeAddress, xxhashAsU8a } from '@polkadot/util-crypto';
import { deriveMultisigAddress, deriveSafeMultisigAddress } from '../domain/vault';
import { BITTENSOR_SS58_PREFIX } from '../shared/constants';
import { BATCH_METHOD_NAMES, humanizeCallDescription } from '../shared/call-labels';
import { LENDING_CALLS, isLendingCallName, type LendingCall } from '../shared/lending';
import type {
    TransactionDescription,
    DecodedTransferInfo,
    DecodedStakingInfo,
    DecodedLendingInfo,
} from '../shared/types';
import { debug, errDetail } from '../shared/logger';
import { raoToTaoString } from '../shared/utils';
import type { ChainHandle, RawDecodedCall } from './chain';
import { CALLS, MAX_DECODE_DEPTH, PALLETS } from './chain/pallets';
import { isProxyWrapperCall } from './chain/wrapper-calls';

/* ── Metadata-driven pallet indices ─────────────────────────────────
 *
 * Initialized to -1 (no valid byte matches -1) so that decoders
 * fail-safe before initChainUtilsFromMetadata() has been called.
 */
let utilityPalletIndex = -1;
let mevShieldPalletIndex = -1;
let subtensorPalletIndex = -1;
let balancesPalletIndex = -1;
let proxyPalletIndex = -1;

export function initChainUtilsFromMetadata(source: ChainHandle): void {
    utilityPalletIndex = source.getPalletIndex('Utility');
    mevShieldPalletIndex = source.getPalletIndex('MevShield');
    subtensorPalletIndex = source.getPalletIndex('SubtensorModule');
    balancesPalletIndex = source.getPalletIndex('Balances');
    proxyPalletIndex = source.getPalletIndex('Proxy');
}

export function getProxyPalletIndex(): number {
    return proxyPalletIndex;
}

/** Little-endian u64 from raw SCALE bytes (no compact encoding). */
export function readU64LE(bytes: Uint8Array, offset: number): bigint {
    if (offset + 8 > bytes.length)
        throw new RangeError(`readU64LE: need 8 bytes at offset ${offset}, but buffer is ${bytes.length} bytes`);
    let value = BigInt(0);
    for (let i = 0; i < 8; i++) {
        value += BigInt(bytes[offset + i]) << BigInt(8 * i);
    }
    return value;
}

/** Hex string (with or without `0x`) to bytes; validates length and digits. */
export function hexToBytes(hex: string): Uint8Array {
    const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
    if (clean.length === 0) return new Uint8Array(0);
    if (clean.length % 2 !== 0) throw new Error(`hexToBytes: odd-length hex string (${clean.length} chars)`);
    if (!/^[0-9a-fA-F]+$/.test(clean)) throw new Error('hexToBytes: invalid hex characters');
    const bytes = new Uint8Array(clean.length / 2);
    for (let i = 0; i < bytes.length; i++) {
        bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
    return bytes;
}

/** SCALE compact integer at `off`; returns value and bytes consumed. */
export function decodeScaleCompact(bytes: Uint8Array, off: number): [bigint, number] {
    if (off >= bytes.length)
        throw new RangeError(`decodeScaleCompact: offset ${off} out of bounds (length ${bytes.length})`);
    const b0 = bytes[off];
    const mode = b0 & 3;
    if (mode === 0) return [BigInt(b0 >> 2), 1];
    if (mode === 1) {
        if (off + 1 >= bytes.length) throw new RangeError('decodeScaleCompact: need 2 bytes for mode-1 compact');
        return [BigInt((b0 | (bytes[off + 1] << 8)) >>> 2), 2];
    }
    if (mode === 2) {
        if (off + 3 >= bytes.length) throw new RangeError('decodeScaleCompact: need 4 bytes for mode-2 compact');
        const v = (b0 | (bytes[off + 1] << 8) | (bytes[off + 2] << 16) | ((bytes[off + 3] << 24) >>> 0)) >>> 2;
        return [BigInt(v), 4];
    }
    const n = (b0 >> 2) + 4;
    if (off + n >= bytes.length)
        throw new RangeError(`decodeScaleCompact: need ${1 + n} bytes for big-integer compact`);
    let v = 0n;
    for (let i = 0; i < n; i++) v |= BigInt(bytes[off + 1 + i]) << BigInt(8 * i);
    return [v, 1 + n];
}

/** SCALE compact encoding of a non-negative integer. */
export function encodeScaleCompact(value: number): Uint8Array {
    if (value < 0) throw new RangeError('encodeScaleCompact: negative value');
    if (value < 64) return new Uint8Array([value << 2]);
    if (value < 1 << 14) {
        const v = (value << 2) | 1;
        return new Uint8Array([v & 0xff, (v >> 8) & 0xff]);
    }
    if (value < 1 << 30) {
        const v = (value << 2) | 2;
        return new Uint8Array([v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff]);
    }
    throw new RangeError('encodeScaleCompact: value too large');
}

/** Parsed `balances.transfer` / `transferKeepAlive` recipient and amount. */
export interface DecodedTransfer {
    callName: 'transfer' | 'transferKeepAlive';
    recipientPubKey: Uint8Array;
    amountRao: bigint;
}

/**
 * Decodes balances.transfer (0x0500) and balances.transferKeepAlive (0x0503)
 * from SCALE-encoded call data. Returns null for unrecognised or malformed calls.
 *
 * Layout: [0x05][call_idx][0x00 = MultiAddress::Id][32-byte pubkey][compact amount]
 */
export function decodeTransferCall(methodHex: string): DecodedTransfer | null {
    try {
        const bytes = hexToBytes(methodHex);
        if (bytes.length < 36) return null;

        if (bytes[0] !== balancesPalletIndex) return null;
        let callName: DecodedTransfer['callName'];
        if (bytes[1] === 0x00) callName = 'transfer';
        else if (bytes[1] === 0x03) callName = 'transferKeepAlive';
        else return null;

        if (bytes[2] !== 0x00) return null;

        const recipientPubKey = bytes.slice(3, 35);
        const [amountRao] = decodeScaleCompact(bytes, 35);

        return { callName, recipientPubKey, amountRao };
    } catch (err) {
        debug('[chain-utils]', 'decode transfer call data failed', errDetail(err));
        return null;
    }
}

/* ── SubtensorModule staking call decoder ────────────────────────────
 *
 * Pallet index = 0x07 (SubtensorModule).
 * All account fields are raw AccountId32 (32 bytes, no MultiAddress prefix).
 * netuid = u16 LE, amounts = u64 LE.
 *
 * Supported calls:
 *   add_stake         (0x02): [hotkey 32][netuid 2][amount 8]
 *   remove_stake      (0x03): [hotkey 32][netuid 2][amount 8]
 *   move_stake        (0x55): [orig_hotkey 32][dest_hotkey 32][orig_netuid 2][dest_netuid 2][amount 8]
 *   transfer_stake    (0x56): [dest_coldkey 32][hotkey 32][orig_netuid 2][dest_netuid 2][amount 8]
 *   swap_stake        (0x57): [hotkey 32][orig_netuid 2][dest_netuid 2][amount 8]
 *   add_stake_burn    (0x84): [hotkey 32][netuid 2][amount 8][Option<u64> limit]
 *   move_stake_limit  (0x95): move_stake, then [limit_price 8][allow_partial 1]
 */

/** Which Subtensor staking extrinsic the decoder matched. */
export type StakingCallName =
    | 'addStake'
    | 'removeStake'
    | 'moveStake'
    | 'moveStakeLimit'
    | 'transferStake'
    | 'swapStake'
    | 'addStakeBurn'
    | 'addStakeLimit'
    | 'removeStakeLimit'
    | 'swapStakeLimit'
    | 'recycleAlpha'
    | 'burnAlpha'
    | 'removeStakeFullLimit';

/** Decoded Subtensor staking call: hotkey, netuid, amount, optional destinations. */
export interface DecodedStakingCall {
    callName: StakingCallName;
    hotkey: Uint8Array;
    netuid: number;
    amountRao: bigint;
    destinationHotkey?: Uint8Array;
    destinationNetuid?: number;
    destinationColdkey?: Uint8Array;
    /** Absent for a call that takes no limit, null for one that takes it and leaves it out. */
    limitPriceRao?: bigint | null;
}

function readU16LE(bytes: Uint8Array, off: number): number {
    return bytes[off] | (bytes[off + 1] << 8);
}

function readOptionU64LE(bytes: Uint8Array, off: number): bigint | null {
    return bytes[off] === 1 ? readU64LE(bytes, off + 1) : null;
}

function twox128(input: string): Uint8Array {
    return xxhashAsU8a(input, 128);
}

function twox64Concat(key: Uint8Array): string {
    const hash = xxhashAsU8a(key, 64);
    const result = new Uint8Array(hash.length + key.length);
    result.set(hash);
    result.set(key, hash.length);
    return u8aToHex(result).slice(2);
}

function storagePrefix(palletName: string, storageName: string): string {
    const a = twox128(palletName);
    const b = twox128(storageName);
    const combined = new Uint8Array(a.length + b.length);
    combined.set(a);
    combined.set(b, a.length);
    return u8aToHex(combined);
}

/* ── Storage key builders ────────────────────────────────────────── */

/** Prefix for enumerating all Multisig::Multisigs entries for a given multisig account. */
export function multisigEntriesPrefix(multisigPubKey: Uint8Array): string {
    return storagePrefix('Multisig', 'Multisigs') + twox64Concat(multisigPubKey);
}

/** Prefix for enumerating all Proxy::Proxies map entries on chain. */
export function proxyProxiesPrefix(): string {
    return storagePrefix('Proxy', 'Proxies');
}

/** twox64 hash segment of a twox64Concat storage key: 8 bytes = 16 hex chars. */
const TWOX64_HASH_HEX_LEN = 16;
/** AccountId32 length: 32 bytes = 64 hex chars. */
const ACCOUNT_ID_HEX_LEN = 64;
/** twox64Concat suffix on Proxy::Proxies keys: 8-byte hash + 32-byte AccountId. */
const PROXIES_KEY_SUFFIX_HEX_LEN = TWOX64_HASH_HEX_LEN + ACCOUNT_ID_HEX_LEN;

/** Extracts the real AccountId32 from a Proxy::Proxies storage key hex. */
export function extractRealPubKeyFromProxiesStorageKey(keyHex: string, prefixHex?: string): Uint8Array | null {
    const key = keyHex.startsWith('0x') ? keyHex.slice(2) : keyHex;
    const prefix = (prefixHex ?? proxyProxiesPrefix()).replace(/^0x/, '');
    if (!key.startsWith(prefix) || key.length < prefix.length + PROXIES_KEY_SUFFIX_HEX_LEN) return null;
    const accountPart = key.slice(prefix.length);
    const accountHex = accountPart.slice(TWOX64_HASH_HEX_LEN, TWOX64_HASH_HEX_LEN + ACCOUNT_ID_HEX_LEN);
    if (accountHex.length !== ACCOUNT_ID_HEX_LEN) return null;
    try {
        return hexToBytes('0x' + accountHex);
    } catch {
        return null;
    }
}

/** Full storage key for Proxy::Proxies(account). */
export function proxyProxiesKey(accountPubKey: Uint8Array): string {
    return proxyProxiesPrefix() + twox64Concat(accountPubKey);
}

/** Full storage key for Proxy::Announcements(account). */
/* ── SCALE parsers for raw storage values ────────────────────────── */

/** Extracts the 32-byte call hash from a full Multisig::Multisigs storage key hex. */
export function extractCallHashFromKey(fullKeyHex: string): string {
    if (fullKeyHex.length < 64) throw new Error('extractCallHashFromKey: key too short');
    return '0x' + fullKeyHex.slice(-64);
}

/** Parses SubtensorModule staking extrinsics from `method` hex (pallet 0x07). */
export function decodeStakingCall(methodHex: string): DecodedStakingCall | null {
    try {
        const bytes = hexToBytes(methodHex);
        if (bytes.length < 2) return null;
        if (bytes[0] !== subtensorPalletIndex) return null;

        const callIdx = bytes[1];

        // add_stake (0x02) / remove_stake (0x03): [hotkey 32][netuid 2][amount 8] = 44
        if (callIdx === 0x02 || callIdx === 0x03) {
            if (bytes.length < 44) return null;
            return {
                callName: callIdx === 0x02 ? 'addStake' : 'removeStake',
                hotkey: bytes.slice(2, 34),
                netuid: readU16LE(bytes, 34),
                amountRao: readU64LE(bytes, 36),
            };
        }

        // move_stake (0x55): [orig_hotkey 32][dest_hotkey 32][orig_netuid 2][dest_netuid 2][amount 8] = 78
        // move_stake_limit (0x95): the same, then [limit_price 8][allow_partial 1] = 87
        if (callIdx === 0x55 || callIdx === 0x95) {
            const isLimited = callIdx === 0x95;
            if (bytes.length < (isLimited ? 87 : 78)) return null;
            return {
                callName: isLimited ? 'moveStakeLimit' : 'moveStake',
                hotkey: bytes.slice(2, 34),
                destinationHotkey: bytes.slice(34, 66),
                netuid: readU16LE(bytes, 66),
                destinationNetuid: readU16LE(bytes, 68),
                amountRao: readU64LE(bytes, 70),
                ...(isLimited ? { limitPriceRao: readU64LE(bytes, 78) } : {}),
            };
        }

        // transfer_stake (0x56): [dest_coldkey 32][hotkey 32][orig_netuid 2][dest_netuid 2][amount 8] = 78
        if (callIdx === 0x56) {
            if (bytes.length < 78) return null;
            return {
                callName: 'transferStake',
                destinationColdkey: bytes.slice(2, 34),
                hotkey: bytes.slice(34, 66),
                netuid: readU16LE(bytes, 66),
                destinationNetuid: readU16LE(bytes, 68),
                amountRao: readU64LE(bytes, 70),
            };
        }

        // swap_stake (0x57): [hotkey 32][orig_netuid 2][dest_netuid 2][amount 8] = 46
        if (callIdx === 0x57) {
            if (bytes.length < 46) return null;
            return {
                callName: 'swapStake',
                hotkey: bytes.slice(2, 34),
                netuid: readU16LE(bytes, 34),
                destinationNetuid: readU16LE(bytes, 36),
                amountRao: readU64LE(bytes, 38),
            };
        }

        // add_stake_limit (0x58) / remove_stake_limit (0x59):
        // [hotkey 32][netuid 2][amount 8][limit_price 8][allow_partial 1] = 53
        if (callIdx === 0x58 || callIdx === 0x59) {
            if (bytes.length < 53) return null;
            return {
                callName: callIdx === 0x58 ? 'addStakeLimit' : 'removeStakeLimit',
                hotkey: bytes.slice(2, 34),
                netuid: readU16LE(bytes, 34),
                amountRao: readU64LE(bytes, 36),
                limitPriceRao: readU64LE(bytes, 44),
            };
        }

        // swap_stake_limit (0x5a):
        // [hotkey 32][orig_netuid 2][dest_netuid 2][amount 8][limit_price 8][allow_partial 1] = 55
        if (callIdx === 0x5a) {
            if (bytes.length < 55) return null;
            return {
                callName: 'swapStakeLimit',
                hotkey: bytes.slice(2, 34),
                netuid: readU16LE(bytes, 34),
                destinationNetuid: readU16LE(bytes, 36),
                amountRao: readU64LE(bytes, 38),
                limitPriceRao: readU64LE(bytes, 46),
            };
        }

        // recycle_alpha (0x65) / burn_alpha (0x66):
        // Field order differs: [hotkey 32][amount 8][netuid 2] = 44
        if (callIdx === 0x65 || callIdx === 0x66) {
            if (bytes.length < 44) return null;
            return {
                callName: callIdx === 0x65 ? 'recycleAlpha' : 'burnAlpha',
                hotkey: bytes.slice(2, 34),
                amountRao: readU64LE(bytes, 34),
                netuid: readU16LE(bytes, 42),
            };
        }

        // remove_stake_full_limit (0x67): [hotkey 32][netuid 2][Option<u64> limit] >= 37
        if (callIdx === 0x67) {
            if (bytes.length < 37) return null;
            return {
                callName: 'removeStakeFullLimit',
                hotkey: bytes.slice(2, 34),
                netuid: readU16LE(bytes, 34),
                amountRao: 0n,
                limitPriceRao: readOptionU64LE(bytes, 36),
            };
        }

        // add_stake_burn (0x84): [hotkey 32][netuid 2][amount 8][Option<u64>] >= 44
        if (callIdx === 0x84) {
            if (bytes.length < 44) return null;
            return {
                callName: 'addStakeBurn',
                hotkey: bytes.slice(2, 34),
                netuid: readU16LE(bytes, 34),
                amountRao: readU64LE(bytes, 36),
                limitPriceRao: readOptionU64LE(bytes, 44),
            };
        }

        return null;
    } catch (err) {
        debug('[chain-utils]', 'decode staking call data failed', errDetail(err));
        return null;
    }
}

/**
 * A lending call by the runtime's own argument names and types. One whose arguments are not exactly those the wallet
 * knows is left to the generic card and its details, rather than shown wrong or with one of them missing.
 */
function readLendingCall({ methodName, args }: RawDecodedCall): DecodedLendingInfo | null {
    const callName = stringCamelCase(methodName);
    if (!isLendingCallName(callName)) return null;
    const { amounts, onHotkey }: LendingCall = LENDING_CALLS[callName];
    const { netuid, hotkey } = args;
    if (Object.keys(args).length !== 1 + amounts.length + Number(onHotkey)) return null;
    if (!Number.isInteger(netuid) || (onHotkey && typeof hotkey !== 'string')) return null;
    if (!amounts.every((name) => typeof args[name] === 'bigint')) return null;
    return {
        callName,
        netuid: netuid as number,
        amounts: amounts.map((name) => ({ name, rao: String(args[name]) })),
        ...(onHotkey ? { hotkeyAddress: hotkey as string } : {}),
    };
}

/**
 * The calls that `call` runs, in order, each with the account a proxy runs it for. It goes through the wrappers the rest
 * of the description unwraps and no other, which stands for what it holds.
 */
export function callsRunBy(
    call: RawDecodedCall,
    realAddress?: string,
): Array<{ call: RawDecodedCall; realAddress?: string }> {
    const inner = call.innerCalls ?? [];
    if (isProxyWrapperCall(call.palletName, call.methodName)) {
        const { real, delegate = real } = call.args as Record<string, { type?: string; value?: unknown } | undefined>;
        const address = real?.value;
        if (real?.type !== 'Id' || delegate?.type !== 'Id' || typeof address !== 'string') return [];
        return inner.flatMap((nested) => callsRunBy(nested, address));
    }
    if (call.palletName === PALLETS.Utility && BATCH_METHOD_NAMES.has(stringCamelCase(call.methodName))) {
        return inner.flatMap((nested) => callsRunBy(nested, realAddress));
    }
    return [{ call, realAddress }];
}

/** The account that a multisig runs the call it carries for, once `signer` signs it; undefined for any other call. */
export function multisigAccountOf(
    { palletName, methodName, args }: RawDecodedCall,
    signer: string,
): string | undefined {
    if (palletName !== PALLETS.Multisig) return undefined;
    const { other_signatories = [], threshold = 1 } = args as { other_signatories?: string[]; threshold?: number };
    switch (methodName) {
        case CALLS.Multisig.as_multi:
        case CALLS.Multisig.as_multi_threshold1:
            return deriveMultisigAddress([signer, ...other_signatories], threshold);
        case CALLS.Multisig.as_multi_safe:
        case CALLS.Multisig.as_multi_threshold1_safe:
            return deriveSafeMultisigAddress([signer, ...other_signatories], threshold);
        default:
            return undefined;
    }
}

/** Whose funds the operation of a multisig moves: its own, or those of the one account that its proxies act for. */
function multisigFundsOwner(methodHex: string, source: ChainHandle, signer: string): string | undefined {
    try {
        const root = source.decodeCallRecursive(methodHex);
        const multisig = multisigAccountOf(root, signer);
        if (!multisig) return undefined;
        const run = (root.innerCalls ?? []).flatMap((inner) => callsRunBy(inner, multisig));
        const owners = new Set(run.map(({ realAddress }) => realAddress));
        return owners.size === 1 ? [...owners][0] : multisig;
    } catch (err) {
        debug('[chain-utils]', 'read the account of a multisig failed', errDetail(err));
        return undefined;
    }
}

/** The lending calls among those `root` runs: a lone one is shown by its card alone, so nothing beside it may go unseen. */
function lendingCallsIn(root: RawDecodedCall): DecodedLendingInfo[] {
    return callsRunBy(root).flatMap(({ call, realAddress }) => {
        const lending = call.palletName === PALLETS.Lending ? readLendingCall(call) : null;
        return lending ? [realAddress ? { ...lending, realAddress } : lending] : [];
    });
}

function decodeLendingCalls(methodHex: string, source: ChainHandle): DecodedLendingInfo[] {
    if (source.getPalletIndex(PALLETS.Lending) < 0) return [];
    try {
        return lendingCallsIn(source.decodeCallRecursive(methodHex));
    } catch (err) {
        debug('[chain-utils]', 'decode lending calls failed', errDetail(err));
        return [];
    }
}

/* ── Utility batch unwrapping ─────────────────────────────────────────
 *
 * Utility pallet (0x0b) wraps inner calls in batch/batchAll/forceBatch.
 * Layout: [0x0b][call_idx][compact vec_len][call_1_bytes][call_2_bytes]...
 *
 * We extract inner call bytes so our decoders can try to parse them.
 */
const BATCH_CALL_INDICES = new Set([0x00, 0x02, 0x04]); // batch, batch_all, force_batch

/** Returns true when the method hex represents a `utility.batch*` call. */
export function isBatchCall(methodHex: string): boolean {
    try {
        const bytes = hexToBytes(methodHex);
        if (bytes.length < 2) return false;
        return bytes[0] === utilityPalletIndex && BATCH_CALL_INDICES.has(bytes[1]);
    } catch (err) {
        debug('[chain-utils]', 'parse method hex for batch check failed', errDetail(err));
        return false;
    }
}

/** The call of a `utility.batch*` that holds only one: of several, none may speak for the others. */
export function tryUnwrapBatchCall(methodHex: string): string | null {
    try {
        const bytes = hexToBytes(methodHex);
        if (bytes.length < 4) return null;
        if (bytes[0] !== utilityPalletIndex) return null;
        if (!BATCH_CALL_INDICES.has(bytes[1])) return null;

        const [vecLen, lenSz] = decodeScaleCompact(bytes, 2);
        if (vecLen !== 1n) return null;

        const innerStart = 2 + lenSz;
        if (innerStart >= bytes.length) return null;

        const inner = bytes.slice(innerStart);
        return (
            '0x' +
            Array.from(inner)
                .map((b) => b.toString(16).padStart(2, '0'))
                .join('')
        );
    } catch (err) {
        debug('[chain-utils]', 'unwrap utility batch call failed', errDetail(err));
        return null;
    }
}

/* ── MeV Shield detection ────────────────────────────────────────────
 *
 * MevShield pallet (0x1e), submit_encrypted call (0x01).
 * The inner call is encrypted and cannot be decoded.
 */
/** True if the extrinsic is encrypted MEV-shield submit (not decodable here). */
export function isMevShieldCall(methodHex: string): boolean {
    try {
        const bytes = hexToBytes(methodHex);
        return bytes.length >= 2 && bytes[0] === mevShieldPalletIndex && bytes[1] === 0x01;
    } catch (err) {
        debug('[chain-utils]', 'parse method hex for MEV shield check failed', errDetail(err));
        return false;
    }
}

/* ── Pre-computed transaction description ─────────────────────────── */

const STAKING_LABELS: Record<StakingCallName, string> = {
    addStake: 'Stake',
    removeStake: 'Unstake',
    addStakeBurn: 'Stake (Burn)',
    addStakeLimit: 'Stake (Limit)',
    removeStakeLimit: 'Unstake (Limit)',
    removeStakeFullLimit: 'Unstake All',
    moveStake: 'Move Stake',
    moveStakeLimit: 'Move Stake (Limit)',
    swapStake: 'Swap Stake',
    swapStakeLimit: 'Swap Stake (Limit)',
    transferStake: 'Transfer Stake',
    recycleAlpha: 'Recycle Alpha',
    burnAlpha: 'Burn Alpha',
};

function emptyTransactionDescription(batchLabel: string | null = null): TransactionDescription {
    return { transfer: null, staking: null, lending: [], mevShield: false, batchLabel };
}

function hasUsefulTransactionDescription(description: TransactionDescription): boolean {
    return Boolean(description.transfer || description.staking || description.mevShield || description.batchLabel);
}

function describeDirectTransactionCall(methodHex: string): TransactionDescription {
    const decodedTransfer = decodeTransferCall(methodHex);
    if (decodedTransfer) {
        try {
            const recipientAddress = encodeAddress(decodedTransfer.recipientPubKey, BITTENSOR_SS58_PREFIX);
            const info: DecodedTransferInfo = {
                recipientAddress,
                amountTao: raoToTaoString(decodedTransfer.amountRao),
                amountRao: decodedTransfer.amountRao.toString(),
            };
            return { ...emptyTransactionDescription(), transfer: info };
        } catch (err) {
            debug('[chain-utils]', 'buildTransactionDescription encode transfer recipient', errDetail(err));
        }
    }

    const decodedStaking = decodeStakingCall(methodHex);
    if (decodedStaking) {
        try {
            const hotkeyAddress = encodeAddress(decodedStaking.hotkey, BITTENSOR_SS58_PREFIX);
            const info: DecodedStakingInfo = {
                callName: decodedStaking.callName,
                label: STAKING_LABELS[decodedStaking.callName],
                amountTao: raoToTaoString(decodedStaking.amountRao),
                amountRao: decodedStaking.amountRao.toString(),
                hotkeyAddress,
                netuid: decodedStaking.netuid,
            };
            if (decodedStaking.limitPriceRao !== undefined) {
                info.limitPriceRao = decodedStaking.limitPriceRao?.toString() ?? null;
            }
            if (decodedStaking.destinationHotkey) {
                info.destinationHotkeyAddress = encodeAddress(decodedStaking.destinationHotkey, BITTENSOR_SS58_PREFIX);
            }
            if (decodedStaking.destinationNetuid !== undefined) {
                info.destinationNetuid = decodedStaking.destinationNetuid;
            }
            if (decodedStaking.destinationColdkey) {
                info.destinationColdkeyAddress = encodeAddress(
                    decodedStaking.destinationColdkey,
                    BITTENSOR_SS58_PREFIX,
                );
            }
            return { ...emptyTransactionDescription(), staking: info };
        } catch (err) {
            debug('[chain-utils]', 'buildTransactionDescription encode staking fields', errDetail(err));
        }
    }

    return emptyTransactionDescription();
}

function getBatchCallLabel(methodHex: string, source: ChainHandle): string | null {
    try {
        const { palletName, methodName } = source.decodeCall(methodHex);
        return humanizeCallDescription(`${palletName}.${stringCamelCase(methodName)}`);
    } catch (err) {
        debug('[chain-utils]', 'buildTransactionDescription batch label failed', errDetail(err));
        return null;
    }
}

function buildTransactionDescriptionInner(
    methodHex: string,
    source: ChainHandle,
    depth: number,
): TransactionDescription {
    if (depth > MAX_DECODE_DEPTH) return emptyTransactionDescription();

    if (isMevShieldCall(methodHex)) {
        return { ...emptyTransactionDescription(), mevShield: true };
    }

    if (isBatchCall(methodHex)) {
        const batchLabel = getBatchCallLabel(methodHex, source);
        const innerCallHex = tryUnwrapBatchCall(methodHex);
        if (innerCallHex) {
            const inner = buildTransactionDescriptionInner(innerCallHex, source, depth + 1);
            // The runtime only shields a call signed directly or through one proxy, never one inside a batch.
            if (hasUsefulTransactionDescription(inner)) {
                return { ...inner, mevShield: false, batchLabel: inner.batchLabel ?? batchLabel };
            }
        }
        return emptyTransactionDescription(batchLabel);
    }

    const proxyWrapper = proxyPalletIndex >= 0 ? decodeProxyWrapper(methodHex, proxyPalletIndex) : null;
    if (proxyWrapper) {
        const inner = buildTransactionDescriptionInner(proxyWrapper.innerCallHex, source, depth + 1);
        return {
            ...inner,
            realAddress: inner.realAddress ?? encodeAddress(proxyWrapper.realAddress, BITTENSOR_SS58_PREFIX),
        };
    }

    return describeDirectTransactionCall(methodHex);
}

/**
 * Builds a TransactionDescription from raw method hex for background enrichment.
 * Uses raw byte decoders for transfer/staking and unwraps batch/proxy wrappers when the inner call is public.
 * Lending calls are all read from metadata, wherever they sit in the request. `signer` is the account that signs it.
 */
export function buildTransactionDescription(
    methodHex: string,
    source: ChainHandle,
    signer: string,
): TransactionDescription {
    const description = buildTransactionDescriptionInner(methodHex, source, 0);
    return {
        ...description,
        lending: decodeLendingCalls(methodHex, source),
        realAddress: description.realAddress ?? multisigFundsOwner(methodHex, source, signer),
    };
}

/** `proxy.proxy` real account, optional forced type, and inner call hex. */
export interface DecodedProxyWrapper {
    realAddress: Uint8Array;
    forceProxyType: number | null;
    innerCallHex: string;
}

/**
 * Decodes proxy.proxy() call.
 * Layout: [palletIndex][0x00][0x00=MultiAddress::Id][32-byte real][Option<ProxyType>][inner call bytes]
 */
export function decodeProxyProxyCall(methodHex: string, palletIndex: number): DecodedProxyWrapper | null {
    try {
        const bytes = hexToBytes(methodHex);
        if (bytes.length < 36) return null;
        if (bytes[0] !== palletIndex || bytes[1] !== 0x00) return null;

        if (bytes[2] !== 0x00) return null;
        const realAddress = bytes.slice(3, 35);

        let off = 35;
        let forceProxyType: number | null = null;
        if (off >= bytes.length) return null;
        if (bytes[off] === 0x01) {
            off++;
            if (off >= bytes.length) return null;
            forceProxyType = bytes[off];
            off++;
        } else if (bytes[off] === 0x00) {
            off++;
        } else {
            return null;
        }

        if (off >= bytes.length) return null;
        const innerBytes = bytes.slice(off);
        const innerCallHex =
            '0x' +
            Array.from(innerBytes)
                .map((b) => b.toString(16).padStart(2, '0'))
                .join('');

        return { realAddress, forceProxyType, innerCallHex };
    } catch (err) {
        debug('[chain-utils]', 'decode proxy.proxy call failed', errDetail(err));
        return null;
    }
}

/** `proxy_announced` in hex after `0x` and the pallet: its index, then its delegate as a `MultiAddress::Id`. */
const PROXY_ANNOUNCED = { prefix: '0900', realAt: 4 + 4 + 64 } as const;

/** `proxy.proxy`, or `proxy.proxy_announced`, which reads the same once past its delegate. */
function decodeProxyWrapper(methodHex: string, palletIndex: number): DecodedProxyWrapper | null {
    const announced = methodHex.startsWith(PROXY_ANNOUNCED.prefix, 4);
    return decodeProxyProxyCall(
        announced ? `${methodHex.slice(0, 4)}00${methodHex.slice(PROXY_ANNOUNCED.realAt)}` : methodHex,
        palletIndex,
    );
}

/**
 * Decoded proxy.announce() call data.
 */
export interface DecodedProxyAnnounce {
    realAddressRaw: Uint8Array;
    callHash: string;
}

/**
 * Decodes proxy.announce() call.
 * Layout: [palletIndex][0x06][0x00=MultiAddress::Id][32-byte real][32-byte callHash]
 */
export function decodeProxyAnnounceCall(methodHex: string, palletIndex: number): DecodedProxyAnnounce | null {
    try {
        const bytes = hexToBytes(methodHex);
        if (bytes.length < 67) return null;
        if (bytes[0] !== palletIndex || bytes[1] !== 0x06) return null;
        if (bytes[2] !== 0x00) return null;
        const realAddressRaw = bytes.slice(3, 35);
        const callHashBytes = bytes.slice(35, 67);
        const callHash =
            '0x' +
            Array.from(callHashBytes)
                .map((b) => b.toString(16).padStart(2, '0'))
                .join('');
        return { realAddressRaw, callHash };
    } catch (err) {
        debug('[chain-utils]', 'decode proxy.announce call failed', errDetail(err));
        return null;
    }
}

export const PRICE_SCALE_FACTOR = 1_000_000_000;

export function enrichChainError(message: string): string {
    if (message.includes('ConsumerRemaining')) {
        return `${message} — The account has active references preventing deletion. Ensure no outstanding proxy definitions, announcements, or reserved balance remain, then retry.`;
    }
    return message;
}
