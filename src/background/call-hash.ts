import { blake2AsHex } from '@polkadot/util-crypto';

/** Whether these bytes make this hash, which is all that the chain keeps of a call to come. */
export function makesCallHash(callDataHex: string, callHash: string): boolean {
    return /^0x([\da-f]{2})+$/i.test(callDataHex) && blake2AsHex(callDataHex, 256) === callHash.toLowerCase();
}

/** The bytes kept for a call, when they are its own. */
export function keptCall(calls: Record<string, string> | undefined, callHash: string): string | undefined {
    const kept = calls?.[callHash];
    return kept && makesCallHash(kept, callHash) ? kept : undefined;
}
