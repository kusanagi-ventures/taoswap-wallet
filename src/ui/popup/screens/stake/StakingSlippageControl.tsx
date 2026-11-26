import { useId, useState } from 'preact/hooks';
import { SegmentedControl } from '../../../components/SegmentedControl';
import { SLIPPAGE_PRESETS, MIN_SLIPPAGE_PERCENT, MAX_SLIPPAGE_PERCENT } from '../../../../shared/constants';
import { filterSlippageInput, isCommittableSlippageInput, filterDecimalInput } from '../../../lib/input-filters';
import { useTranslation } from '../../../../i18n/useTranslation';
import {
    type SlippageSetting,
    type LimitPriceDescriptor,
    deviationPercentToRate,
    rateToLimitPriceRao,
    limitPriceRaoToRate,
    isCommittableLimitRate,
    convertSlippageMode,
} from './slippage';

const PRESET_OPTIONS = SLIPPAGE_PRESETS.map((preset) => ({ value: String(preset), label: `${preset}%` }));

type SlippageMode = 'percent' | 'price';

export interface StakingSlippageControlProps {
    setting: SlippageSetting;
    onSlippageChange: (setting: SlippageSetting) => void;
    descriptor: LimitPriceDescriptor;
}

export function StakingSlippageControl({ setting, onSlippageChange, descriptor }: StakingSlippageControlProps) {
    const { t } = useTranslation('staking');
    const slippageInputId = useId();

    const [customDraft, setCustomDraft] = useState('');
    const [isDraftActive, setIsDraftActive] = useState(false);

    const hasPriceMode = descriptor.available && descriptor.currentRate != null && descriptor.currentRate > 0;
    const effectiveMode = setting.mode === 'price' && hasPriceMode ? 'price' : 'percent';

    const modeOptions: readonly { value: SlippageMode; label: string }[] = hasPriceMode
        ? [
              { value: 'percent', label: '%' },
              { value: 'price', label: descriptor.unitLabel },
          ]
        : [{ value: 'percent', label: '%' }];

    const handleModeChange = (mode: SlippageMode) => {
        onSlippageChange(convertSlippageMode(setting, mode, descriptor));
    };

    // --- Price mode with unavailable rate: disable controls to preserve setting ---
    if (setting.mode === 'price' && !hasPriceMode) {
        return (
            <>
                <div class="u-text-xs u-color-3 u-uppercase">{t('slippage.title')}</div>
                <div class="slippage-row">
                    <div class="slippage-presets">
                        <SegmentedControl
                            size="sm"
                            options={PRESET_OPTIONS}
                            value=""
                            onChange={() => {}}
                            ariaLabel={t('slippage.presetsLabel')}
                            disabled
                        />
                    </div>
                    <div class="slippage-custom">
                        <input
                            id={slippageInputId}
                            class="slippage-custom__input"
                            aria-label={t('slippage.customInputLabel')}
                            disabled
                        />
                        <span class="slippage-suffix">%</span>
                    </div>
                </div>
            </>
        );
    }

    // --- Percent mode ---
    if (effectiveMode === 'percent') {
        const percentValue = setting.mode === 'percent' ? setting.percent : 0;
        const isPreset = (SLIPPAGE_PRESETS as readonly number[]).includes(percentValue);
        const inputValue = isDraftActive ? customDraft : !isPreset && percentValue > 0 ? String(percentValue) : '';
        return (
            <>
                <div class="u-text-xs u-color-3 u-uppercase">{t('slippage.title')}</div>
                {hasPriceMode && (
                    <div class="slippage-mode-switcher">
                        <SegmentedControl
                            size="sm"
                            options={modeOptions}
                            value="percent"
                            onChange={handleModeChange}
                            ariaLabel={t('slippage.modeLabel')}
                        />
                    </div>
                )}
                <div class="slippage-row">
                    <div class="slippage-presets">
                        <SegmentedControl
                            size="sm"
                            options={PRESET_OPTIONS}
                            value={isPreset && !isDraftActive ? String(percentValue) : ''}
                            ariaLabel={t('slippage.presetsLabel')}
                            onChange={(value) => {
                                setCustomDraft('');
                                setIsDraftActive(false);
                                onSlippageChange({ mode: 'percent', percent: parseFloat(value) });
                            }}
                        />
                    </div>
                    <div class="slippage-custom">
                        <input
                            id={slippageInputId}
                            class="slippage-custom__input"
                            aria-label={t('slippage.customInputLabel')}
                            placeholder={`${MIN_SLIPPAGE_PERCENT}\u2013${MAX_SLIPPAGE_PERCENT}`}
                            value={inputValue}
                            inputMode="decimal"
                            onFocus={() => {
                                setIsDraftActive(true);
                                setCustomDraft(!isPreset && percentValue > 0 ? String(percentValue) : '');
                            }}
                            onBlur={() => {
                                setIsDraftActive(false);
                                if (!isCommittableSlippageInput(customDraft)) {
                                    setCustomDraft('');
                                }
                            }}
                            onInput={(e: Event) => {
                                filterSlippageInput(e, (val) => {
                                    setCustomDraft(val);
                                    if (isCommittableSlippageInput(val)) {
                                        onSlippageChange({ mode: 'percent', percent: parseFloat(val) });
                                    }
                                });
                            }}
                        />
                        <span class="slippage-suffix">%</span>
                    </div>
                </div>
            </>
        );
    }

    // --- Price mode ---
    const currentRate = descriptor.currentRate!;
    const direction = descriptor.direction;
    const storedRao = setting.mode === 'price' ? setting.limitPriceRao : '';

    const forwardRate = storedRao ? limitPriceRaoToRate(storedRao) : 0;

    const isPresetPrice = (preset: number): boolean => {
        const expectedRate = deviationPercentToRate(preset, currentRate, direction);
        const expectedRao = rateToLimitPriceRao(expectedRate);
        return storedRao === expectedRao;
    };

    const activePreset = SLIPPAGE_PRESETS.find((p) => isPresetPrice(p));

    return (
        <>
            <div class="u-text-xs u-color-3 u-uppercase">{t('slippage.title')}</div>
            <div class="slippage-mode-switcher">
                <SegmentedControl
                    size="sm"
                    options={modeOptions}
                    value="price"
                    onChange={handleModeChange}
                    ariaLabel={t('slippage.modeLabel')}
                />
            </div>
            <div class="slippage-row">
                <div class="slippage-presets">
                    <SegmentedControl
                        size="sm"
                        options={PRESET_OPTIONS}
                        value={activePreset != null ? String(activePreset) : ''}
                        ariaLabel={t('slippage.presetsLabel')}
                        onChange={(value) => {
                            const p = parseFloat(value);
                            const rate = deviationPercentToRate(p, currentRate, direction);
                            onSlippageChange({ mode: 'price', limitPriceRao: rateToLimitPriceRao(rate) });
                        }}
                    />
                </div>
                <div class="slippage-custom">
                    <input
                        id={slippageInputId}
                        class="slippage-custom__input"
                        aria-label={t('slippage.customInputLabel')}
                        placeholder={String(currentRate.toPrecision(6))}
                        value={forwardRate ? String(forwardRate) : ''}
                        inputMode="decimal"
                        onInput={(e: Event) => {
                            filterDecimalInput(e, (val) => {
                                const parsed = parseFloat(val);
                                if (isNaN(parsed) || parsed <= 0) return;
                                if (isCommittableLimitRate(parsed, currentRate, direction)) {
                                    onSlippageChange({ mode: 'price', limitPriceRao: rateToLimitPriceRao(parsed) });
                                }
                            });
                        }}
                    />
                    <span class="slippage-suffix">{descriptor.unitLabel}</span>
                </div>
            </div>
        </>
    );
}
