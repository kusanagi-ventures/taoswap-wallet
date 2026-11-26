/**
 * Reusable popup/approval UI: WordCountSelector.
 */
import { SegmentedControl } from './SegmentedControl';
import { useTranslation } from '../../i18n/useTranslation';

export type WordCount = 12 | 15 | 18 | 21 | 24;
type WordCountValue = `${WordCount}`;

export const WORD_COUNTS: readonly WordCount[] = [12, 15, 18, 21, 24];

/** Map an existing mnemonic length to a valid selector value; falls back when length is invalid. */
export function resolveWordCount(count: number | null | undefined, fallback: WordCount = WORD_COUNTS[0]): WordCount {
    if ((WORD_COUNTS as readonly number[]).includes(count as number)) return count as WordCount;
    return fallback;
}

const WORD_COUNT_OPTIONS: readonly { value: WordCountValue; label: string }[] = WORD_COUNTS.map((n) => ({
    value: String(n) as WordCountValue,
    label: String(n),
}));

interface WordCountSelectorProps {
    value: WordCount;
    onChange: (v: WordCount) => void;
    disabled?: boolean;
}

export function WordCountSelector({ value, onChange, disabled }: WordCountSelectorProps) {
    const { t } = useTranslation('accounts');

    return (
        <div class="u-flex-col u-gap-1">
            <div class="form-label">{t('generate.wordCountLabel')}</div>
            <SegmentedControl
                options={WORD_COUNT_OPTIONS}
                value={String(value) as WordCountValue}
                onChange={(next) => onChange(Number(next) as WordCount)}
                disabled={disabled}
            />
        </div>
    );
}
