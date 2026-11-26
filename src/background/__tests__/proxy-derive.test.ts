/**
 * Unit tests for pure proxy address derivation (proxy-chain.ts).
 */
import { describe, expect, it, beforeEach } from 'vitest';
import { derivePureProxyAddress } from '../proxy-chain';
import { _setCache, type CachedProxyFilterData } from '../proxy-filter';

const BITTENSOR_PROXY_TYPES: CachedProxyFilterData = {
    specVersion: 100,
    types: [
        { name: 'Any', index: 0, deprecated: false },
        { name: 'Owner', index: 1, deprecated: false },
        { name: 'NonCritical', index: 2, deprecated: false },
        { name: 'NonTransfer', index: 3, deprecated: false },
        { name: 'Senate', index: 4, deprecated: true },
        { name: 'NonFungible', index: 5, deprecated: false },
        { name: 'Triumvirate', index: 6, deprecated: true },
        { name: 'Governance', index: 7, deprecated: true },
        { name: 'Staking', index: 8, deprecated: false },
        { name: 'Registration', index: 9, deprecated: false },
        { name: 'Transfer', index: 10, deprecated: false },
        { name: 'SmallTransfer', index: 11, deprecated: false },
        { name: 'RootWeights', index: 12, deprecated: true },
        { name: 'ChildKeys', index: 13, deprecated: false },
        { name: 'SudoUncheckedSetCode', index: 14, deprecated: false },
        { name: 'SwapHotkey', index: 15, deprecated: false },
        { name: 'SubnetLeaseBeneficiary', index: 16, deprecated: false },
        { name: 'RootClaim', index: 17, deprecated: false },
    ],
    filters: [],
};

beforeEach(() => {
    _setCache(BITTENSOR_PROXY_TYPES);
});

describe('derivePureProxyAddress', () => {
    it('derives correct address for testnet ground truth', () => {
        const result = derivePureProxyAddress('5FWwAwGuceE98kkGiKrZzzCrZjEXoAo2nxGSJWwuzh2Avabu', 'Any', 0, 6759482, 6);
        expect(result).toBe('5EaWGMugmRhXL5PnSW2k4GYKMesBVxqkqacFWY3BcpQdyWvm');
    });

    it('throws on unknown ProxyType', () => {
        expect(() =>
            derivePureProxyAddress('5FWwAwGuceE98kkGiKrZzzCrZjEXoAo2nxGSJWwuzh2Avabu', 'InvalidType', 0, 0, 0),
        ).toThrow('Unknown ProxyType "InvalidType"');
    });

    it('returns a different address for different proxyType', () => {
        const any = derivePureProxyAddress('5FWwAwGuceE98kkGiKrZzzCrZjEXoAo2nxGSJWwuzh2Avabu', 'Any', 0, 100, 1);
        const staking = derivePureProxyAddress(
            '5FWwAwGuceE98kkGiKrZzzCrZjEXoAo2nxGSJWwuzh2Avabu',
            'Staking',
            0,
            100,
            1,
        );
        expect(any).not.toBe(staking);
    });

    it('returns a different address for different spawnerIndex', () => {
        const idx0 = derivePureProxyAddress('5FWwAwGuceE98kkGiKrZzzCrZjEXoAo2nxGSJWwuzh2Avabu', 'Any', 0, 100, 1);
        const idx1 = derivePureProxyAddress('5FWwAwGuceE98kkGiKrZzzCrZjEXoAo2nxGSJWwuzh2Avabu', 'Any', 1, 100, 1);
        expect(idx0).not.toBe(idx1);
    });

    it('returns a different address for different blockHeight', () => {
        const h1 = derivePureProxyAddress('5FWwAwGuceE98kkGiKrZzzCrZjEXoAo2nxGSJWwuzh2Avabu', 'Any', 0, 100, 1);
        const h2 = derivePureProxyAddress('5FWwAwGuceE98kkGiKrZzzCrZjEXoAo2nxGSJWwuzh2Avabu', 'Any', 0, 200, 1);
        expect(h1).not.toBe(h2);
    });

    it('returns a valid SS58 address starting with 5', () => {
        const addr = derivePureProxyAddress('5FWwAwGuceE98kkGiKrZzzCrZjEXoAo2nxGSJWwuzh2Avabu', 'Any', 0, 1, 1);
        expect(addr).toMatch(/^5[1-9A-HJ-NP-Za-km-z]{47}$/);
    });

    it('uses getProxyTypeIndex — same ground-truth address as hardcoded map', () => {
        const result = derivePureProxyAddress('5FWwAwGuceE98kkGiKrZzzCrZjEXoAo2nxGSJWwuzh2Avabu', 'Any', 0, 6759482, 6);
        expect(result).toBe('5EaWGMugmRhXL5PnSW2k4GYKMesBVxqkqacFWY3BcpQdyWvm');
    });

    it('throws when proxy filter cache is not populated', () => {
        _setCache(null);
        expect(() =>
            derivePureProxyAddress('5FWwAwGuceE98kkGiKrZzzCrZjEXoAo2nxGSJWwuzh2Avabu', 'Any', 0, 100, 1),
        ).toThrow('Proxy filter cache not populated');
    });
});
