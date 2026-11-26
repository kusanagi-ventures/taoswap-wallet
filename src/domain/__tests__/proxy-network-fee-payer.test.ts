import { describe, expect, it } from 'vitest';
import { resolveProxyNetworkFeePayerAddress, resolveProxyNetworkFeePayerRole } from '../proxy-network-fee-payer';

const STAKING = '5Staking';
const SIGNER = '5Signer';

describe('resolveProxyNetworkFeePayerRole', () => {
    it.each([
        { viaProxy: false, proxyDelay: 0, realPaysFee: false, expected: 'delegate', desc: 'direct execution' },
        { viaProxy: true, proxyDelay: 0, realPaysFee: true, expected: 'real', desc: 'proxy no delay, realPaysFee' },
        {
            viaProxy: true,
            proxyDelay: 0,
            realPaysFee: false,
            expected: 'delegate',
            desc: 'proxy no delay, delegate pays',
        },
        {
            viaProxy: true,
            proxyDelay: 5,
            realPaysFee: true,
            expected: 'delegate',
            desc: 'delayed proxy (always delegate)',
        },
    ])('returns $expected for $desc', ({ viaProxy, proxyDelay, realPaysFee, expected }) => {
        expect(resolveProxyNetworkFeePayerRole({ viaProxy, proxyDelay, realPaysFee })).toBe(expected);
    });
});

describe('resolveProxyNetworkFeePayerAddress', () => {
    it.each([
        { viaProxy: false, proxyDelay: 0, realPaysFee: false, expected: SIGNER, desc: 'direct → execution signer' },
        {
            viaProxy: true,
            proxyDelay: 0,
            realPaysFee: true,
            expected: STAKING,
            desc: 'proxy realPaysFee → staking account',
        },
        {
            viaProxy: true,
            proxyDelay: 0,
            realPaysFee: false,
            expected: SIGNER,
            desc: 'proxy delegatePays → execution signer',
        },
        {
            viaProxy: true,
            proxyDelay: 5,
            realPaysFee: true,
            expected: SIGNER,
            desc: 'delayed proxy → execution signer regardless of realPaysFee',
        },
    ])('returns $expected for $desc', ({ viaProxy, proxyDelay, realPaysFee, expected }) => {
        expect(
            resolveProxyNetworkFeePayerAddress({
                viaProxy,
                proxyDelay,
                realPaysFee,
                stakingAccountAddress: STAKING,
                executionSignerAddress: SIGNER,
            }),
        ).toBe(expected);
    });
});
