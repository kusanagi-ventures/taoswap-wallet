/**
 * Unit tests for multisig-delete (src/ui/lib/__tests__/multisig-delete.test.ts).
 */
import { describe, it, expect } from 'vitest';
import type { LendingPosition } from '../../../shared/types';
import { buildMultisigDeleteDescription } from '../multisig-delete';

describe('buildMultisigDeleteDescription', () => {
    it('returns balance-only message when only unstakedTao > 0', () => {
        const result = buildMultisigDeleteDescription({ unstakedTao: 5.5, stakedTao: 0, pureProxyCount: 0 });
        expect(result).toContain('balance of 5.500000000 TAO');
        expect(result).toContain('Funds will be lost');
        expect(result).not.toContain('staked');
    });

    it('returns staked-only message when only stakedTao > 0', () => {
        const result = buildMultisigDeleteDescription({ unstakedTao: 0, stakedTao: 3.2, pureProxyCount: 0 });
        expect(result).toContain('3.200000000 TAO staked');
        expect(result).toContain('Staked funds will be inaccessible');
        expect(result).not.toContain('balance of');
    });

    it('returns combined message when both > 0', () => {
        const result = buildMultisigDeleteDescription({ unstakedTao: 5.5, stakedTao: 3.2, pureProxyCount: 0 });
        expect(result).toContain('balance of 5.500000000 TAO');
        expect(result).toContain('3.200000000 TAO staked');
        expect(result).toContain('All funds will be inaccessible');
    });

    it('returns default text when both are zero', () => {
        const result = buildMultisigDeleteDescription({ unstakedTao: 0, stakedTao: 0, pureProxyCount: 0 });
        expect(result).toBe('This will remove the multisig account from your wallet. On-chain data is not affected.');
    });

    it('returns default text when both are null', () => {
        const result = buildMultisigDeleteDescription({ unstakedTao: null, stakedTao: null, pureProxyCount: 0 });
        expect(result).toBe('This will remove the multisig account from your wallet. On-chain data is not affected.');
    });

    it('includes pure proxy warning without balance', () => {
        const result = buildMultisigDeleteDescription({ unstakedTao: 0, stakedTao: 0, pureProxyCount: 2 });
        expect(result).toContain('controls 2 Pure Proxy(s)');
        expect(result).toContain(
            "After removal, you won't be able to sign multisig operations for them. On-chain delegates are not affected.",
        );
    });

    it('includes both balance and pure proxy warning', () => {
        const result = buildMultisigDeleteDescription({ unstakedTao: 1, stakedTao: 2, pureProxyCount: 1 });
        expect(result).toContain('balance of');
        expect(result).toContain('staked');
        expect(result).toContain('controls 1 Pure Proxy(s)');
    });

    it('formats small values correctly', () => {
        const result = buildMultisigDeleteDescription({ unstakedTao: 0.00001, stakedTao: 0, pureProxyCount: 0 });
        expect(result).toContain('0.000010000 TAO');
        expect(result).toContain('Funds will be lost');
    });

    it('includes proxy relationship warning when proxyCount > 0', () => {
        const result = buildMultisigDeleteDescription({
            unstakedTao: 0,
            stakedTao: 0,
            pureProxyCount: 0,
            proxyCount: 3,
        });
        expect(result).toContain('linked to 3 Proxy relationship(s)');
        expect(result).toContain("won't be able to manage them");
    });

    it('includes both pure proxy and proxy warnings', () => {
        const result = buildMultisigDeleteDescription({
            unstakedTao: 0,
            stakedTao: 0,
            pureProxyCount: 1,
            proxyCount: 2,
        });
        expect(result).toContain('controls 1 Pure Proxy(s)');
        expect(result).toContain('linked to 2 Proxy relationship(s)');
    });

    it('warns about lending positions, whose TAO is in neither balance', () => {
        const short = { side: 'short' as const, netuid: 66, taoValue: 60, rootBacked: false };
        const describeWith = (lending?: LendingPosition[] | null) =>
            buildMultisigDeleteDescription({ unstakedTao: 0, stakedTao: 0, lending, pureProxyCount: 0 });

        expect(describeWith([short, short])).toContain('2 open lending position(s) worth 120.000000000 TAO');
        expect(describeWith([{ ...short, taoValue: null }])).toContain('1 open lending position(s). They');
        expect(describeWith([{ ...short, taoValue: -5, rootBacked: true }])).toContain(
            '1 open lending position(s). They',
        );
        expect(describeWith(null)).toContain('lending positions could not be read');
        expect(describeWith([])).not.toContain('lending');
        expect(describeWith()).not.toContain('lending');
    });

    it('omits proxy warning when proxyCount is 0 or undefined', () => {
        const withZero = buildMultisigDeleteDescription({
            unstakedTao: 0,
            stakedTao: 0,
            pureProxyCount: 0,
            proxyCount: 0,
        });
        const withUndefined = buildMultisigDeleteDescription({ unstakedTao: 0, stakedTao: 0, pureProxyCount: 0 });
        expect(withZero).not.toContain('Proxy relationship');
        expect(withUndefined).not.toContain('Proxy relationship');
    });
});
