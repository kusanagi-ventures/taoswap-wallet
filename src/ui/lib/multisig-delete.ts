/**
 * Popup client utilities: multisig delete.
 */
import { formatTao } from './format';

export function buildMultisigDeleteDescription(opts: {
    unstakedTao: number | null;
    stakedTao: number | null;
    pureProxyCount: number;
    proxyCount?: number;
}): string {
    const parts: string[] = [];

    const unstaked = opts.unstakedTao ?? 0;
    const staked = opts.stakedTao ?? 0;

    if (unstaked > 0 && staked > 0) {
        parts.push(
            `This multisig has a balance of ${formatTao(unstaked) ?? '0'} TAO and ${formatTao(staked) ?? '0'} TAO staked. All funds will be inaccessible if removed.`,
        );
    } else if (unstaked > 0) {
        parts.push(`This multisig has a balance of ${formatTao(unstaked) ?? '0'} TAO. Funds will be lost if removed.`);
    } else if (staked > 0) {
        parts.push(
            `This multisig has ${formatTao(staked) ?? '0'} TAO staked. Staked funds will be inaccessible if removed.`,
        );
    }

    if (opts.pureProxyCount > 0) {
        parts.push(
            `This account controls ${opts.pureProxyCount} Pure Proxy(s). After removal, you won't be able to sign multisig operations for them. On-chain delegates are not affected.`,
        );
    }

    if (opts.proxyCount && opts.proxyCount > 0) {
        parts.push(
            `This account is linked to ${opts.proxyCount} Proxy relationship(s). After removal, you won't be able to manage them.`,
        );
    }

    if (parts.length === 0) {
        return 'This will remove the multisig account from your wallet. On-chain data is not affected.';
    }

    return parts.join(' ');
}
