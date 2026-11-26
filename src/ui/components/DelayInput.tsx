import { filterIntegerInput } from '../lib/input-filters';
import { Input } from './ui';
import { ChevronUpIcon, ChevronDownIcon } from './icons';
import { useTranslation } from '../../i18n/useTranslation';

interface DelayInputProps {
    value: string;
    onChange: (value: string) => void;
}

export function DelayInput({ value, onChange }: DelayInputProps) {
    const { t } = useTranslation('accounts');
    return (
        <Input
            label={t('delayLabel')}
            inputMode="numeric"
            value={value}
            onInput={(e: Event) => filterIntegerInput(e, onChange)}
            suffix={
                <div class="proxy-delay-stepper">
                    <button
                        type="button"
                        onClick={(e) => {
                            e.preventDefault();
                            const n = parseInt(value, 10);
                            onChange(String(isNaN(n) ? 1 : n + 1));
                        }}
                        aria-label={t('delayIncreaseAriaLabel')}
                    >
                        <ChevronUpIcon size={14} strokeWidth={2.5} />
                    </button>
                    <button
                        type="button"
                        onClick={(e) => {
                            e.preventDefault();
                            const n = parseInt(value, 10);
                            if (!isNaN(n) && n > 0) onChange(String(n - 1));
                        }}
                        aria-label={t('delayDecreaseAriaLabel')}
                    >
                        <ChevronDownIcon size={14} strokeWidth={2.5} />
                    </button>
                </div>
            }
        />
    );
}
