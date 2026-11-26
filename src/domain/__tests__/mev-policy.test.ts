import { describe, expect, it } from 'vitest';
import { ROOT_SUBNET } from '../../shared/constants';
import { isEffectiveMevShield, resolveMevAvailability } from '../mev-policy';
import type { StakingRoute } from '../../shared/staking-transaction-routes';

describe('resolveMevAvailability', () => {
    it('returns unavailable when selectedNetuid is null', () => {
        expect(resolveMevAvailability({ operation: 'stake', selectedNetuid: null })).toEqual({
            available: false,
            reason: 'no_subnet',
        });
    });

    it('returns unavailable for root stake', () => {
        expect(resolveMevAvailability({ operation: 'stake', selectedNetuid: ROOT_SUBNET.netuid })).toEqual({
            available: false,
            reason: 'root_subnet',
        });
    });

    it('returns available for non-root stake', () => {
        expect(resolveMevAvailability({ operation: 'stake', selectedNetuid: 1 })).toEqual({
            available: true,
        });
    });

    it('returns unavailable for root unstake', () => {
        expect(resolveMevAvailability({ operation: 'unstake', selectedNetuid: ROOT_SUBNET.netuid })).toEqual({
            available: false,
            reason: 'root_subnet',
        });
    });

    it('returns available for non-root unstake', () => {
        expect(resolveMevAvailability({ operation: 'unstake', selectedNetuid: 3 })).toEqual({
            available: true,
        });
    });

    it('returns unavailable for same-subnet swap (hotkey change)', () => {
        const route: StakingRoute = {
            operation: 'swap',
            selectedNetuid: 1,
            destinationNetuid: 1,
        };
        expect(resolveMevAvailability(route)).toEqual({ available: false, reason: 'same_subnet_move' });
    });

    it('returns available for cross-subnet swap including root leg', () => {
        expect(resolveMevAvailability({ operation: 'swap', selectedNetuid: 0, destinationNetuid: 1 })).toEqual({
            available: true,
        });
        expect(resolveMevAvailability({ operation: 'swap', selectedNetuid: 1, destinationNetuid: 2 })).toEqual({
            available: true,
        });
    });
});

describe('isEffectiveMevShield', () => {
    it('returns false when MEV preference is off on a priced route', () => {
        expect(isEffectiveMevShield(false, { operation: 'stake', selectedNetuid: 1 })).toBe(false);
    });

    it('returns false on root stake when MEV preference is on', () => {
        expect(isEffectiveMevShield(true, { operation: 'stake', selectedNetuid: ROOT_SUBNET.netuid })).toBe(false);
    });

    it('returns true on priced subnet stake when MEV preference is on', () => {
        expect(isEffectiveMevShield(true, { operation: 'stake', selectedNetuid: 1 })).toBe(true);
    });

    it('returns false on same-subnet swap when MEV preference is on', () => {
        expect(isEffectiveMevShield(true, { operation: 'swap', selectedNetuid: 5, destinationNetuid: 5 })).toBe(false);
    });

    it('returns true on cross-subnet swap when MEV preference is on', () => {
        expect(isEffectiveMevShield(true, { operation: 'swap', selectedNetuid: 1, destinationNetuid: 2 })).toBe(true);
    });

    it('returns false when no subnet is selected', () => {
        expect(isEffectiveMevShield(true, { operation: 'stake', selectedNetuid: null })).toBe(false);
    });
});
