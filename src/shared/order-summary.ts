import { formatProxyBadge } from '../domain/proxy';
import { ALPHA_SYMBOL, ROOT_SUBNET } from './constants';
import type { TranslatableString } from './translatable';
import { raoToTaoString, truncateMiddle } from './utils';

/** What the screen that an order was approved on showed of it: a window opened since names the order by it. */
export interface OrderSummary {
    /** The words of the action, then what it moves. */
    words: TranslatableString[];
    /** Whom it pays, acts for or empowers, or the call it decides on. */
    party?: string;
}

/** The same order through a proxy, which only announces it when it has a delay. */
export const throughProxy = (summary: OrderSummary, delay = 0): OrderSummary =>
    delay > 0 ? { ...summary, words: ['common:announcement.announcementLabel', ...summary.words] } : summary;

export const inTao = (rao: string | bigint) => `${raoToTaoString(BigInt(rao))} ${ROOT_SUBNET.tokenName}`;

/** A right over an account, after who holds it. */
export const rightOf = (holder: string, proxyType: string, delay: number) =>
    `${truncateMiddle(holder, 8, 6)} · ${formatProxyBadge(proxyType, delay)}`;

export const subnetRoute = (...netuids: number[]) => netuids.map((netuid) => `SN${netuid}`).join(' → ');

/** An amount of stake, which root holds in TAO, then the subnets it goes through. */
export function stakeMoved(rao: string | bigint, ...netuids: number[]): string[] {
    const isRoot = netuids[0] === ROOT_SUBNET.netuid;
    return [isRoot ? inTao(rao) : `${raoToTaoString(BigInt(rao))} ${ALPHA_SYMBOL}`, subnetRoute(...netuids)];
}
