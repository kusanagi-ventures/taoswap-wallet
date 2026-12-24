/**
 * Popup client utilities: multisig delete.
 */
import { i18n } from '../../i18n/index';
import { lendingValueTao, mayHoldLending } from '../../shared/lending';
import type { AccountHoldings, LendingPosition } from '../../shared/types';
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

/** Whether removing its account may put funds out of reach: it holds some, or may, some part being unread. */
export function mayHoldFunds({ available, reserved, staked, rewards, lending }: AccountHoldings): boolean {
    return [available, reserved, staked, rewards].some((tao) => tao === null || tao > 0) || mayHoldLending(lending);
}

export function buildMultisigDeleteDescription({
    available,
    reserved,
    staked,
    rewards,
    lending,
    pureProxyCount,
    proxyCount,
}: AccountHoldings & { pureProxyCount: number; proxyCount: number }): string {
    const parts: string[] = [];
    const inWallet = (available ?? 0) + (reserved ?? 0);
    const inStake = (staked ?? 0) + (rewards ?? 0);
    const free = formatTao(inWallet) ?? '0';
    const stake = formatTao(inStake) ?? '0';

    if (inWallet > 0 && inStake > 0) parts.push(sentence('freeAndStaked', { free, staked: stake }));
    else if (inWallet > 0) parts.push(sentence('free', { free }));
    else if (inStake > 0) parts.push(sentence('staked', { staked: stake }));
    if ([available, reserved, staked, rewards].includes(null)) parts.push(sentence('balanceUnread'));

    if (mayHoldLending(lending)) parts.push(describeLending(lending));

    if (pureProxyCount > 0) parts.push(sentence('pureProxies', { proxies: pureProxyCount }));
    if (proxyCount > 0) parts.push(sentence('proxies', { proxies: proxyCount }));

    return parts.length === 0 ? sentence('nothing') : parts.join(' ');
}
