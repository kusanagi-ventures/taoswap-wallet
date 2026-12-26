import type {
    ApprovalRequestRecord,
    ProxyRelationship,
    VaultAccountPublicInfo,
    SignPayloadRequestData,
} from '../../../../shared/types';
import { APPROVAL_KIND } from '../../../../shared/types';
import type { ProxySigningPlan } from '../../../../domain/proxy-signing-plan';
import { formatProxyBadge } from '../../../../domain/proxy';
import { Button } from '../../../components/ui';
import { WarningCallout } from '../../../components/WarningCallout';
import { MissingSignersCallout } from './MissingSignersCallout';
import { i18n } from '../../../../i18n/index';
import { useTranslation } from '../../../../i18n/useTranslation';
import type { DecodeResult } from '../../../lib/useDecodeCallData';
import type { LimitOrderConfirmation, TransactionDescription } from './types';
import { TransactionCard } from './TransactionCard';
import { PartyRow } from './PartyRow';
import { isImmortalEra } from '../../../../shared/utils';
import { classifyStakingCall } from '../../../../shared/call-labels';

interface StepReviewProps {
    request: ApprovalRequestRecord;
    accounts: VaultAccountPublicInfo[];
    proxyRelationships: ProxyRelationship[];
    signingAddress: string;
    description: TransactionDescription;
    proxyPlan: ProxySigningPlan | null;
    isRaw: boolean;
    rawData?: string;
    limitOrder?: LimitOrderConfirmation;
    isBlocked: boolean;
    isPlanPending?: boolean;
    hasSignAsStep: boolean;
    calls?: DecodeResult;
    hideFooter?: boolean;
    showHeading?: boolean;
    onNext: () => void;
    onReject: () => void;
    onShowDetails?: () => void;
}

export function getReviewHeading(description: TransactionDescription, isRaw: boolean): string {
    const t = (key: string) => i18n.t(`approval:sign.${key}`);
    if (isRaw) return t('signMessageTitle');
    if (description.transfer) return t('confirmTransferTitle');
    if (description.staking) {
        switch (classifyStakingCall(description.staking.callName)) {
            case 'stake':
                return t('confirmStakeTitle');
            case 'unstake':
                return t('confirmUnstakeTitle');
            case 'swap':
                return t('confirmSwapTitle');
            case 'move':
                return t('confirmMoveTitle');
            case 'transfer':
                return t('confirmTransferTitle');
            case 'other':
                return t('stepReviewHeading');
        }
    }
    return t('stepReviewHeading');
}

export function StepReview({
    request,
    accounts,
    proxyRelationships,
    signingAddress,
    description,
    proxyPlan,
    isRaw,
    rawData,
    limitOrder,
    isBlocked,
    isPlanPending,
    hasSignAsStep,
    calls,
    hideFooter,
    showHeading,
    onNext,
    onReject,
    onShowDetails,
}: StepReviewProps) {
    const { t } = useTranslation('approval');
    const heading = getReviewHeading(description, isRaw);

    return (
        <>
            <div class={hideFooter ? 'u-flex-col u-gap-2' : 'wizard-step-scroll'}>
                <div class={hideFooter ? 'u-flex-col u-gap-2' : 'wizard-step-body wizard-step-body--top'}>
                    {showHeading && (
                        <>
                            <h2 class="u-text-base u-role-display wizard-step-heading">{heading}</h2>
                            {!(isRaw && limitOrder) && (
                                <p class="u-text-xs u-color-3 u-text-center">
                                    {isRaw ? t('sign.rawMessageDescription') : t('sign.reviewDescription')}
                                </p>
                            )}
                        </>
                    )}

                    {!isRaw &&
                        request.kind === APPROVAL_KIND.sign_payload &&
                        isImmortalEra((request.data as SignPayloadRequestData).request.era) && (
                            <WarningCallout messages={[t('sign.immortalEraWarning')]} />
                        )}

                    {!isRaw && request.callDecodeStatus !== 'ok' && (
                        <WarningCallout messages={[t('sign.callCannotVerify')]} />
                    )}

                    <TransactionCard
                        description={description}
                        signingAddress={signingAddress}
                        accounts={accounts}
                        isRaw={isRaw}
                        rawData={rawData}
                        limitOrder={limitOrder}
                        calls={calls}
                        decodedCall={request.decodedCall}
                        onShowDetails={onShowDetails}
                    />

                    {isRaw && (
                        <div class="sign-card">
                            <PartyRow
                                label={t('sign.roleLabelSigningAs')}
                                address={signingAddress}
                                accounts={accounts}
                            />
                        </div>
                    )}

                    {isPlanPending && (
                        <div class="approval-loading__body" aria-busy="true" aria-label={t('sign.planPending')}>
                            <div class="approval-skeleton approval-skeleton--line" />
                            <div class="approval-skeleton approval-skeleton--card" />
                        </div>
                    )}

                    {proxyPlan?.kind === 'pure_incomplete' && (
                        <MissingSignersCallout
                            reason={t('sign.pureProxyNoControllerWithDelegates', {
                                count: proxyPlan.knownDelegates.length,
                            })}
                            addresses={proxyPlan.knownDelegates}
                            instruction={t('sign.pureProxyAddController')}
                            badgeFor={(address) => {
                                const relationship = proxyRelationships.find(
                                    (candidate) =>
                                        candidate.kind === 'pure_proxy' &&
                                        candidate.realAddress === proxyPlan.signingAddress &&
                                        candidate.delegateAddress === address,
                                );
                                return relationship
                                    ? formatProxyBadge(relationship.proxyType, relationship.delay)
                                    : undefined;
                            }}
                            copyAriaLabel="common:copyDelegateAddress"
                        />
                    )}
                    {proxyPlan?.kind === 'multisig_incomplete' && (
                        <MissingSignersCallout
                            reason={t('sign.multisigNoSignatories', { count: proxyPlan.signatories.length })}
                            addresses={proxyPlan.signatories}
                            instruction={t('sign.multisigControllerMissing')}
                            copyAriaLabel="common:copySignatoryAddress"
                        />
                    )}
                </div>
            </div>

            {!hideFooter && (
                <div class="wizard-step-footer approval-footer u-flex u-items-center u-gap-3">
                    <Button variant="secondary" fullWidth onClick={onReject}>
                        {t('sign.reject')}
                    </Button>
                    <Button variant="primary" fullWidth disabled={isBlocked} onClick={onNext}>
                        {t('sign.buttonNext')}
                    </Button>
                </div>
            )}
        </>
    );
}
