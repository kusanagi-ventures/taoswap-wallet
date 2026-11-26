/**
 * Pure content component for advanced staking options.
 * Rendered inside a BottomSheet triggered from StakeAction.
 */
import { AccountInfoCard } from '../../../approval/screens/sign-wizard/AccountInfoCard';
import { ToggleRow } from '../../../components/ToggleRow';
import { Tooltip } from '../../../components/ui';
import { ChevronDownIcon, InfoCircleIcon } from '../../../components/icons';
import { StakingSlippageControl } from './StakingSlippageControl';
import { i18n } from '../../../../i18n';
import type { VaultAccountPublicInfo } from '../../../../shared/types';
import type { SlippageSetting, LimitPriceDescriptor } from './slippage';
import { useId } from 'preact/hooks';
import { ListRowButton, RadioGroup, RadioRow } from '../../../components/SurfaceButton';

type RelayMode = 'external' | 'personal';

const RELAY_MODE_OPTIONS: readonly { value: RelayMode; labelKey: string; descKey: string }[] = [
    {
        value: 'external' as RelayMode,
        labelKey: 'staking:picker.relayExternal',
        descKey: 'staking:picker.relayExternalDesc',
    },
    {
        value: 'personal' as RelayMode,
        labelKey: 'staking:picker.relayPersonal',
        descKey: 'staking:picker.relayPersonalDesc',
    },
];
const EMPTY_RELAY_MODE_DISABLED: Partial<Record<RelayMode, { disabled: boolean; tooltip?: string }>> = {};

export interface AdvancedStakeOptionsProps {
    slippage: SlippageSetting;
    onSlippageChange: (setting: SlippageSetting) => void;
    slippageDescriptor: LimitPriceDescriptor;
    showSlippage?: boolean;
    showRecommendedValidator?: boolean;
    useRecommendedValidator?: boolean;
    onRecommendedValidatorChange?: (enabled: boolean) => void;
    showUseAllPositions?: boolean;
    useAllPositions?: boolean;
    onUseAllPositionsChange?: (enabled: boolean) => void;
    mevShieldEnabled: boolean;
    onMevShieldChange: (value: boolean) => void;
    mevDisabled?: boolean;
    mevDisabledTooltip?: string;
    relayEnabled: boolean;
    onRelayChange: (value: boolean) => void;
    relayMode: RelayMode;
    onRelayModeChange: (mode: RelayMode) => void;
    personalRelayAddress?: string;
    personalRelayBalanceRao?: string | null;
    accounts: VaultAccountPublicInfo[];
    onOpenRelayPicker: () => void;
    compensateRelayFee: boolean;
    showCompensateRelayFee?: boolean;
    onCompensateRelayFeeChange: (value: boolean) => void;
    allowPartial: boolean;
    onAllowPartialChange: (value: boolean) => void;
    showAllowPartial?: boolean;
    relayModeDisabled?: Partial<Record<RelayMode, { disabled: boolean; tooltip?: string }>>;
    relayDisabled?: boolean;
    relayDisabledTooltip?: string;
}

export function AdvancedStakeOptions({
    slippage,
    onSlippageChange,
    slippageDescriptor,
    showSlippage = true,
    showRecommendedValidator = false,
    useRecommendedValidator = false,
    onRecommendedValidatorChange,
    showUseAllPositions = false,
    useAllPositions = false,
    onUseAllPositionsChange,
    mevShieldEnabled,
    onMevShieldChange,
    mevDisabled = false,
    mevDisabledTooltip,
    relayEnabled,
    onRelayChange,
    relayMode,
    onRelayModeChange,
    personalRelayAddress,
    personalRelayBalanceRao,
    accounts,
    onOpenRelayPicker,
    compensateRelayFee,
    showCompensateRelayFee = true,
    onCompensateRelayFeeChange,
    allowPartial,
    onAllowPartialChange,
    showAllowPartial = true,
    relayModeDisabled = EMPTY_RELAY_MODE_DISABLED,
    relayDisabled = false,
    relayDisabledTooltip,
}: AdvancedStakeOptionsProps) {
    const relayModeDescriptionId = useId();
    return (
        <div class="u-flex-col u-gap-2">
            {showSlippage && (
                <StakingSlippageControl
                    setting={slippage}
                    onSlippageChange={onSlippageChange}
                    descriptor={slippageDescriptor}
                />
            )}

            {showUseAllPositions && onUseAllPositionsChange && (
                <ToggleRow
                    label={i18n.t('staking:picker.useAllPositions')}
                    tip={i18n.t('staking:picker.useAllPositionsTip')}
                    checked={useAllPositions}
                    onChange={onUseAllPositionsChange}
                />
            )}

            {showRecommendedValidator && onRecommendedValidatorChange && (
                <ToggleRow
                    label={i18n.t('staking:picker.recommendedValidator')}
                    tip={i18n.t('staking:picker.recommendedValidatorTip')}
                    checked={useRecommendedValidator}
                    onChange={onRecommendedValidatorChange}
                />
            )}

            <ToggleRow
                label={i18n.t('common:mevShield')}
                checked={mevShieldEnabled}
                onChange={onMevShieldChange}
                disabled={mevDisabled}
                disabledTooltip={mevDisabledTooltip}
            />

            {mevShieldEnabled && (
                <div class="u-flex-col u-gap-2">
                    <ToggleRow
                        label={i18n.t('common:relayService')}
                        checked={relayEnabled}
                        onChange={onRelayChange}
                        disabled={relayDisabled}
                        disabledTooltip={relayDisabledTooltip}
                    />

                    {relayEnabled && !relayDisabled && (
                        <>
                            <RadioGroup class="list-group" aria-label={i18n.t('common:relayService')}>
                                {RELAY_MODE_OPTIONS.map((opt) => {
                                    const modeState = relayModeDisabled[opt.value];
                                    const isDisabled = Boolean(modeState?.disabled);
                                    const description = modeState?.tooltip ?? i18n.t(opt.descKey);
                                    const descriptionId = `${relayModeDescriptionId}-${opt.value}`;
                                    return (
                                        <RadioRow
                                            key={opt.value}
                                            type="button"
                                            selected={relayMode === opt.value}
                                            compact
                                            aria-label={i18n.t(opt.labelKey)}
                                            aria-disabled={isDisabled || undefined}
                                            aria-describedby={descriptionId}
                                            onClick={() => !isDisabled && onRelayModeChange(opt.value)}
                                        >
                                            <div class="u-flex-1 u-min-w-0 account-label">{i18n.t(opt.labelKey)}</div>
                                            <span onClick={(e) => e.stopPropagation()}>
                                                <Tooltip text={description} position="top">
                                                    <InfoCircleIcon size={14} color="var(--text-3)" />
                                                </Tooltip>
                                            </span>
                                            <span id={descriptionId} class="u-sr-only">
                                                {description}
                                            </span>
                                        </RadioRow>
                                    );
                                })}
                            </RadioGroup>

                            {relayMode === 'personal' && (
                                <>
                                    <div class="u-text-xs u-color-3 u-uppercase">
                                        {i18n.t('staking:picker.personalRelayLabel')}
                                    </div>
                                    {personalRelayAddress ? (
                                        <ListRowButton
                                            type="button"
                                            class="confirm-info-card confirm-info-card--selectable"
                                            onClick={onOpenRelayPicker}
                                        >
                                            <AccountInfoCard
                                                address={personalRelayAddress}
                                                accounts={accounts}
                                                balanceRao={personalRelayBalanceRao}
                                            />
                                            <ChevronDownIcon size={14} color="var(--text-3)" />
                                        </ListRowButton>
                                    ) : (
                                        <ListRowButton
                                            type="button"
                                            class="confirm-info-card confirm-info-card--selectable"
                                            onClick={onOpenRelayPicker}
                                        >
                                            <span class="u-text-xs u-color-accent">
                                                {i18n.t('staking:picker.selectRelayAccount')}
                                            </span>
                                        </ListRowButton>
                                    )}

                                    {personalRelayAddress && showCompensateRelayFee && (
                                        <ToggleRow
                                            label={i18n.t('common:compensateRelayFee')}
                                            tip={i18n.t('common:compensateRelayFeeTip')}
                                            checked={compensateRelayFee}
                                            onChange={onCompensateRelayFeeChange}
                                        />
                                    )}
                                </>
                            )}
                        </>
                    )}
                </div>
            )}

            {showAllowPartial && (
                <>
                    <div class="advanced-divider" />

                    <ToggleRow
                        label={i18n.t('common:allowPartial')}
                        tip={i18n.t('common:allowPartialTip')}
                        checked={allowPartial}
                        onChange={onAllowPartialChange}
                    />
                </>
            )}
        </div>
    );
}
