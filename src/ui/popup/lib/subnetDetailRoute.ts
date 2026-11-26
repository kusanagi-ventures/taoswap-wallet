/**
 * Deep-link contract for the subnet detail screen: `?screen=subnet-detail&netuid=<n>`.
 *
 * The screen normally receives everything it needs from Discover through an in-memory signal.
 * A link opened from outside has only the subnet number, so this fills the rest with what the
 * background is willing to resolve on its own.
 */
import { DEFAULT_SUBNET_PRICE_PERIOD } from '../../../shared/subnet-discover';
import type { SubnetDetailPrefill } from '../../lib/store';

export const SUBNET_DETAIL_SCREEN_PARAM = 'subnet-detail';
export const SUBNET_DETAIL_NETUID_PARAM = 'netuid';

/** Digits only: rejects negatives, decimals, exponent and hex forms before they reach the chain. */
const NETUID_PATTERN = /^\d+$/;

/**
 * Read a subnet detail deep link. Returns null when the link targets another screen or carries no
 * usable subnet number, which leaves the screen in its "nothing selected" state.
 */
export function parseSubnetDetailRouteParams(search: string): SubnetDetailPrefill | null {
    const params = new URLSearchParams(search);
    // Without this guard a stray `netuid` on any other deep link would feed this screen.
    if (params.get('screen') !== SUBNET_DETAIL_SCREEN_PARAM) return null;

    const raw = params.get(SUBNET_DETAIL_NETUID_PARAM)?.trim();
    if (!raw || !NETUID_PATTERN.test(raw)) return null;

    const netuid = Number(raw);
    if (!Number.isSafeInteger(netuid)) return null;

    return {
        netuid,
        priceTao: null,
        selectedChangePeriod: DEFAULT_SUBNET_PRICE_PERIOD,
        selectedChangePct: null,
        emissionPct: null,
    };
}
