/**
 * Popup client utilities: how a claim of root dividends is signed, and whether it is worth its fee.
 */
import type {
    StakingAccountCandidate,
    StakingExecutionModel,
    StakingProxyRoute,
} from '../../domain/staking-proxy-routes';
import { i18n } from '../../i18n';
import { RAO_PER_TAO } from '../../shared/constants';
import type { EstimateStakeFeeResult } from '../../shared/messages';
import { isPureProxy, isWatchOnly, type RootClaim } from '../../shared/types';
import { formatAmount } from './format';

type MultisigRedirect = Extract<StakingAccountCandidate, { status: 'multisig_redirect' }>;

export type ClaimWay =
    | { kind: 'direct' }
    | { kind: 'proxy'; routes: StakingProxyRoute[] }
    | { kind: 'multisig'; multisigAddress: string; redirectKind: MultisigRedirect['redirectKind'] }
    | { kind: 'none'; reason: string };

/** The account signs by itself, else through a proxy that this wallet signs for, else with its multisig. */
export function claimWay(model: StakingExecutionModel): ClaimWay {
    if (model.directExecution.available) return { kind: 'direct' };
    const routes = model.proxyExecution.routes.filter((route) => route.canExecute).sort((a, b) => a.rank - b.rank);
    if (routes.length > 0) return { kind: 'proxy', routes };
    const candidate = model.accountCandidates.find(({ account }) => account.address === model.selectedAccountAddress);
    if (candidate?.status === 'multisig_redirect' || candidate?.status === 'multisig_proxy_choice') {
        return {
            kind: 'multisig',
            multisigAddress: candidate.multisigAddress,
            redirectKind: candidate.status === 'multisig_redirect' ? candidate.redirectKind : 'direct_multisig',
        };
    }
    return {
        kind: 'none',
        reason:
            candidate && isPureProxy(candidate.account)
                ? 'common:execution.pureProxyControllerMissing'
                : candidate && isWatchOnly(candidate.account)
                  ? 'common:execution.watchOnlyCannotSign'
                  : 'common:execution.accountCannotSign',
    };
}

/** What a claim costs in all, with its later execution when a proxy announces it. */
export function claimCost({ estimatedFeeRao, executionFeeRao = '0' }: EstimateStakeFeeResult): bigint {
    return BigInt(estimatedFeeRao) + BigInt(executionFeeRao);
}

/** A claim that takes nothing is not offered, one that costs more than it pays is only said to. */
export function claimVerdict({ claimableRao }: RootClaim, costRao: bigint | null): 'pays' | 'costsMore' | 'tooLittle' {
    if (claimableRao === '0') return 'tooLittle';
    return costRao !== null && BigInt(claimableRao) <= costRao ? 'costsMore' : 'pays';
}

/** What a claim gives up, said before it is signed or proposed. */
export function claimNotes({ forfeitedRao }: RootClaim): string[] {
    const left = Number(forfeitedRao) / Number(RAO_PER_TAO);
    // Under that, four decimals would say zero.
    const leaves = left >= 0.00005 ? [i18n.t('staking:claim.leaves', { amount: formatAmount(left, 4) })] : [];
    return [i18n.t('staking:claim.sellsAll'), ...leaves];
}
