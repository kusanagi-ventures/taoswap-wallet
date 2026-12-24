/**
 * Unit tests for multisig-delete (src/ui/lib/__tests__/multisig-delete.test.ts).
 */
import { describe, it, expect } from 'vitest';
import type { LendingPosition } from '../../../shared/types';
import { buildMultisigDeleteDescription, mayHoldFunds } from '../multisig-delete';

const EMPTY = { available: 0, reserved: 0, staked: 0, rewards: 0, lending: [], pureProxyCount: 0, proxyCount: 0 };

describe('buildMultisigDeleteDescription', () => {
    it('returns balance-only message when only available > 0', () => {
        const result = buildMultisigDeleteDescription({ ...EMPTY, available: 5.5 });
        expect(result).toContain('balance of 5.500000000 TAO');
        expect(result).toContain('Funds will be lost');
        expect(result).not.toContain('staked');
    });

    it('returns staked-only message when only staked > 0', () => {
        const result = buildMultisigDeleteDescription({ ...EMPTY, staked: 3.2 });
        expect(result).toContain('3.200000000 TAO staked');
        expect(result).toContain('Staked funds will be inaccessible');
        expect(result).not.toContain('balance of');
    });

    it('returns combined message when both > 0', () => {
        const result = buildMultisigDeleteDescription({ ...EMPTY, available: 5.5, staked: 3.2 });
        expect(result).toContain('balance of 5.500000000 TAO');
        expect(result).toContain('3.200000000 TAO staked');
        expect(result).toContain('All funds will be inaccessible');
    });

    it('returns default text when both are zero', () => {
        const result = buildMultisigDeleteDescription(EMPTY);
        expect(result).toBe('This will remove the multisig account from your wallet. On-chain data is not affected.');
    });

    it('counts deposits with the balance and root dividends with the stake', () => {
        const result = buildMultisigDeleteDescription({
            ...EMPTY,
            available: 5,
            reserved: 0.5,
            staked: 3,
            rewards: 0.2,
        });
        expect(result).toContain('balance of 5.500000000 TAO and 3.200000000 TAO staked');
    });

    it('says what it could not read, beside what it did', () => {
        const unread = 'Its balance could not be read in full';
        const nothingRead = { available: null, reserved: null, staked: null, rewards: null };
        expect(buildMultisigDeleteDescription({ ...EMPTY, ...nothingRead })).toBe(
            `${unread}: any funds it holds will be inaccessible if removed.`,
        );
        const result = buildMultisigDeleteDescription({ ...EMPTY, available: 5.5, staked: null });
        expect(result).toContain('balance of 5.500000000 TAO');
        expect(result).toContain(unread);
    });

    it('includes pure proxy warning without balance', () => {
        const result = buildMultisigDeleteDescription({ ...EMPTY, pureProxyCount: 2 });
        expect(result).toContain('controls 2 Pure Proxy(s)');
        expect(result).toContain(
            "After removal, you won't be able to sign multisig operations for them. On-chain delegates are not affected.",
        );
    });

    it('includes both balance and pure proxy warning', () => {
        const result = buildMultisigDeleteDescription({ ...EMPTY, available: 1, staked: 2, pureProxyCount: 1 });
        expect(result).toContain('balance of');
        expect(result).toContain('staked');
        expect(result).toContain('controls 1 Pure Proxy(s)');
    });

    it('formats small values correctly', () => {
        const result = buildMultisigDeleteDescription({ ...EMPTY, available: 0.00001 });
        expect(result).toContain('0.000010000 TAO');
        expect(result).toContain('Funds will be lost');
    });

    it('includes proxy relationship warning when proxyCount > 0', () => {
        const result = buildMultisigDeleteDescription({ ...EMPTY, proxyCount: 3 });
        expect(result).toContain('linked to 3 Proxy relationship(s)');
        expect(result).toContain("won't be able to manage them");
    });

    it('includes both pure proxy and proxy warnings', () => {
        const result = buildMultisigDeleteDescription({ ...EMPTY, pureProxyCount: 1, proxyCount: 2 });
        expect(result).toContain('controls 1 Pure Proxy(s)');
        expect(result).toContain('linked to 2 Proxy relationship(s)');
    });

    it('warns about lending positions, whose TAO is in neither balance', () => {
        const short = { side: 'short' as const, netuid: 66, taoValue: 60, rootBacked: false };
        const describeWith = (lending: LendingPosition[] | null) =>
            buildMultisigDeleteDescription({ ...EMPTY, lending });

        expect(describeWith([short, short])).toContain('2 open lending position(s) worth 120.000000000 TAO');
        expect(describeWith([{ ...short, taoValue: null }])).toContain('1 open lending position(s). They');
        expect(describeWith([{ ...short, taoValue: -5, rootBacked: true }])).toContain(
            '1 open lending position(s). They',
        );
        expect(describeWith(null)).toContain('lending positions could not be read');
        expect(describeWith([])).not.toContain('lending');
    });
});

describe('mayHoldFunds', () => {
    it.each(['available', 'reserved', 'staked', 'rewards'] as const)('counts %s, and not knowing it', (part) => {
        expect(mayHoldFunds(EMPTY)).toBe(false);
        expect(mayHoldFunds({ ...EMPTY, [part]: 0.1 })).toBe(true);
        expect(mayHoldFunds({ ...EMPTY, [part]: null })).toBe(true);
    });

    it('counts a lending position, whatever it is worth', () => {
        const short = { side: 'short' as const, netuid: 66, taoValue: null, rootBacked: false };
        expect(mayHoldFunds({ ...EMPTY, lending: [short] })).toBe(true);
        expect(mayHoldFunds({ ...EMPTY, lending: null })).toBe(true);
    });
});
