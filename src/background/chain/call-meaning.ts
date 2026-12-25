/**
 * What the wallet read in each call. The same bytes may ask for something else once the runtime changes: such a call is
 * refused, to be prepared and reviewed again.
 */
import { blake2b } from '@noble/hashes/blake2b';
import { fromHex, toHex } from '@polkadot-api/utils';
import { getSessionStorageValue, setSessionStorageValue } from '../../platform/storage';
import { CALL_MEANING_TTL_MS, SESSION_KEYS } from '../../shared/constants';
import { debug, errDetail } from '../../shared/logger';
import { decodeCall, withInnerCalls } from './call-decoder';
import type { ParsedMetadata } from './metadata';
import { CALLS } from './pallets';
import type { RawDecodedCall } from './types';

const MAX_MEANINGS = 256;

/** A call, the hash of what was read in it, and when that was last. */
interface Meaning {
    callDataHex: string;
    hash: string;
    readAt: number;
}

/** By the hash of the call's bytes, the last one read at the end. */
const meanings = new Map<string, Meaning>();
let restored: Promise<void> | undefined;
let isSaving = false;

const hashOf = (bytes: Uint8Array) => toHex(blake2b(bytes, { dkLen: 32 }));

function hashOfMeaning({ palletName, methodName, args }: RawDecodedCall): string {
    const written = JSON.stringify([palletName, methodName, args], (_, value) => {
        if (value === undefined) return { none: true };
        if (typeof value === 'bigint') return `${value}n`;
        return value instanceof Uint8Array ? toHex(value) : value;
    });
    return hashOf(new TextEncoder().encode(written));
}

const RUN_BY_HASH = new Set<string>([
    CALLS.Proxy.announce,
    CALLS.Multisig.approve_as_multi,
    CALLS.Multisig.approve_as_multi_safe,
]);

/** The hashes of the calls that a call has run without carrying them. */
function runByHash({ methodName, args, innerCalls = [] }: RawDecodedCall): string[] {
    return [...(RUN_BY_HASH.has(methodName) ? [String(args.call_hash)] : []), ...innerCalls.flatMap(runByHash)];
}

/** Takes back what was read before the service worker stopped. */
export function restoreMeanings(): Promise<void> {
    restored ??= getSessionStorageValue<[string, Meaning][]>(SESSION_KEYS.callMeanings)
        .then((kept) => kept?.forEach(([call, meaning]) => meanings.set(call, meaning)))
        .catch((err) => debug('[chain/call-meaning]', 'restore failed', errDetail(err)));
    return restored;
}

function save(): void {
    if (isSaving) return;
    isSaving = true;
    queueMicrotask(() => {
        isSaving = false;
        setSessionStorageValue(SESSION_KEYS.callMeanings, [...meanings]).catch((err) =>
            debug('[chain/call-meaning]', 'save failed', errDetail(err)),
        );
    });
}

/** What was read in the call of this hash, unless it was too long ago to matter. */
function known(call: string): Meaning | undefined {
    const meaning = meanings.get(call);
    return meaning && Date.now() - meaning.readAt < CALL_MEANING_TTL_MS ? meaning : undefined;
}

/** Reads a call, and refuses one that was read otherwise since it was prepared or shown. */
export function readCall(parsed: ParsedMetadata, callDataHex: string): RawDecodedCall {
    const read = decodeCall(parsed, callDataHex);
    const call = hashOf(fromHex(callDataHex));
    const hash = hashOfMeaning(read);
    const last = known(call);
    if (last && last.hash !== hash) throw new Error('accounts:messageAuthority.changed');
    for (const named of runByHash(withInnerCalls(read))) {
        const carried = known(named);
        if (carried) readCall(parsed, carried.callDataHex);
    }

    meanings.delete(call);
    meanings.set(call, { callDataHex, hash, readAt: Date.now() });
    if (meanings.size > MAX_MEANINGS) meanings.delete(meanings.keys().next().value!);
    if (!last) save();
    return read;
}

/** The bytes of a call, once they are known to ask for what they did when it was prepared or shown. */
export function sameCall(parsed: ParsedMetadata, callData: Uint8Array): Uint8Array {
    readCall(parsed, toHex(callData));
    return callData;
}
