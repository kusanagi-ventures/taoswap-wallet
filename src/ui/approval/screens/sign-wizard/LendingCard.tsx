import type { ComponentChildren } from 'preact';
import type { DecodedLendingInfo, VaultAccountPublicInfo } from '../../../../shared/types';
import { LENDING_CALLS, type LendingCall, type LendingCallName } from '../../../../shared/lending';
import { formatLendingAmount } from '../../../lib/format';
import { Badge } from '../../../components/ui';
import { WarningCallout } from '../../../components/WarningCallout';
import { useTranslation } from '../../../../i18n/useTranslation';
import { PartyRow } from './PartyRow';

const CALL_LABEL_KEYS: Record<LendingCallName, string> = {
    openShort: 'sign.lendingOpenShort',
    openShortWithRootStake: 'sign.lendingOpenShort',
    closeShort: 'sign.lendingCloseShort',
    openBuyLong: 'sign.lendingOpenLong',
    closeBuyLong: 'sign.lendingCloseLong',
    closeBuyLongV2: 'sign.lendingCloseLong',
    openLong: 'sign.lendingBorrow',
    closeLong: 'sign.lendingRepay',
};

/** What a lending call locks, borrows and bounds, whose position it is, and how its collateral can be lost. */
export function LendingCard({
    lending,
    signingAddress,
    accounts,
    namesSigner,
    compact,
    children,
}: {
    lending: DecodedLendingInfo;
    signingAddress: string;
    accounts: VaultAccountPublicInfo[];
    /** Whether no other card does. */
    namesSigner?: boolean;
    compact?: boolean;
    children?: ComponentChildren;
}) {
    const { t } = useTranslation('approval');
    const { callName, netuid, hotkeyAddress, realAddress } = lending;
    const { side, opens }: LendingCall = LENDING_CALLS[callName];

    const rows = lending.amounts.map(({ name, rao }) => ({
        name,
        ...formatLendingAmount(callName, name, BigInt(rao)),
    }));
    const collateral = opens && !compact ? rows.shift() : undefined;
    const parties = [
        { label: t('sign.from'), address: namesSigner ? signingAddress : undefined },
        { label: t('sign.roleLabelOnBehalfOf'), address: realAddress },
        { label: t('sign.txRowHotkey'), address: hotkeyAddress, validatorFor: realAddress ?? signingAddress },
    ];

    return (
        <>
            {collateral && (
                <div class="sign-amount-card">
                    <span class="sign-amount-card__label">{collateral.label}</span>
                    <span class="sign-amount-card__figure">
                        <strong>{collateral.amount}</strong>
                        <span>{collateral.unit}</span>
                    </span>
                </div>
            )}
            <div class="sign-card">
                <div class="u-flex u-items-center u-justify-between">
                    <span class="sign-title-group">
                        <span class="sign-txn-label">{t('sign.transactionLabel')}</span>
                        <Badge variant="accent">{t(CALL_LABEL_KEYS[callName])}</Badge>
                    </span>
                    <Badge variant="accent">
                        {t('sign.subnetPrefix')}
                        {netuid}
                    </Badge>
                </div>
                {rows.map(({ name, label, amount, unit }) => (
                    <div key={name} class="sign-card-row-text u-flex u-items-center u-justify-between u-gap-2">
                        <span class="u-uppercase">{label}</span>
                        <span class="u-role-address u-color-1 u-nowrap">
                            {amount} {unit}
                        </span>
                    </div>
                ))}
                {parties.map(
                    ({ address, ...party }) =>
                        address && <PartyRow key={party.label} {...party} address={address} accounts={accounts} />,
                )}
                {children}
            </div>
            {opens && !compact && (
                <WarningCallout messages={[t(side === 'short' ? 'sign.lendingShortRisk' : 'sign.lendingLongRisk')]} />
            )}
        </>
    );
}
