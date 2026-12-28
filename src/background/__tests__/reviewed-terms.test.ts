import { describe, expect, it } from 'vitest';
import { sameTerms } from '../reviewed-terms';

describe('what was reviewed', () => {
    const reviewed = { to: 'A', amountRao: '5', feeRao: '1000' };
    it.each([
        ['is as it was', {}, true],
        ['costs less', { feeRao: '1' }, true],
        ['costs a tenth more', { feeRao: '1100' }, true],
        ['costs over a tenth more', { feeRao: '1101' }, false],
        ['costs nobody knows how much', { feeRao: undefined }, false],
        ['goes elsewhere', { to: 'B' }, false],
        ['says more', { via: 'C' }, false],
        ['says less', { to: undefined }, false],
    ])('is signed or not when it %s', (_, change, expected) => {
        expect(sameTerms({ ...reviewed, ...change }, reviewed)).toBe(expected);
    });

    it('takes a term left out for one that says nothing', () => {
        expect(sameTerms<object>({ ...reviewed, via: undefined }, reviewed)).toBe(true);
    });
});
