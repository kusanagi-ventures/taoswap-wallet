/**
 * A metadata describes its calls in several places: the type of a call, the table of pallets, the numbers of the types
 * and the parameters of the generic ones. A call is only built and read by one that says the same in all of them.
 */
import type { UnifiedMetadata } from '@polkadot-api/substrate-bindings';
import { CONTRADICTORY_NODE_ERROR } from '../../shared/tx-messages';

type Type = UnifiedMetadata['lookup'][number];

/** The types that a codec builds from their parameters: their variants, each with the parameter it holds. */
const GENERIC_TYPES = new Map<string, [variant: string, parameter?: string][]>([
    ['Option', [['None'], ['Some', 'T']]],
    [
        'Result',
        [
            ['Ok', 'T'],
            ['Err', 'E'],
        ],
    ],
]);

const variantsOf = ({ def }: Type) => (def.tag === 'variant' ? def.value : []);

const areDistinct = (values: unknown[]) => new Set(values).size === values.length;

/** Whether each variant of a type is the only one of its index and of its name. */
function tellsItsVariantsApart(type: Type): boolean {
    const variants = variantsOf(type);
    return areDistinct(variants.map(({ index }) => index)) && areDistinct(variants.map(({ name }) => name));
}

/** Whether a generic type names as parameters the very types that its variants hold. */
function holdsItsParameters(type: Type): boolean {
    const expected = type.path.length === 1 ? GENERIC_TYPES.get(type.path[0]) : undefined;
    if (!expected) return true;
    const variants = variantsOf(type);
    const named = expected.flatMap(([, parameter]) => parameter ?? []);
    return (
        variants.length === expected.length &&
        type.params.map(({ name }) => name).join() === named.join() &&
        expected.every(([name, parameter], index) => {
            const variant = variants[index];
            const held = type.params.find((param) => param.name === parameter)?.type;
            return (
                variant.name === name &&
                variant.index === index &&
                variant.fields.length === (parameter ? 1 : 0) &&
                variant.fields.every((field) => field.type === held)
            );
        })
    );
}

/** The types that every value of a type holds, a repeated one twice. An enum or a vector may hold none. */
function alwaysHeldBy({ def }: Type): number[] {
    if (def.tag === 'composite') return def.value.map(({ type }) => type);
    if (def.tag === 'tuple') return def.value;
    if (def.tag === 'array') return Array<number>(Math.min(def.value.len, 2)).fill(def.value.type);
    return def.tag === 'compact' ? [def.value] : [];
}

/** The type to which a codec hands the same value: the only one held, or the one that an option may hold. */
function handsItsValueTo(type: Type): number[] {
    if (type.path.join() === 'Option') return type.params.flatMap((param) => param.type ?? []);
    const held = alwaysHeldBy(type);
    return held.length === 1 ? held : [];
}

/** Whether no type leads back to itself by these steps. The types that take none come first, then those before them. */
function comesToAnEnd(lookup: UnifiedMetadata['lookup'], stepsFrom: (type: Type) => number[]): boolean {
    const steps = lookup.map(stepsFrom);
    const before = lookup.map((): number[] => []);
    steps.forEach((next, type) => next.forEach((id) => before[id]?.push(type)));
    const left = steps.map((next) => next.length);
    const ended = lookup.flatMap((_, type) => (left[type] === 0 ? type : []));
    for (const id of ended) {
        for (const type of before[id]) if (--left[type] === 0) ended.push(type);
    }
    return ended.length === lookup.length;
}

/** Whether the table lists each pallet once, and those that take calls exactly as the type of a call does. */
function listsThePalletsOfTheCalls(pallets: UnifiedMetadata['pallets'], call: Type | undefined): boolean {
    const variants = call ? variantsOf(call) : [];
    const callable = pallets.filter(({ calls }) => calls);
    return (
        variants.length > 0 &&
        callable.length === variants.length &&
        areDistinct(pallets.map(({ name }) => name)) &&
        callable.every(({ name, index, calls }) =>
            variants.some(
                (variant) =>
                    variant.name === name &&
                    variant.index === index &&
                    variant.fields.length === 1 &&
                    variant.fields[0].type === calls?.type,
            ),
        )
    );
}

/** Refuses a metadata that contradicts itself about its calls, whose type is numbered `call`. */
export function assertSaysTheSame({ lookup, pallets }: UnifiedMetadata, call: number | null): void {
    const saysTheSame =
        lookup.every((type, place) => type.id === place && tellsItsVariantsApart(type) && holdsItsParameters(type)) &&
        comesToAnEnd(lookup, alwaysHeldBy) &&
        comesToAnEnd(lookup, handsItsValueTo) &&
        listsThePalletsOfTheCalls(pallets, lookup[call ?? -1]);
    if (!saysTheSame) throw new Error(CONTRADICTORY_NODE_ERROR);
}
