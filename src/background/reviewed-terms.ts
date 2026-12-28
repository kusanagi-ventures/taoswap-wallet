import { FEE_RISE_PERCENT } from '../shared/constants';

function isFeeWithin(feeRao: string | undefined, reviewedRao: string | undefined): boolean {
    if (feeRao === undefined || reviewedRao === undefined) return feeRao === reviewedRao;
    return BigInt(feeRao) * 100n <= BigInt(reviewedRao) * BigInt(100 + FEE_RISE_PERCENT);
}

/** Whether what is about to be signed is what was reviewed, term for term; the network fee alone may rise by `FEE_RISE_PERCENT`. */
export function sameTerms<T extends { feeRao?: string }>(actual: T, reviewed: T): boolean {
    const terms = new Set([...Object.keys(actual), ...Object.keys(reviewed)] as (keyof T)[]);
    terms.delete('feeRao');
    return [...terms].every((term) => actual[term] === reviewed[term]) && isFeeWithin(actual.feeRao, reviewed.feeRao);
}
