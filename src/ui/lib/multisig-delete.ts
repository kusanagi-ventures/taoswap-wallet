/**
 * Popup client utilities: multisig delete.
 */
import { i18n } from '../../i18n/index';
import { lendingValueTao, mayHoldLending } from '../../shared/lending';
import type { LendingPosition } from '../../shared/types';
import { formatTao } from './format';

const sentence = (key: string, values?: Record<string, unknown>): string =>
    i18n.t(`accounts:removeMultisig.${key}`, values);

function describeLending(positions: readonly LendingPosition[] | null): string {
    if (!positions) return sentence('lendingUnread');
    const value = lendingValueTao(positions);
    return value !== null && value > 0
        ? sentence('lendingWorth', { positions: positions.length, value: formatTao(value) })
        : sentence('lending', { positions: positions.length });
}

export function buildMultisigDeleteDescription(opts: {
    unstakedTao: number | null;
    stakedTao: number | null;
    /** Null when they could not be read, left out when nothing asked for them. */
    lending?: readonly LendingPosition[] | null;
    pureProxyCount: number;
    proxyCount?: number;
}): string {
    const parts: string[] = [];

    const unstaked = opts.unstakedTao ?? 0;
    const staked = opts.stakedTao ?? 0;

    if (unstaked > 0 && staked > 0) {
        parts.push(sentence('freeAndStaked', { free: formatTao(unstaked) ?? '0', staked: formatTao(staked) ?? '0' }));
    } else if (unstaked > 0) {
        parts.push(sentence('free', { free: formatTao(unstaked) ?? '0' }));
    } else if (staked > 0) {
        parts.push(sentence('staked', { staked: formatTao(staked) ?? '0' }));
    }

    if (mayHoldLending(opts.lending)) parts.push(describeLending(opts.lending ?? null));

    if (opts.pureProxyCount > 0) parts.push(sentence('pureProxies', { proxies: opts.pureProxyCount }));
    if (opts.proxyCount && opts.proxyCount > 0) parts.push(sentence('proxies', { proxies: opts.proxyCount }));

    return parts.length === 0 ? sentence('nothing') : parts.join(' ');
}
