import type { VaultAccountPublicInfo } from '../../../../shared/types';
import { KIND } from '../../../../shared/types';
import type { ProxySigningPlan } from '../../../../domain/proxy-signing-plan';
import { useTranslation } from '../../../../i18n/useTranslation';
import type { WizardSelections } from './types';
import { AccountInfoCard } from './AccountInfoCard';
import { PickerDisplay } from '../../../components/SurfaceButton';

interface SigningSummaryCardsProps {
    proxyPlan: ProxySigningPlan;
    selections: WizardSelections;
    accounts: VaultAccountPublicInfo[];
    signingAddress: string;
    signatoryBalanceRao: string | null;
    controllerBalanceRao: string | null;
    multisigBalanceRao?: string | null;
}

interface CardDef {
    role: string;
    roleTooltip: string;
    address: string;
    balanceRao?: string | null;
    proxyBadge?: { proxyType: string; delay: number };
}

export function SigningSummaryCards({
    proxyPlan,
    selections,
    accounts,
    signingAddress,
    signatoryBalanceRao,
    controllerBalanceRao,
    multisigBalanceRao,
}: SigningSummaryCardsProps) {
    const { t } = useTranslation('approval');
    const cards: CardDef[] = [];

    if (proxyPlan.kind === KIND.pure) {
        cards.push({
            role: t('sign.roleLabelSigningAs'),
            roleTooltip: t('sign.roleTipSigningAs'),
            address: proxyPlan.controllerAddress,
            balanceRao: controllerBalanceRao,
        });
    } else if (proxyPlan.kind === KIND.multisig) {
        const mode = selections.multisigSigningMode;
        if (mode === 'signatory') {
            cards.push({
                role: t('sign.roleLabelExecuteVia'),
                roleTooltip: t('sign.roleTipExecuteVia'),
                address: proxyPlan.multisigAddress,
                balanceRao: multisigBalanceRao,
            });
            if (selections.selectedSignatory) {
                cards.push({
                    role: t('sign.roleLabelSigningAs'),
                    roleTooltip: t('sign.roleTipSigningAs'),
                    address: selections.selectedSignatory.address,
                    balanceRao: signatoryBalanceRao,
                });
            }
        } else if (mode === 'proxy') {
            if (selections.selectedMultisigProxy) {
                cards.push({
                    role: t('sign.roleLabelExecuteAsProxy'),
                    roleTooltip: t('sign.roleTipExecuteAsProxy'),
                    address: selections.selectedMultisigProxy.realAddress,
                    proxyBadge: {
                        proxyType: selections.selectedMultisigProxy.proxyType,
                        delay: selections.selectedMultisigProxy.delay,
                    },
                });
            }
            cards.push({
                role: t('sign.roleLabelExecuteVia'),
                roleTooltip: t('sign.roleTipExecuteVia'),
                address: proxyPlan.multisigAddress,
                balanceRao: multisigBalanceRao,
            });
            if (selections.selectedSignatory) {
                cards.push({
                    role: t('sign.roleLabelSigningAs'),
                    roleTooltip: t('sign.roleTipSigningAs'),
                    address: selections.selectedSignatory.address,
                    balanceRao: signatoryBalanceRao,
                });
            }
        } else if (mode === 'delegate') {
            if (selections.selectedMultisigDelegate) {
                cards.push({
                    role: t('sign.roleLabelExecuteViaDel'),
                    roleTooltip: t('sign.roleTipExecuteViaDel'),
                    address: selections.selectedMultisigDelegate.delegateAddress,
                    proxyBadge: {
                        proxyType: selections.selectedMultisigDelegate.proxyType,
                        delay: selections.selectedMultisigDelegate.delay,
                    },
                });
            }
            cards.push({
                role: t('sign.roleLabelOnBehalfOf'),
                roleTooltip: t('sign.roleTipOnBehalfOf'),
                address: proxyPlan.multisigAddress,
                balanceRao: multisigBalanceRao,
            });
        } else if (mode === 'pure_proxy') {
            if (selections.selectedMultisigPureProxy) {
                cards.push({
                    role: t('sign.roleLabelExecuteAsPure'),
                    roleTooltip: t('sign.roleTipExecuteAsPure'),
                    address: selections.selectedMultisigPureProxy.proxyFor.realAddress,
                    proxyBadge: {
                        proxyType: selections.selectedMultisigPureProxy.proxyFor.proxyType,
                        delay: selections.selectedMultisigPureProxy.delay,
                    },
                });
            }
            cards.push({
                role: t('sign.roleLabelExecuteVia'),
                roleTooltip: t('sign.roleTipExecuteVia'),
                address: proxyPlan.multisigAddress,
                balanceRao: multisigBalanceRao,
            });
            if (selections.selectedSignatory) {
                cards.push({
                    role: t('sign.roleLabelSigningAs'),
                    roleTooltip: t('sign.roleTipSigningAs'),
                    address: selections.selectedSignatory.address,
                    balanceRao: signatoryBalanceRao,
                });
            }
        }
    } else if (proxyPlan.kind === 'pure_via_multisig') {
        const { proxyType, delay } = selections.selectedPureProxy?.proxyFor ?? proxyPlan.proxyFor;
        cards.push({
            role: t('sign.roleLabelMakeTxnAs'),
            roleTooltip: t('sign.roleTipMakeTxnAs'),
            address: proxyPlan.pureProxyAddress,
            proxyBadge: { proxyType, delay },
        });
        cards.push({
            role: t('sign.roleLabelExecuteVia'),
            roleTooltip: t('sign.roleTipExecuteVia'),
            address: proxyPlan.multisigAddress,
            balanceRao: multisigBalanceRao,
        });
        if (selections.selectedSignatory) {
            cards.push({
                role: t('sign.roleLabelSigningAs'),
                roleTooltip: t('sign.roleTipSigningAs'),
                address: selections.selectedSignatory.address,
                balanceRao: signatoryBalanceRao,
            });
        }
    } else if (
        (proxyPlan.kind === 'delegate_for_reals' || proxyPlan.kind === 'regular_proxy_options') &&
        selections.delegateForRealEnabled &&
        selections.selectedProxiedAccount
    ) {
        cards.push({
            role: t('sign.roleLabelOnBehalfOf'),
            roleTooltip: t('sign.roleTipOnBehalfOf'),
            address: selections.selectedProxiedAccount.realAddress,
            proxyBadge: {
                proxyType: selections.selectedProxiedAccount.proxyType,
                delay: selections.selectedProxiedAccount.delay,
            },
        });
        cards.push({
            role: t('sign.roleLabelSigningAs'),
            roleTooltip: t('sign.roleTipSigningAs'),
            address: signingAddress,
        });
    } else if (
        (proxyPlan.kind === 'real_with_delegates' || proxyPlan.kind === 'regular_proxy_options') &&
        selections.realDelegateEnabled &&
        selections.selectedRealDelegate &&
        selections.selectedMultisigDelegateEntry
    ) {
        cards.push({
            role: t('sign.roleLabelOnBehalfOf'),
            roleTooltip: t('sign.roleTipOnBehalfOf'),
            address: signingAddress,
        });
        cards.push({
            role: t('sign.roleLabelExecuteVia'),
            roleTooltip: t('sign.roleTipExecuteVia'),
            address: selections.selectedMultisigDelegateEntry.multisigAddress,
            balanceRao: multisigBalanceRao,
        });
        if (selections.selectedMultisigDelegateSignatory) {
            cards.push({
                role: t('sign.roleLabelSigningAs'),
                roleTooltip: t('sign.roleTipSigningAs'),
                address: selections.selectedMultisigDelegateSignatory.address,
                balanceRao: signatoryBalanceRao,
            });
        }
    } else if (
        (proxyPlan.kind === 'real_with_delegates' || proxyPlan.kind === 'regular_proxy_options') &&
        selections.realDelegateEnabled &&
        selections.selectedRealDelegate
    ) {
        cards.push({
            role: t('sign.roleLabelExecuteViaDel'),
            roleTooltip: t('sign.roleTipExecuteViaDel'),
            address: selections.selectedRealDelegate.delegateAddress,
            proxyBadge: {
                proxyType: selections.selectedRealDelegate.proxyType,
                delay: selections.selectedRealDelegate.delay,
            },
        });
        cards.push({
            role: t('sign.roleLabelOnBehalfOf'),
            roleTooltip: t('sign.roleTipOnBehalfOf'),
            address: signingAddress,
        });
    }

    if (cards.length === 0) return null;

    return (
        <div class="u-flex-col u-gap-2">
            {cards.map((card, i) => (
                <PickerDisplay key={`${card.role}-${i}`} surface="control">
                    <AccountInfoCard
                        address={card.address}
                        roleLabel={card.role}
                        roleTooltip={card.roleTooltip}
                        accounts={accounts}
                        balanceRao={card.balanceRao}
                        proxyBadge={card.proxyBadge}
                    />
                </PickerDisplay>
            ))}
        </div>
    );
}
