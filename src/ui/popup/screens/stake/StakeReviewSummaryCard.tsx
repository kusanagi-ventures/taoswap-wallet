import { TruncatedAddress } from '../../../components/TruncatedAddress';
import { BalanceSpinner } from '../../../components/BalanceSpinner';
import { ArrowDownIcon } from '../../../components/icons';
import { SubnetIcon } from '../../../components/SubnetIcon';
import type { StakeReviewSummary } from './stakeReviewSummary';

interface StakeReviewSummaryCardProps {
    summary: StakeReviewSummary;
}

export function StakeReviewSummaryCard({ summary }: StakeReviewSummaryCardProps) {
    return (
        <div class="stake-review-card">
            <div class="stake-review-card__route" aria-label={summary.route.label}>
                <div class="stake-review-card__route-node">
                    <SubnetIcon logoUrl={summary.route.source.logoUrl} tokenSymbol={summary.route.source.tokenSymbol} />
                    <div class="stake-review-card__endpoint">
                        <div class="stake-review-card__endpoint-label">{summary.route.source.label}</div>
                        {summary.route.source.address && (
                            <TruncatedAddress
                                address={summary.route.source.address}
                                class="stake-review-card__endpoint-detail u-role-address"
                            />
                        )}
                        {summary.route.source.detail && (
                            <div class="stake-review-card__endpoint-detail">{summary.route.source.detail}</div>
                        )}
                    </div>
                    {summary.route.sourceAmount && <RouteAmount row={summary.route.sourceAmount} />}
                </div>
                <div class="stake-review-card__route-arrow" aria-hidden="true">
                    <ArrowDownIcon size={16} />
                </div>
                <div class="stake-review-card__route-node">
                    <SubnetIcon
                        logoUrl={summary.route.destination.logoUrl}
                        tokenSymbol={summary.route.destination.tokenSymbol}
                    />
                    <div class="stake-review-card__endpoint">
                        <div class="stake-review-card__endpoint-label">{summary.route.destination.label}</div>
                        {summary.route.destination.address && (
                            <TruncatedAddress
                                address={summary.route.destination.address}
                                class="stake-review-card__endpoint-detail u-role-address"
                            />
                        )}
                        {summary.route.destination.detail && (
                            <div class="stake-review-card__endpoint-detail">{summary.route.destination.detail}</div>
                        )}
                    </div>
                    {summary.route.destinationAmount && <RouteAmount row={summary.route.destinationAmount} />}
                </div>
            </div>
        </div>
    );
}

function RouteAmount({ row }: { row: { label: string; value: string; loading?: boolean } }) {
    return (
        <div class="stake-review-card__route-amount">
            <div class="stake-review-card__route-amount-label">{row.label}</div>
            <div class="stake-review-card__route-amount-value">
                {row.loading ? (
                    <>
                        <BalanceSpinner /> {row.value}
                    </>
                ) : (
                    row.value
                )}
            </div>
        </div>
    );
}
