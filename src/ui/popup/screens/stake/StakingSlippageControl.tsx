import { useId, useState } from 'preact/hooks';
import { SegmentedControl } from '../../../components/SegmentedControl';
import {
    SLIPPAGE_PRESETS,
    MIN_SLIPPAGE_PERCENT,
    MAX_SLIPPAGE_PERCENT,
    TAO_DECIMALS,
} from '../../../../shared/constants';
import { filterSlippageInput, filterDecimalInput } from '../../../lib/input-filters';
import { useTranslation } from '../../../../i18n/useTranslation';
import { slippageRefusalMessage } from './stakeConstants';
import {
    type SlippageSetting,
    type LimitPriceDescriptor,
    convertSlippageMode,
    presetPrice,
    priceSetting,
    slippageRefusal,
    typedPriceRao,
} from './slippage';

const PRESET_OPTIONS = SLIPPAGE_PRESETS.map((preset) => ({ value: String(preset), label: `${preset}%` }));

type SlippageMode = SlippageSetting['mode'];

export interface StakingSlippageControlProps {
    setting: SlippageSetting;
    onSlippageChange: (setting: SlippageSetting) => void;
    descriptor: LimitPriceDescriptor;
}

/** Holds what is typed as it is typed, refused or not: the form places no order with a setting that it refuses. */
export function StakingSlippageControl({ setting, onSlippageChange, descriptor }: StakingSlippageControlProps) {
    const { t } = useTranslation('staking');
    const inputId = useId();
    const noteId = useId();
    const [percentDraft, setPercentDraft] = useState<string | null>(null);

    const isPrice = setting.mode === 'price';
    const hasPriceMode = descriptor.available && Boolean(descriptor.currentRate);
    // A price outlives a market that cannot be read for a while, and nothing can be set against it then.
    const isLocked = isPrice && !hasPriceMode;
    const refusal = isLocked ? null : slippageRefusal(setting, descriptor);

    const modeOptions: { value: SlippageMode; label: string }[] = [
        { value: 'percent', label: '%' },
        { value: 'price', label: descriptor.unitLabel },
    ];
    const activePreset = SLIPPAGE_PRESETS.find((preset) =>
        isPrice
            ? !isLocked && typedPriceRao(presetPrice(preset, descriptor)) === typedPriceRao(setting.price)
            : preset === setting.percent,
    );
    const customPercent = !isPrice && activePreset === undefined && setting.percent ? String(setting.percent) : '';

    return (
        <>
            <div class="u-text-xs u-color-3 u-uppercase">{t('slippage.title')}</div>
            {hasPriceMode && (
                <div class="slippage-mode-switcher">
                    <SegmentedControl
                        size="sm"
                        options={modeOptions}
                        value={setting.mode}
                        onChange={(mode) => onSlippageChange(convertSlippageMode(setting, mode, descriptor))}
                        ariaLabel={t('slippage.modeLabel')}
                    />
                </div>
            )}
            <div class="slippage-row">
                <div class="slippage-presets">
                    <SegmentedControl
                        size="sm"
                        options={PRESET_OPTIONS}
                        value={activePreset === undefined || percentDraft !== null ? '' : String(activePreset)}
                        ariaLabel={t('slippage.presetsLabel')}
                        disabled={isLocked}
                        onChange={(value) => {
                            const percent = Number(value);
                            setPercentDraft(null);
                            onSlippageChange(
                                isPrice
                                    ? priceSetting(presetPrice(percent, descriptor), descriptor)
                                    : { mode: 'percent', percent },
                            );
                        }}
                    />
                </div>
                <div class="slippage-custom">
                    <input
                        id={inputId}
                        class="slippage-custom__input"
                        aria-label={t('slippage.customInputLabel')}
                        aria-invalid={refusal ? true : undefined}
                        aria-describedby={refusal ? noteId : undefined}
                        placeholder={
                            isPrice
                                ? descriptor.currentRate?.toPrecision(6)
                                : `${MIN_SLIPPAGE_PERCENT}\u2013${MAX_SLIPPAGE_PERCENT}`
                        }
                        value={isPrice ? setting.price : (percentDraft ?? customPercent)}
                        inputMode="decimal"
                        autocomplete="off"
                        disabled={isLocked}
                        onFocus={() => {
                            if (!isPrice) setPercentDraft(customPercent);
                        }}
                        onBlur={() => setPercentDraft(null)}
                        onInput={(e: Event) => {
                            if (isPrice) {
                                const hold = (price: string) => onSlippageChange(priceSetting(price, descriptor));
                                return filterDecimalInput(e, hold, TAO_DECIMALS);
                            }
                            filterSlippageInput(e, (percent) => {
                                setPercentDraft(percent);
                                onSlippageChange({ mode: 'percent', percent: Number(percent) || 0 });
                            });
                        }}
                    />
                    <span class="slippage-suffix">{isPrice ? descriptor.unitLabel : '%'}</span>
                </div>
            </div>
            {refusal && (
                <p id={noteId} role="alert" class="u-text-xs u-color-danger">
                    {slippageRefusalMessage(refusal, setting, descriptor)}
                </p>
            )}
        </>
    );
}
