import type { PortfolioSummary } from '../../shared/types';
import { raoToTaoString } from '../../shared/utils';
import { formatTao } from './format';

/** Fixed product term — not translated. */
const TAO_SUFFIX = ' TAO';

export function formatBalanceMetricFromRao(balanceRao: string | null | undefined): string | null {
    if (balanceRao === null || balanceRao === undefined) return null;
    return `${raoToTaoString(BigInt(balanceRao))}${TAO_SUFFIX}`;
}

export function formatStakedMetricFromPortfolio(
    portfolio: PortfolioSummary | null,
    accountAddress: string,
): string | null {
    if (portfolio?.address !== accountAddress || portfolio.stakedTao == null) return null;
    return `${formatTao(portfolio.stakedTao) ?? '0'}${TAO_SUFFIX}`;
}
