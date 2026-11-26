import { raoToTaoString } from '../../../../shared/utils';
import { parseRao } from '../../../../shared/subnet-discover';
import type { StakingOperation } from './stakeSides';

export type StakeReviewOperation = StakingOperation;

export interface StakeReviewEndpoint {
    label: string;
    address?: string;
    detail?: string;
    logoUrl: string;
    tokenSymbol: string;
}

export interface StakeReviewAmount {
    label: string;
    amountRao?: string | null;
    tokenSymbol?: string;
    loading?: boolean;
}

export interface StakeReviewSummaryLabels {
    route: string;
    noValue: string;
}

export interface StakeReviewSummaryInput {
    operation: StakeReviewOperation;
    source: StakeReviewEndpoint;
    destination: StakeReviewEndpoint;
    paying?: StakeReviewAmount;
    selling?: StakeReviewAmount;
    buying?: StakeReviewAmount;
    labels: StakeReviewSummaryLabels;
}

export interface StakeReviewSummaryRow {
    label: string;
    value: string;
    loading?: boolean;
}

export interface StakeReviewSummary {
    route: {
        label: string;
        source: StakeReviewEndpoint;
        destination: StakeReviewEndpoint;
        sourceAmount?: StakeReviewSummaryRow;
        destinationAmount?: StakeReviewSummaryRow;
    };
}

interface StakeReviewDestinationLabelInput {
    destinationHotkey: string;
    destinationValidatorDisplayName: string;
    destinationSubnetName: string;
    fallbackAddressLabel: string;
}

export function resolveStakeReviewDestinationLabel(input: StakeReviewDestinationLabelInput): string {
    if (!input.destinationHotkey.trim()) return input.destinationSubnetName;
    return input.destinationValidatorDisplayName || input.fallbackAddressLabel;
}

export function formatReviewAmount(
    amountRao: string | null | undefined,
    tokenSymbol: string | undefined,
    fallback: string,
) {
    if (!amountRao || !tokenSymbol) return fallback;
    const parsedAmount = parseRao(amountRao);
    if (parsedAmount === null) return fallback;
    return `${raoToTaoString(parsedAmount)} ${tokenSymbol}`;
}

function amountRow(amount: StakeReviewAmount | undefined, fallback: string): StakeReviewSummaryRow | null {
    if (!amount) return null;
    const row: StakeReviewSummaryRow = {
        label: amount.label,
        value: formatReviewAmount(amount.amountRao, amount.tokenSymbol, fallback),
    };
    if (amount.loading !== undefined) row.loading = amount.loading;
    return row;
}

export function buildStakeReviewSummary(input: StakeReviewSummaryInput): StakeReviewSummary {
    const sourceAmount = amountRow(input.paying ?? input.selling, input.labels.noValue) ?? undefined;
    const destinationAmount = amountRow(input.buying, input.labels.noValue) ?? undefined;

    return {
        route: {
            label: input.labels.route,
            source: input.source,
            destination: input.destination,
            sourceAmount,
            destinationAmount,
        },
    };
}
