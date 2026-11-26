import type { VaultAccountPublicInfo } from '../../../../shared/types';
import { UNKNOWN_CALL_DESCRIPTION } from '../../../../shared/constants';
import { TAO_INPUT_METHODS } from '../../../../shared/call-labels';
import { Badge, Tooltip } from '../../../components/ui';
import { HelpCircleIcon, ChevronRightIcon } from '../../../components/icons';
import { useTranslation } from '../../../../i18n/useTranslation';
import { WarningCallout } from '../../../components/WarningCallout';
import type { TransactionDescription } from './types';
import { AccountInfoCard } from './AccountInfoCard';
import { InnerCallsList } from './InnerCallsList';
import { decodeHex } from '../../../../shared/codec';

type BadgeVariant = 'danger' | 'success' | 'warning' | 'accent' | 'default';

const OPERATION_BADGE_VARIANT: Record<string, BadgeVariant> = {
    Send: 'danger',
    Stake: 'success',
    'Stake (Burn)': 'success',
    'Stake (Limit)': 'success',
    Unstake: 'warning',
    'Unstake (Limit)': 'warning',
    'Unstake All (Limit)': 'warning',
    'Move Stake': 'accent',
    'Swap Stake': 'accent',
    'Swap Stake (Limit)': 'accent',
    'Transfer Stake': 'accent',
    'Recycle Alpha': 'warning',
    'Burn Alpha': 'warning',
    'MeV Shield': 'warning',
    Batch: 'accent',
    'Batch All': 'accent',
    'Force Batch': 'accent',
};

function operationVariant(label: string): BadgeVariant {
    return OPERATION_BADGE_VARIANT[label] ?? 'accent';
}

/**
 * The decoded call label ("pallet.call"). When `onShowDetails` is provided the
 * row becomes an affordance that opens the full request-details sheet.
 */
function CallLabelRow({ label, onShowDetails }: { label: string; onShowDetails?: () => void }) {
    const { t } = useTranslation('approval');
    if (onShowDetails) {
        return (
            <button type="button" class="sign-call-row-button" onClick={onShowDetails}>
                <span class="u-uppercase">{t('sign.callLabel')}</span>
                <span class="sign-call-row-button__value">
                    <span class="u-role-address u-color-1">{label}</span>
                    <ChevronRightIcon size={14} color="var(--text-3)" />
                </span>
            </button>
        );
    }
    return (
        <div class="sign-card-row-text u-flex u-items-center u-justify-between">
            <span class="u-uppercase">{t('sign.callLabel')}</span>
            <span class="u-role-address u-color-1">{label}</span>
        </div>
    );
}

export function TransactionCard({
    description,
    signingAddress,
    accounts,
    isRaw,
    rawData,
    methodHex,
    compact,
    decodedCall,
    onShowDetails,
}: {
    description: TransactionDescription;
    signingAddress: string;
    accounts: VaultAccountPublicInfo[];
    isRaw: boolean;
    rawData?: string;
    methodHex?: string;
    compact?: boolean;
    decodedCall?: { palletName: string; callName: string | null } | null;
    onShowDetails?: () => void;
}) {
    const { t } = useTranslation('approval');
    const { transfer, staking, mevShield, batchLabel } = description;
    const decodedCallLabel = decodedCall
        ? `${decodedCall.palletName}${decodedCall.callName ? `.${decodedCall.callName}` : ''}`
        : null;

    if (transfer) {
        if (!compact) {
            return (
                <>
                    <div class="sign-amount-card">
                        <span class="sign-amount-card__label">{t('sign.youSend')}</span>
                        <span class="sign-amount-card__figure">
                            <strong>{transfer.amountTao}</strong>
                            <span>{t('sign.unitTao')}</span>
                        </span>
                    </div>
                    <div class="sign-card">
                        <div class="sign-party-rows">
                            <div class="sign-card-row sign-card-row--first">
                                <span class="sign-row-label">{t('sign.from')}</span>
                                <div class="sign-party-value">
                                    <AccountInfoCard address={signingAddress} accounts={accounts} showCopy />
                                </div>
                            </div>
                            <div class="sign-card-row">
                                <span class="sign-row-label">{t('sign.to')}</span>
                                <div class="sign-party-value">
                                    <AccountInfoCard address={transfer.recipientAddress} accounts={accounts} showCopy />
                                </div>
                            </div>
                        </div>
                        {decodedCallLabel && <CallLabelRow label={decodedCallLabel} onShowDetails={onShowDetails} />}
                    </div>
                </>
            );
        }
        return (
            <div class="sign-card">
                <div class="u-flex u-items-center u-justify-between">
                    <span class="sign-title-group">
                        <span class="sign-txn-label">{t('sign.transactionLabel')}</span>
                        <Badge variant={operationVariant('Send')}>{t('sign.badgeSend')}</Badge>
                    </span>
                    <span class="sign-call-amount">
                        {transfer.amountTao} {t('sign.unitTao')}
                    </span>
                </div>
                {!compact && (
                    <>
                        <div class="sign-party-rows">
                            <div class="sign-card-row sign-card-row--first">
                                <span class="sign-row-label">{t('sign.from')}</span>
                                <div class="sign-party-value">
                                    <AccountInfoCard address={signingAddress} accounts={accounts} showCopy />
                                </div>
                            </div>
                            <div class="sign-card-row">
                                <span class="sign-row-label">{t('sign.to')}</span>
                                <div class="sign-party-value">
                                    <AccountInfoCard address={transfer.recipientAddress} accounts={accounts} showCopy />
                                </div>
                            </div>
                        </div>
                    </>
                )}
            </div>
        );
    }

    if (staking) {
        const unit =
            TAO_INPUT_METHODS.has(staking.callName) || staking.netuid === 0 ? t('sign.unitTao') : t('sign.unitAlpha');
        const amountRao = /^\d+$/.test(staking.amountRao) ? BigInt(staking.amountRao) : null;
        const amountDisplay =
            amountRao === null
                ? t('sign.amountUnavailable')
                : amountRao > 0n
                  ? `${staking.amountTao} ${unit}`
                  : t('sign.amountAll');
        const details = (
            <div class="sign-card">
                <div class="u-flex u-items-center u-justify-between">
                    <span class="sign-title-group">
                        <span class="sign-txn-label">{t('sign.transactionLabel')}</span>
                        <Badge variant={operationVariant(staking.label)}>{staking.label}</Badge>
                    </span>
                    <span class="sign-call-amount">{amountDisplay}</span>
                </div>
                {!compact && (
                    <div class="sign-card-row">
                        <span class="sign-row-label">{t('sign.from')}</span>
                        <AccountInfoCard address={signingAddress} accounts={accounts} showCopy />
                    </div>
                )}
                <div class="sign-card-row">
                    <span class="sign-row-label">{t('sign.txRowHotkey')}</span>
                    <Badge variant="accent">
                        {t('sign.subnetPrefix')}
                        {staking.netuid}
                    </Badge>
                    <AccountInfoCard address={staking.hotkeyAddress} accounts={accounts} showCopy />
                </div>
                {staking.destinationHotkeyAddress && staking.destinationNetuid !== undefined && (
                    <div class="sign-card-row">
                        <span class="sign-row-label">{t('sign.to')}</span>
                        <Badge variant="accent">
                            {t('sign.subnetPrefix')}
                            {staking.destinationNetuid}
                        </Badge>
                        <AccountInfoCard address={staking.destinationHotkeyAddress} accounts={accounts} showCopy />
                    </div>
                )}
                {!staking.destinationHotkeyAddress && staking.destinationNetuid !== undefined && (
                    <div class="sign-card-row-text">
                        {t('sign.to')}{' '}
                        <Badge variant="accent">
                            {t('sign.subnetPrefix')}
                            {staking.destinationNetuid}
                        </Badge>
                    </div>
                )}
                {staking.destinationColdkeyAddress && (
                    <div class="sign-card-row">
                        <span class="sign-row-label">{t('sign.toColdkey')}</span>
                        <AccountInfoCard address={staking.destinationColdkeyAddress} accounts={accounts} showCopy />
                    </div>
                )}
                {!compact && decodedCallLabel && (
                    <CallLabelRow label={decodedCallLabel} onShowDetails={onShowDetails} />
                )}
            </div>
        );
        if (compact) return details;
        return (
            <>
                <div class="sign-amount-card">
                    <span class="sign-amount-card__label">{staking.label}</span>
                    <span class="sign-amount-card__figure">
                        <strong>
                            {amountRao === null
                                ? t('sign.amountUnavailable')
                                : amountRao > 0n
                                  ? staking.amountTao
                                  : t('sign.amountAll')}
                        </strong>
                        {amountRao !== null && amountRao > 0n && <span>{unit}</span>}
                    </span>
                </div>
                {details}
            </>
        );
    }

    if (isRaw) {
        const decoded = decodeHex(rawData);
        const isReadable =
            decoded.length > 0 &&
            !decoded.includes('\uFFFD') &&
            [...decoded].every((char) => char === '\n' || char === '\r' || char === '\t' || char >= ' ');
        return (
            <>
                <div class="raw-message-block">
                    <div class="section-label">{t('sign.rawMessage')}</div>
                    <pre class="raw-message-content">{isReadable ? decoded : rawData || '—'}</pre>
                </div>
                <WarningCallout messages={[t('sign.signingArbitraryData')]} />
            </>
        );
    }

    if (mevShield) {
        return (
            <div class="sign-card">
                <div class="u-flex u-items-center u-justify-between">
                    <span class="sign-title-group">
                        <span class="sign-txn-label">{t('sign.transactionLabel')}</span>
                        <Badge variant={operationVariant('MeV Shield')}>{t('sign.badgeMevShield')}</Badge>
                        <Tooltip text={t('sign.mevShieldDescription')} position="bottom">
                            <HelpCircleIcon size={14} color="var(--text-3)" />
                        </Tooltip>
                    </span>
                </div>
                {!compact && (
                    <div class="sign-card-row">
                        <span class="sign-row-label">{t('sign.from')}</span>
                        <AccountInfoCard address={signingAddress} accounts={accounts} showCopy />
                    </div>
                )}
            </div>
        );
    }

    if (batchLabel) {
        return (
            <>
                <div class="sign-card">
                    <div class="u-flex u-items-center u-justify-between">
                        <span class="sign-title-group">
                            <span class="sign-txn-label">{t('sign.transactionLabel')}</span>
                            <Badge variant={operationVariant(batchLabel)}>{batchLabel}</Badge>
                        </span>
                    </div>
                    {!compact && (
                        <div class="sign-card-row">
                            <span class="sign-row-label">{t('sign.from')}</span>
                            <AccountInfoCard address={signingAddress} accounts={accounts} showCopy />
                        </div>
                    )}
                </div>
                {!compact && methodHex && <InnerCallsList methodHex={methodHex} />}
            </>
        );
    }

    const callLabel = decodedCallLabel ?? UNKNOWN_CALL_DESCRIPTION;
    return (
        <div class="sign-card">
            <div class="u-flex u-items-center u-justify-between">
                <span class="sign-title-group">
                    <span class="sign-txn-label">{t('sign.transactionLabel')}</span>
                </span>
                <span class="sign-call-label">{callLabel}</span>
            </div>
            {!compact && (
                <div class="sign-card-row">
                    <span class="sign-row-label">{t('sign.from')}</span>
                    <AccountInfoCard address={signingAddress} accounts={accounts} showCopy />
                </div>
            )}
        </div>
    );
}
