/** The arguments of a decoded call, in words that keep every part of them. */
import { toHex } from '@polkadot-api/utils';
import { MAX_U64 } from '../shared/constants';
import { PALLETS } from './chain/pallets';
import type { RawDecodedCall } from './chain/types';

/**
 * Hex string for a PAPI byte-object ({0: b, 1: b, ...}), or undefined when
 * the object is not one. Values must be integer bytes (0–255); non-byte values
 * (NaN, floats, objects) are rejected so Vec<T> items are never mis-encoded.
 */
function byteObjectToHex(obj: Record<string, unknown>): string | undefined {
    const keys = Object.keys(obj);
    if (keys.length === 0 || !keys.every((k) => /^\d+$/.test(k))) return undefined;
    const values = keys.sort((a, b) => Number(a) - Number(b)).map((k) => Number(obj[k]));
    if (!values.every((v) => Number.isInteger(v) && v >= 0 && v <= 255)) return undefined;
    return toHex(new Uint8Array(values));
}

/**
 * Convert a PAPI-decoded argument value to a human-readable string.
 * Never calls JSON.stringify, so the result never contains embedded double-quote
 * characters that would cause `\"` escaping when the parent object is serialized.
 */
export function serializeArgValue(value: unknown): string {
    if (value == null) return '';
    if (typeof value === 'bigint') return value.toString();
    if (value instanceof Uint8Array) return toHex(value);
    if (typeof value !== 'object') return String(value);

    if (Array.isArray(value)) {
        return value.map(partText).join(', ');
    }

    const obj = value as Record<string, unknown>;

    if ('type' in obj && typeof obj.type === 'string') {
        if (obj.value === undefined || obj.value === null) return obj.type;
        // An address says nothing more by its form; the name of any other choice says what it holds.
        if (obj.type === 'Id') return serializeArgValue(obj.value);
        return `${obj.type}(${serializeArgValue(obj.value)})`;
    }

    const bytesHex = byteObjectToHex(obj);
    if (bytesHex !== undefined) return bytesHex;

    return Object.entries(obj)
        .map(([k, v]) => `${k}: ${partText(v)}`)
        .join(', ');
}

/** A part of a value: an option that holds nothing is said, since its absence is a term like any other. */
function partText(value: unknown): string {
    return value == null ? 'None' : serializeArgValue(value);
}

/** Whether a value reads as one: a text, a figure, bytes, or a choice that holds no more than one of these. */
function isSinglePart(value: unknown): boolean {
    if (value == null || typeof value !== 'object' || value instanceof Uint8Array) return true;
    if (Array.isArray(value)) return false;
    const { type, value: held } = value as { type?: unknown; value?: unknown };
    if (typeof type === 'string') return held == null || typeof held !== 'object';
    return byteObjectToHex(value as Record<string, unknown>) !== undefined;
}

/** How many parts read together on one line. */
const PARTS_PER_LINE = 5;

function isOneLine(value: unknown): boolean {
    if (isSinglePart(value)) return true;
    const parts = Object.values(value as object);
    return parts.length <= PARTS_PER_LINE && parts.every(isSinglePart);
}

/** Each part of a value on a line of its own, under the names that lead to it. */
function linesOf(value: unknown, path: string): string[] {
    const under = (name: string | number) => (path ? `${path}.${name}` : String(name));
    const line = (text: string) => (path ? `${path}: ${text}` : text);
    if (isSinglePart(value)) return [line(partText(value))];
    if (Array.isArray(value)) {
        if (value.length === 0) return [line('[]')];
        if (value.every((item) => typeof item === 'number' || typeof item === 'bigint')) {
            const starts = value.flatMap((_, i) => (i % PARTS_PER_LINE === 0 ? [i] : []));
            return starts.map((i) => line(serializeArgValue(value.slice(i, i + PARTS_PER_LINE))));
        }
        return value.flatMap((item, i) => (isOneLine(item) ? [line(partText(item))] : linesOf(item, under(i + 1))));
    }
    const { type, value: held } = value as { type?: unknown; value?: unknown };
    if (typeof type === 'string') return [line(type), ...linesOf(held, path)];
    return Object.entries(value as object).flatMap(([name, field]) => linesOf(field, under(name)));
}

/** The whole of a validator's stake, as the runtime writes a share of it. */
const ALL = BigInt(MAX_U64);
const SHARE_DECIMALS = 10_000n;

/** The children of a validator, each after the share of its stake that it takes. */
function childrenLines(children: unknown): string[] {
    return (children as [bigint, string][]).map(([proportion, child]) => {
        const share = (proportion * 100n * SHARE_DECIMALS + ALL / 2n) / ALL;
        return `${share === 0n ? '<0.0001' : Number(share) / Number(SHARE_DECIMALS)}%: ${child}`;
    });
}

/** The parts of an argument, for one that has several. */
export function partsOf(
    { palletName, methodName }: RawDecodedCall,
    name: string,
    value: unknown,
): string[] | undefined {
    if (isSinglePart(value)) return undefined;
    const isChildren = palletName === PALLETS.SubtensorModule && methodName === 'set_children' && name === 'children';
    return isChildren ? childrenLines(value) : linesOf(value, '');
}
