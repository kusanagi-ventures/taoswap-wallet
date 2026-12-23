/** The share of its value at the pool's price that a trade loses, to the fee and to the price it moves. */

export function formatPriceImpact(
    actualOutputRao: bigint | number,
    inputRao: bigint | number,
    spotPrice: number,
    isUnstaking: boolean,
): string {
    const actualFloat = Number(actualOutputRao);
    const inputFloat = Number(inputRao);
    if (inputFloat <= 0 || actualFloat <= 0 || !spotPrice || spotPrice <= 0) return '';
    const expectedOutputFloat = isUnstaking ? inputFloat * spotPrice : inputFloat / spotPrice;
    if (expectedOutputFloat <= 0) return '';
    const impact = (1 - actualFloat / expectedOutputFloat) * 100;
    if (isNaN(impact)) return '';
    if (Math.abs(impact) < 0.01) return '<0.01%';
    if (Math.abs(impact) < 0.1) return impact.toFixed(3) + '%';
    return impact.toFixed(2) + '%';
}

type PriceImpactTone = 'success' | 'caution' | 'warning' | 'danger';

export function getPriceImpactTone(impact: string): PriceImpactTone | undefined {
    const val = Math.abs(parseFloat(impact.replace(/[%<]/g, '')));
    if (isNaN(val)) return undefined;
    if (val < 0.5) return 'success';
    if (val < 1) return 'caution';
    if (val <= 5) return 'warning';
    return 'danger';
}
