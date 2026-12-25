// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import { initLanguage } from '../../../../../i18n';
import type { VaultAccountPublicInfo } from '../../../../../shared/types';

beforeAll(async () => {
    await initLanguage();
});
import { buildStakingFeeContext } from '../stake-fee-context';
import { mapStakingConfirmFeeBreakdownLines, mapStakingFeeLines } from '../mapStakingFeeLines';
import {
    buildStakeReviewSummary,
    formatReviewAmount,
    resolveStakeReviewDestinationLabel,
    type StakeReviewSummaryInput,
} from '../stakeReviewSummary';
import {
    buildOperationDetailsRelayItem,
    buildStakingConfirmDetailsViewModel,
    resolveStakingConfirmRoutePresentation,
} from '../stakingConfirmDetails';
import type { StakingProxyRoute } from '../../../../../domain/staking-proxy-routes';
import type { FeeLineItem } from '../../../../components/FeeBreakdown';

const ROMAN = '5GTZtWVdKjQjBhVfHCksMi3gHnbJNEvsNmR3JnDpkuX9NjnX';
const DELEGATE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const RELAY = '5Relay';

const ACCOUNTS: VaultAccountPublicInfo[] = [
    {
        id: 'roman',
        label: 'Roman',
        address: ROMAN,
        createdAt: '2024-01-01T00:00:00.000Z',
        signer: { kind: 'software' },
    },
    {
        id: 'delegate',
        label: 'Delegate',
        address: DELEGATE,
        createdAt: '2024-01-01T00:00:00.000Z',
        signer: { kind: 'software' },
    },
    {
        id: 'relay',
        label: 'Relay',
        address: RELAY,
        createdAt: '2024-01-01T00:00:00.000Z',
        signer: { kind: 'software' },
    },
];

const REVIEW_LABELS: StakeReviewSummaryInput['labels'] = {
    route: 'Route',
    noValue: '--',
};

const REVIEW_INPUT: StakeReviewSummaryInput = {
    operation: 'stake',
    source: { label: 'Root subnet', detail: 'SN0', logoUrl: '', tokenSymbol: 'τ' },
    destination: { label: 'Apex', detail: 'SN1', logoUrl: 'apex.png', tokenSymbol: 'α' },
    paying: { label: 'Paying', amountRao: '458402009', tokenSymbol: 'TAO' },
    buying: { label: 'Buying', amountRao: '5000000000', tokenSymbol: 'α' },
    labels: REVIEW_LABELS,
};

function romanRoute(): StakingProxyRoute {
    return {
        id: 'roman-route',
        relationshipId: 'rel-1',
        kind: 'real_delegate',
        stakingAccountAddress: ROMAN,
        stakingAccountLabel: 'Roman',
        executionSignerAddress: DELEGATE,
        executionSignerLabel: 'Delegate',
        onBehalfOfAddress: ROMAN,
        onBehalfOfLabel: 'Roman',
        signingAsAddress: DELEGATE,
        signingAsLabel: 'Delegate',
        primaryAddress: DELEGATE,
        primaryLabel: 'Delegate',
        displayAddress: DELEGATE,
        displayLabel: 'Delegate',
        summaryLabel: 'Delegate',
        proxyFor: { realAddress: ROMAN, proxyType: 'Staking', delay: 0 },
        proxyType: 'Staking',
        delay: 0,
        realPaysFee: true,
        badgeText: 'Staking',
        badgeVariant: 'proxy',
        tooltip: '',
        rank: 1,
        canExecute: true,
    };
}

describe('staking confirm compact review model', () => {
    it('formats RAO amounts with token symbols', () => {
        expect(formatReviewAmount('1234500000', 'TAO', '--')).toBe('1.2345 TAO');
    });

    it('returns fallback for invalid amount input', () => {
        expect(formatReviewAmount('not-a-number', 'TAO', '--')).toBe('--');
    });

    it('builds buy summary rows from destination and buying', () => {
        const summary = buildStakeReviewSummary(REVIEW_INPUT);

        expect(summary.route).toEqual({
            label: 'Route',
            source: { label: 'Root subnet', detail: 'SN0', logoUrl: '', tokenSymbol: 'τ' },
            destination: { label: 'Apex', detail: 'SN1', logoUrl: 'apex.png', tokenSymbol: 'α' },
            sourceAmount: { label: 'Paying', value: '0.458402009 TAO' },
            destinationAmount: { label: 'Buying', value: '5 α' },
        });
    });

    it('builds sell summary with selling, buying and selected source', () => {
        const summary = buildStakeReviewSummary({
            ...REVIEW_INPUT,
            operation: 'unstake',
            paying: undefined,
            source: { label: 'gre...validator', detail: 'SN58', logoUrl: 'gre.png', tokenSymbol: 'ξ' },
            destination: { label: 'Root subnet', detail: 'SN0', logoUrl: '', tokenSymbol: 'τ' },
            selling: { label: 'Selling', amountRao: '23000000000', tokenSymbol: 'ξ' },
            buying: { label: 'Buying', amountRao: '5400000', tokenSymbol: 'TAO' },
        });

        expect(summary.route.source.label).toBe('gre...validator');
        expect(summary.route.sourceAmount).toEqual({ label: 'Selling', value: '23 ξ' });
        expect(summary.route.destinationAmount).toEqual({ label: 'Buying', value: '0.0054 TAO' });
    });

    it('keeps all-position scope out of source route detail', () => {
        const summary = buildStakeReviewSummary({
            ...REVIEW_INPUT,
            operation: 'swap',
            source: { label: 'gre...validator', detail: 'SN58', logoUrl: 'gre.png', tokenSymbol: 'ξ' },
            destination: { label: 'Apex', detail: 'SN1', logoUrl: 'apex.png', tokenSymbol: 'α' },
            selling: { label: 'Selling', amountRao: '279000000000', tokenSymbol: 'ξ' },
            buying: { label: 'Buying', amountRao: '635000000000', tokenSymbol: 'α' },
        });

        expect(summary.route.source.detail).toBe('SN58');
    });

    it('shows Kusanagi as the destination validator instead of the destination subnet', () => {
        expect(
            resolveStakeReviewDestinationLabel({
                destinationHotkey: '5TaoApp',
                destinationValidatorDisplayName: 'Kusanagi',
                destinationSubnetName: 'Root subnet',
                fallbackAddressLabel: '5Tao...App',
            }),
        ).toBe('Kusanagi');
    });

    it('falls back to the destination subnet only when no destination hotkey exists', () => {
        expect(
            resolveStakeReviewDestinationLabel({
                destinationHotkey: '   ',
                destinationValidatorDisplayName: '',
                destinationSubnetName: 'Root subnet',
                fallbackAddressLabel: '',
            }),
        ).toBe('Root subnet');
    });

    it('uses the address fallback for an unnamed destination validator', () => {
        expect(
            resolveStakeReviewDestinationLabel({
                destinationHotkey: '5Destination',
                destinationValidatorDisplayName: '',
                destinationSubnetName: 'Root subnet',
                fallbackAddressLabel: '5Dest...tion',
            }),
        ).toBe('5Dest...tion');
    });
});

describe('staking confirm compact details model', () => {
    it.each([
        {
            name: 'Root stake',
            route: { operation: 'stake' as const, selectedNetuid: 0 },
            expected: { chainCall: 'addStake', showPricing: false, showAllowPartial: false, allowPartial: false },
        },
        {
            name: 'Root unstake',
            route: { operation: 'unstake' as const, selectedNetuid: 0 },
            expected: { chainCall: 'removeStake', showPricing: false, showAllowPartial: false, allowPartial: false },
        },
        {
            name: 'move to another subnet',
            route: {
                operation: 'swap' as const,
                selectedNetuid: 1,
                destinationNetuid: 2,
                usesMoveStake: true,
            },
            expected: { chainCall: 'moveStakeLimit', showPricing: true, showAllowPartial: true, allowPartial: true },
        },
        {
            name: 'move within a subnet',
            route: {
                operation: 'swap' as const,
                selectedNetuid: 1,
                destinationNetuid: 1,
                usesMoveStake: true,
            },
            expected: { chainCall: 'moveStake', showPricing: false, showAllowPartial: false, allowPartial: false },
        },
        {
            name: 'full-position unstake',
            route: { operation: 'unstake' as const, selectedNetuid: 1, unstakeAll: true },
            expected: {
                chainCall: 'removeStakeFullLimit',
                showPricing: true,
                showAllowPartial: false,
                allowPartial: false,
            },
        },
        {
            name: 'cross-subnet swap',
            route: { operation: 'swap' as const, selectedNetuid: 1, destinationNetuid: 2 },
            expected: { chainCall: 'swapStakeLimit', showPricing: true, showAllowPartial: true, allowPartial: true },
        },
    ])('derives $name Confirm fields from the actual chain route', ({ route, expected }) => {
        expect(resolveStakingConfirmRoutePresentation(route, true)).toEqual(expected);
    });

    it('keeps grouped user-facing details and drops empty groups', () => {
        const groups = buildStakingConfirmDetailsViewModel({
            groups: [
                {
                    title: 'Accounts',
                    items: [{ label: 'Signer', value: 'Roman', copyValue: '5abc' }],
                },
                {
                    title: 'Route',
                    items: [{ label: 'Source positions', value: 'All positions (2 positions)' }],
                },
                { title: 'Empty', items: [] },
            ],
        });

        expect(groups).toHaveLength(2);
        expect(groups[0].title).toBe('Accounts');
        expect(groups[0].items[0]).toEqual({ label: 'Signer', value: 'Roman', copyValue: '5abc' });
        expect(groups[1].title).toBe('Route');
        expect(groups[1].items[0]).toEqual({ label: 'Source positions', value: 'All positions (2 positions)' });
    });

    it('shows personal relay account label with copyable address in operation details', () => {
        expect(
            buildOperationDetailsRelayItem({
                label: 'Relay',
                relayValue: 'Personal (5Relay)',
                effectiveRelayActive: true,
                relayMode: 'personal',
                relayAccountDetail: { label: 'Relay Account', address: RELAY },
            }),
        ).toEqual({
            label: 'Relay',
            value: 'Relay Account',
            copyValue: RELAY,
        });
    });

    it('keeps non-personal relay display value without copy action in operation details', () => {
        expect(
            buildOperationDetailsRelayItem({
                label: 'Relay',
                relayValue: 'External relay',
                effectiveRelayActive: true,
                relayMode: 'external',
                relayAccountDetail: { label: 'Relay Account', address: RELAY },
            }),
        ).toEqual({
            label: 'Relay',
            value: 'External relay',
        });
    });
});

describe('mapStakingFeeLines confirm Roman case', () => {
    it('maps proxy + personal relay state — relay blocked, delegate pays shield', () => {
        const ctx = buildStakingFeeContext(
            {
                state: {
                    source: { kind: 'freeTao' as const },
                    dest: { kind: 'netuid' as const, netuid: 1 },
                    entryIntent: 'stake' as const,
                    mevShield: true,
                    relayEnabled: true,
                    relayMode: 'personal',
                    compensateRelayFee: false,
                    personalRelayAddress: RELAY,
                    feeStr: '100000',
                    wrapperFeeStr: '50000',
                },
                stakingAccountAddress: ROMAN,
                executionSignerAddress: DELEGATE,
                selectedExecutionRoute: romanRoute(),
                alphaFeeAvailable: false,
                data: { innerFeeEstimateRao: null, wrapperFeeEstimateRao: null },
                confirmAmountRao: '1000000000',
            },
            'confirm',
        );

        const lines = mapStakingFeeLines(ctx, ACCOUNTS);

        const network = lines.find((l) => l.type === 'fee' && l.label === 'Network fee');
        const shield = lines.find((l) => l.label === 'MEV shield fee');
        expect(network?.paidBy?.label).toBe('Roman');
        expect(shield?.paidBy?.label).toBe('Delegate');
        expect(shield?.excludeFromTotal).toBeFalsy();
        expect(lines.some((l) => l.label === 'Personal relay fee')).toBe(false);
    });

    it('delayed proxy uses announce network fee description', () => {
        const delayedRoute = romanRoute();
        delayedRoute.delay = 5;
        delayedRoute.proxyFor = { ...delayedRoute.proxyFor, delay: 5 };

        const ctx = buildStakingFeeContext(
            {
                state: {
                    source: { kind: 'freeTao' as const },
                    dest: { kind: 'netuid' as const, netuid: 1 },
                    entryIntent: 'stake' as const,
                    mevShield: false,
                    relayEnabled: false,
                    relayMode: 'personal',
                    compensateRelayFee: false,
                    personalRelayAddress: undefined,
                    feeStr: '100000',
                    wrapperFeeStr: '',
                },
                stakingAccountAddress: ROMAN,
                executionSignerAddress: DELEGATE,
                selectedExecutionRoute: delayedRoute,
                alphaFeeAvailable: false,
                data: { innerFeeEstimateRao: null, wrapperFeeEstimateRao: null },
                confirmAmountRao: '1000000000',
            },
            'confirm',
        );

        const lines = mapStakingFeeLines(ctx, ACCOUNTS);
        const network = lines.find((l) => l.type === 'fee' && l.label === 'Network fee');
        expect(network?.paidBy?.description).toBe('Network fee for the proxy announcement transaction');
    });

    it('keeps amount in full details lines but removes it from the visible confirm fee breakdown', () => {
        const ctx = buildStakingFeeContext(
            {
                state: {
                    source: { kind: 'freeTao' as const },
                    dest: { kind: 'netuid' as const, netuid: 1 },
                    entryIntent: 'stake' as const,
                    mevShield: false,
                    relayEnabled: false,
                    relayMode: 'personal',
                    compensateRelayFee: false,
                    personalRelayAddress: undefined,
                    feeStr: '100000',
                    wrapperFeeStr: '',
                },
                stakingAccountAddress: ROMAN,
                executionSignerAddress: ROMAN,
                selectedExecutionRoute: undefined,
                alphaFeeAvailable: false,
                data: { innerFeeEstimateRao: null, wrapperFeeEstimateRao: null },
                confirmAmountRao: '1000000000',
            },
            'confirm',
        );

        const fullLines = mapStakingFeeLines(ctx, ACCOUNTS);
        const feeBreakdownLines = mapStakingConfirmFeeBreakdownLines(ctx, ACCOUNTS);

        expect(fullLines.some((line) => line.label === 'Amount')).toBe(true);
        expect(feeBreakdownLines.some((line) => line.label === 'Amount')).toBe(false);
        expect(feeBreakdownLines.some((line) => line.label === 'Network fee')).toBe(true);
    });
});

/**
 * Reproduces the inline logic from StakeConfirmStep:
 *   viaProxy && executionSignerAccount != null &&
 *   confirmFeeItems.some(item => item.paidBy?.address === executionSignerAddress)
 */
function shouldShowHeader(viaProxy: boolean, executionSignerAddress: string | null, items: FeeLineItem[]): boolean {
    return (
        viaProxy &&
        executionSignerAddress != null &&
        items.some((item) => item.paidBy?.address === executionSignerAddress)
    );
}

describe('showFeePayerBalanceHeader (inline check)', () => {
    const baseSnapshot = {
        state: {
            source: { kind: 'netuid' as const, netuid: 1 },
            dest: { kind: 'freeTao' as const },
            entryIntent: 'unstake' as const,
            mevShield: false,
            relayEnabled: false,
            relayMode: 'personal' as const,
            compensateRelayFee: false,
            personalRelayAddress: undefined,
            feeStr: '100000',
            wrapperFeeStr: '',
        },
        stakingAccountAddress: ROMAN,
        executionSignerAddress: DELEGATE,
        alphaFeeAvailable: false,
        data: { innerFeeEstimateRao: null, wrapperFeeEstimateRao: null },
    };

    it('false for direct staking — executionSigner === stakingAccount, viaProxy false', () => {
        const ctx = buildStakingFeeContext(
            {
                ...baseSnapshot,
                stakingAccountAddress: ROMAN,
                executionSignerAddress: ROMAN,
                selectedExecutionRoute: undefined,
            },
            'confirm',
        );
        const items = mapStakingFeeLines(ctx, ACCOUNTS);
        expect(shouldShowHeader(false, ROMAN, items)).toBe(false);
    });

    it('false when proxy realPaysFee + no MEV — delegate does not pay any fee', () => {
        const route = romanRoute();
        const ctx = buildStakingFeeContext({ ...baseSnapshot, selectedExecutionRoute: route }, 'confirm');
        const items = mapStakingFeeLines(ctx, ACCOUNTS);

        const delegatePaysSomeFee = items.some((item) => item.paidBy?.address === DELEGATE);
        expect(delegatePaysSomeFee).toBe(false);
        expect(shouldShowHeader(true, DELEGATE, items)).toBe(false);
    });

    it('true when proxy !realPaysFee — delegate pays network fee', () => {
        const route = romanRoute();
        route.realPaysFee = false;
        const ctx = buildStakingFeeContext({ ...baseSnapshot, selectedExecutionRoute: route }, 'confirm');
        const items = mapStakingFeeLines(ctx, ACCOUNTS);

        const delegatePaysSomeFee = items.some((item) => item.paidBy?.address === DELEGATE);
        expect(delegatePaysSomeFee).toBe(true);
        expect(shouldShowHeader(true, DELEGATE, items)).toBe(true);
    });

    it('true for delayed proxy — announce charges delegate', () => {
        const route = romanRoute();
        route.delay = 5;
        route.proxyFor = { ...route.proxyFor, delay: 5 };
        const ctx = buildStakingFeeContext({ ...baseSnapshot, selectedExecutionRoute: route }, 'confirm');
        const items = mapStakingFeeLines(ctx, ACCOUNTS);

        expect(items.some((item) => item.paidBy?.address === DELEGATE)).toBe(true);
        expect(shouldShowHeader(true, DELEGATE, items)).toBe(true);
    });

    it('proxy !realPaysFee + personal relay state — relay blocked, delegate pays both', () => {
        const route = romanRoute();
        route.realPaysFee = false;
        const ctx = buildStakingFeeContext(
            {
                ...baseSnapshot,
                state: {
                    ...baseSnapshot.state,
                    mevShield: true,
                    relayEnabled: true,
                    relayMode: 'personal',
                    personalRelayAddress: RELAY,
                    wrapperFeeStr: '50000',
                },
                selectedExecutionRoute: route,
            },
            'confirm',
        );
        const items = mapStakingFeeLines(ctx, ACCOUNTS);

        const networkFee = items.find((item) => item.label === 'Network fee');
        expect(networkFee?.paidBy?.address).toBe(DELEGATE);
        const shieldFee = items.find((item) => item.label === 'MEV shield fee');
        expect(shieldFee?.paidBy?.address).toBe(DELEGATE);
        expect(shouldShowHeader(true, DELEGATE, items)).toBe(true);
    });

    it('true for proxy + mevShield no relay — delegate pays wrapper fee', () => {
        const route = romanRoute();
        const ctx = buildStakingFeeContext(
            {
                ...baseSnapshot,
                state: {
                    ...baseSnapshot.state,
                    mevShield: true,
                    relayEnabled: false,
                    wrapperFeeStr: '50000',
                },
                selectedExecutionRoute: route,
            },
            'confirm',
        );
        const items = mapStakingFeeLines(ctx, ACCOUNTS);

        const shieldFee = items.find((item) => item.label === 'MEV shield fee');
        expect(shieldFee?.paidBy?.address).toBe(DELEGATE);
        expect(shouldShowHeader(true, DELEGATE, items)).toBe(true);
    });
});
