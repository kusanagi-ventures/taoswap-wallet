/**
 * Reusable popup/approval UI: MnemonicVerify.
 */
import { useState, useMemo } from 'preact/hooks';
import { Button, Input } from './ui';
import { useTranslation } from '../../i18n/useTranslation';

interface MnemonicVerifyProps {
    words: string[];
    onVerified: () => void;
    disabled?: boolean;
    submitLabel?: string;
    loadingLabel?: string;
}

export function MnemonicVerify({ words, onVerified, disabled, submitLabel, loadingLabel }: MnemonicVerifyProps) {
    const { t } = useTranslation('onboarding');
    const challenges = useMemo(() => {
        const indices = new Set<number>();
        while (indices.size < 3) {
            indices.add(Math.floor(Math.random() * words.length));
        }
        return [...indices].sort((a, b) => a - b);
    }, [words]);

    const [answers, setAnswers] = useState<Record<number, string>>({});
    const [errors, setErrors] = useState<Record<number, boolean>>({});

    const handleInput = (idx: number, value: string) => {
        setAnswers((prev) => ({ ...prev, [idx]: value }));
        setErrors((prev) => ({ ...prev, [idx]: false }));
    };

    const handleVerify = () => {
        const newErrors: Record<number, boolean> = {};
        let allCorrect = true;

        for (const idx of challenges) {
            const answer = (answers[idx] ?? '').trim().toLowerCase();
            if (answer !== words[idx].toLowerCase()) {
                newErrors[idx] = true;
                allCorrect = false;
            }
        }

        setErrors(newErrors);
        if (allCorrect) onVerified();
    };

    const allFilled = challenges.every((idx) => (answers[idx] ?? '').trim().length > 0);

    return (
        <div class="u-flex-col u-gap-4">
            <p class="u-lh-relaxed u-text-sm u-color-2">{t('verify.prompt')}</p>

            <div class="u-flex-col u-gap-3">
                {challenges.map((idx) => (
                    <Input
                        key={idx}
                        id={`mnemonic-word-${idx}`}
                        label={t('verify.wordLabel', { n: idx + 1 })}
                        value={answers[idx] ?? ''}
                        onInput={(e) => handleInput(idx, (e.target as HTMLInputElement).value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') handleVerify();
                        }}
                        autocomplete="off"
                        spellcheck={false}
                        inputClass="u-role-address"
                        error={errors[idx] ? t('verify.incorrectWord') : undefined}
                    />
                ))}
            </div>

            <Button variant="primary" fullWidth onClick={handleVerify} disabled={!allFilled || disabled}>
                {disabled ? (loadingLabel ?? t('verify.creating')) : (submitLabel ?? t('verify.submit'))}
            </Button>
        </div>
    );
}
