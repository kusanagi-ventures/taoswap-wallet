/**
 * Reusable UI: QuickAmountActions — quick-fill amount actions (e.g. 25% / 50% / Max).
 * Action semantics (each button imperatively sets the amount), styled with the shared
 * "segmented look". Unlike SegmentedControl there is no persistent selection, so no sliding
 * indicator; only an explicit Max state can be highlighted.
 */
import { useTranslation } from '../../i18n/useTranslation';

interface QuickAmountActionsProps {
    fractions?: readonly number[];
    onFraction: (percent: number) => void;
    onMax: () => void;
    isMaxActive?: boolean;
    disabled?: boolean;
}

const DEFAULT_FRACTIONS = [25, 50] as const;

export function QuickAmountActions({
    fractions = DEFAULT_FRACTIONS,
    onFraction,
    onMax,
    isMaxActive = false,
    disabled = false,
}: QuickAmountActionsProps) {
    const { t } = useTranslation('common');
    return (
        <div class="segmented" aria-label="Quick amount">
            {fractions.map((percent) => (
                <button
                    key={percent}
                    type="button"
                    class="segmented__option"
                    disabled={disabled}
                    onClick={() => onFraction(percent)}
                >
                    {percent}%
                </button>
            ))}
            <button
                type="button"
                class={`segmented__option${isMaxActive ? ' segmented__option--active' : ''}`}
                disabled={disabled}
                onClick={onMax}
            >
                {t('max')}
            </button>
        </div>
    );
}
