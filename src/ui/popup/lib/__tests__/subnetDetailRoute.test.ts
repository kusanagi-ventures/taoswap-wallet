import { describe, expect, it } from 'vitest';
import { DEFAULT_SUBNET_PRICE_PERIOD } from '../../../../shared/subnet-discover';
import { parseSubnetDetailRouteParams } from '../subnetDetailRoute';

describe('parseSubnetDetailRouteParams', () => {
    it('reads the subnet number and leaves the market figures for the background', () => {
        expect(parseSubnetDetailRouteParams('?screen=subnet-detail&netuid=12')).toEqual({
            netuid: 12,
            priceTao: null,
            selectedChangePeriod: DEFAULT_SUBNET_PRICE_PERIOD,
            selectedChangePct: null,
            emissionPct: null,
        });
    });

    it('accepts the root subnet', () => {
        expect(parseSubnetDetailRouteParams('screen=subnet-detail&netuid=0')?.netuid).toBe(0);
    });

    it('ignores a link that targets another screen', () => {
        // Otherwise a stray netuid on an unrelated deep link would open this screen.
        expect(parseSubnetDetailRouteParams('?screen=home&netuid=12')).toBeNull();
        expect(parseSubnetDetailRouteParams('?netuid=12')).toBeNull();
    });

    it('rejects anything that is not a plain subnet number', () => {
        for (const value of ['', 'abc', '-1', '1.5', '1e3', '0x1', ' ', '99999999999999999999']) {
            expect(parseSubnetDetailRouteParams(`?screen=subnet-detail&netuid=${value}`), `netuid=${value}`).toBeNull();
        }
    });

    it('returns nothing for a link without a subnet number', () => {
        expect(parseSubnetDetailRouteParams('?screen=subnet-detail')).toBeNull();
        expect(parseSubnetDetailRouteParams('')).toBeNull();
    });
});
