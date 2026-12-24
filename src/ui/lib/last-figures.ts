import type { AccountHoldings, PortfolioAccountEntry } from '../../shared/types';

/** How long a figure a poll could not read again still passes for the current one. */
const KEEP_FIGURE_MS = 5 * 60_000;

interface Reading<T> {
    accounts: T[];
    fetchedAt: number;
}

/** Each account as just read, what this read missed keeping its last figure; dated by the oldest figure it shows. */
export function keepLastFigures<T extends PortfolioAccountEntry>(
    read: Reading<T>,
    last: Reading<T> | null,
): Reading<T> {
    if (!last || read.fetchedAt - last.fetchedAt > KEEP_FIGURE_MS) return read;
    let kept = false;
    const accounts = read.accounts.map((account) => {
        const before = last.accounts.find(({ address }) => address === account.address);
        if (!before) return account;
        const figure = <K extends keyof AccountHoldings>(part: K): T[K] => {
            if (account[part] !== null || before[part] === null) return account[part];
            kept = true;
            return before[part];
        };
        return {
            ...account,
            available: figure('available'),
            reserved: figure('reserved'),
            staked: figure('staked'),
            rewards: figure('rewards'),
            lending: figure('lending'),
        };
    });
    return { accounts, fetchedAt: kept ? last.fetchedAt : read.fetchedAt };
}
