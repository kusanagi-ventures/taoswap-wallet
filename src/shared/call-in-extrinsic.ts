/**
 * A multisig operation's call, found in an extrinsic that carries it by its hash alone.
 *
 * The multisig pallet records an operation's `when` as the extrinsic that opened it and hashes
 * the call as it is encoded (`blake2_256(call.encode())`); an extrinsic encodes its call whole.
 * `as_multi` encodes `threshold`, the sorted other signatories and `maybe_timepoint` right before
 * the call, and only `max_weight` after it. So the call is a run of the extrinsic's raw bytes,
 * proven by its hash: no runtime of that block and no state of it are needed, only its body.
 *
 * Found in linear time: the arguments before the call are known exactly (the multisig's
 * threshold and signatories, and who signed), so they are looked for as they are encoded, and
 * the call starts right after them; it ends within the last bytes, before `max_weight`. Without
 * those arguments, only a short extrinsic is searched — the cost of hashing every run is the
 * square of its length.
 */
import { hexToU8a } from '@polkadot/util';
import { blake2AsU8a, decodeAddress } from '@polkadot/util-crypto';

/** `max_weight`, after the call: two `Compact<u64>`, at most nine bytes each. */
const AFTER_THE_CALL = 18;
/** The longest extrinsic whose every start is tried against its last ends. */
const SEARCHED_AT_THE_END = 512;
/** The longest extrinsic searched whole: every start against every end. */
const SEARCHED_WHOLE = 256;
/**
 * The arguments come before the call, so their first place in the extrinsic is theirs; later
 * copies sit inside the call. Only the first few are tried: copies put in a call on purpose
 * cannot make the search square again.
 */
const ANCHOR_PLACES_TRIED = 4;

const sameBytes = (left: Uint8Array, right: Uint8Array) =>
    left.length === right.length && left.every((byte, at) => byte === right[at]);

/** The indices at which `needle` begins in `bytes`, the first `limit` of them. */
function occurrences(bytes: Uint8Array, needle: Uint8Array, limit = Infinity): number[] {
    const found: number[] = [];
    for (let at = 0; at + needle.length <= bytes.length && found.length < limit; at++) {
        if (sameBytes(bytes.subarray(at, at + needle.length), needle)) found.push(at);
    }
    return found;
}

function compactLength(value: number): Uint8Array {
    if (value < 64) return Uint8Array.of(value << 2);
    const two = (value << 2) | 1;
    return Uint8Array.of(two & 0xff, (two >> 8) & 0xff);
}

const keyOf = (address: string) => decodeAddress(address);

function compareKeys(left: Uint8Array, right: Uint8Array): number {
    for (let at = 0; at < left.length; at++) {
        if (left[at] !== right[at]) return left[at] - right[at];
    }
    return 0;
}

/**
 * What an `as_multi` by `signer` encodes right before its call — `threshold` (u16), the other
 * signatories sorted by their keys (`Vec<AccountId32>`) — one for each possible signer.
 */
export function asMultiAnchors(input: {
    readonly threshold: number;
    readonly signatories: readonly string[];
    /** Who may have signed it: the depositor of an opening, or an approver. */
    readonly signers: readonly string[];
}): Uint8Array[] {
    const keys = input.signatories.map(keyOf);
    return input.signers.map((signer) => {
        const own = keyOf(signer);
        const others = keys.filter((key) => !sameBytes(key, own)).sort(compareKeys);
        const bytes = new Uint8Array(2 + compactLength(others.length).length + others.length * 32);
        bytes[0] = input.threshold & 0xff;
        bytes[1] = (input.threshold >> 8) & 0xff;
        const length = compactLength(others.length);
        bytes.set(length, 2);
        others.forEach((key, index) => bytes.set(key, 2 + length.length + index * 32));
        return bytes;
    });
}

/**
 * The call whose hash is `callHash`, as a run of an extrinsic's raw bytes; null when it is not
 * in it (an approval by hash carries the hash alone).
 */
export function callBytesByHash(
    extrinsic: Uint8Array,
    callHash: string,
    anchors: readonly Uint8Array[] = [],
): Uint8Array | null {
    const hash = hexToU8a(callHash);
    if (hash.length !== 32) return null;
    const found = (start: number, end: number) => sameBytes(blake2AsU8a(extrinsic.subarray(start, end), 256), hash);
    const last = extrinsic.length;
    const lastEnds = (start: number) => {
        for (let end = last; end >= Math.max(start + 1, last - AFTER_THE_CALL); end--) {
            if (found(start, end)) return extrinsic.slice(start, end);
        }
        return null;
    };
    // After the arguments the call follows: `maybe_timepoint` None (an opening) or Some(8 bytes).
    for (const anchor of anchors) {
        for (const at of occurrences(extrinsic, anchor, ANCHOR_PLACES_TRIED)) {
            const option = at + anchor.length;
            const start = extrinsic[option] === 0 ? option + 1 : extrinsic[option] === 1 ? option + 9 : -1;
            if (start < 0 || start >= last) continue;
            const call = lastEnds(start);
            if (call !== null) return call;
        }
    }
    if (last > SEARCHED_AT_THE_END) return null;
    for (let start = 0; start < last; start++) {
        const call = lastEnds(start);
        if (call !== null) return call;
    }
    if (last > SEARCHED_WHOLE || occurrences(extrinsic, hash, 1).length > 0) return null;
    for (let end = last - AFTER_THE_CALL - 1; end >= 1; end--) {
        for (let start = 0; start < end; start++) {
            if (found(start, end)) return extrinsic.slice(start, end);
        }
    }
    return null;
}
