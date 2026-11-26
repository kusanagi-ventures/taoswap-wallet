/**
 * Reusable popup/approval UI: PasswordInput.
 */
import { useState, useRef, useEffect, useId } from 'preact/hooks';
import type { PasswordRequirements } from '../../domain/crypto';
import { EyeIcon, EyeOffIcon, CheckIcon, CircleIcon } from './icons';
import { useTranslation } from '../../i18n/useTranslation';

interface PasswordInputProps {
    value: string;
    onInput: (val: string) => void;
    placeholder?: string;
    hint?: string;
    error?: string;
    showStrength?: boolean;
    showRequirements?: boolean;
    requirements?: PasswordRequirements;
    autoFocus?: boolean;
    onEnter?: () => void;
}

const STRENGTH_LEVELS: Array<{ maxScore: number; labelKey: string; color: string }> = [
    { maxScore: 1, labelKey: 'password.strength.weak', color: 'var(--danger)' },
    { maxScore: 2, labelKey: 'password.strength.fair', color: 'var(--warning)' },
    { maxScore: 3, labelKey: 'password.strength.good', color: 'var(--warning)' },
    { maxScore: 4, labelKey: 'password.strength.strong', color: 'var(--success)' },
    { maxScore: 5, labelKey: 'password.strength.veryStrong', color: 'var(--success)' },
];

function getStrength(password: string): { score: number; labelKey: string; color: string } {
    if (!password) return { score: 0, labelKey: '', color: 'var(--bg-3)' };
    let raw = 0;
    if (password.length >= 8) raw++;
    if (password.length >= 14) raw++;
    if (/[a-z]/.test(password) && /[A-Z]/.test(password)) raw++;
    if (/\d/.test(password)) raw++;
    if (/[^a-zA-Z0-9]/.test(password)) raw++;

    const level = STRENGTH_LEVELS.find((l) => raw <= l.maxScore) ?? STRENGTH_LEVELS[STRENGTH_LEVELS.length - 1];
    const percent = raw <= 1 ? 20 : raw === 2 ? 40 : raw === 3 ? 60 : raw === 4 ? 80 : 100;
    return { score: percent, labelKey: level.labelKey, color: level.color };
}

const REQUIREMENT_KEYS: Array<{ key: keyof PasswordRequirements; labelKey: string }> = [
    { key: 'minLength', labelKey: 'password.requirement.minLength' },
    { key: 'hasUppercase', labelKey: 'password.requirement.hasUppercase' },
    { key: 'hasDigit', labelKey: 'password.requirement.hasDigit' },
    { key: 'hasSpecial', labelKey: 'password.requirement.hasSpecial' },
];

export function PasswordInput({
    value,
    onInput,
    placeholder,
    hint,
    error,
    showStrength,
    showRequirements,
    requirements,
    autoFocus,
    onEnter,
}: PasswordInputProps) {
    const { t } = useTranslation('auth');
    const [visible, setVisible] = useState(false);
    const inputRef = useRef<HTMLInputElement>(null);
    const strength = showStrength ? getStrength(value) : null;
    const inputId = useId();

    useEffect(() => {
        if (!autoFocus) return;
        const timer = setTimeout(() => inputRef.current?.focus(), 220);
        return () => clearTimeout(timer);
    }, [autoFocus]);

    return (
        <div class="u-flex-col u-gap-1">
            <div
                class={`password-input-shell field-shell${error ? ' field-shell--error' : ''} u-flex u-min-w-0 u-r-md`}
            >
                <input
                    id={inputId}
                    ref={inputRef}
                    type={visible ? 'text' : 'password'}
                    value={value}
                    onInput={(e) => onInput((e.target as HTMLInputElement).value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' && onEnter) onEnter();
                    }}
                    placeholder={placeholder ?? t('password.defaultPlaceholder')}
                    autocomplete="off"
                    class="u-text-base u-color-1"
                />
                <button
                    type="button"
                    onClick={() => setVisible(!visible)}
                    aria-label={visible ? t('password.hideAriaLabel') : t('password.showAriaLabel')}
                    class="password-input-shell__toggle"
                >
                    {visible ? <EyeIcon size={16} /> : <EyeOffIcon size={16} />}
                </button>
            </div>
            {showStrength && value && strength && (
                <div>
                    <div class="strength-bar">
                        <div
                            class="strength-fill"
                            style={{ width: `${strength.score}%`, background: strength.color }}
                        />
                    </div>
                    <div class="u-text-xs" style={{ color: strength.color, marginTop: 'var(--sp-1)' }}>
                        {strength.labelKey ? t(strength.labelKey) : ''}
                    </div>
                </div>
            )}
            {showRequirements && requirements && (
                <div class="u-flex-col" style={{ gap: 'var(--sp-1)', marginTop: 'var(--sp-1)' }}>
                    {REQUIREMENT_KEYS.map(({ key, labelKey }) => {
                        const met = requirements[key];
                        return (
                            <div key={key} class="u-flex u-items-center" style={{ gap: 'var(--sp-2)' }}>
                                {met ? (
                                    <CheckIcon size={12} color="var(--success)" strokeWidth={2.5} />
                                ) : (
                                    <CircleIcon size={12} color="var(--text-4)" />
                                )}
                                <span class="u-text-xs" style={{ color: met ? 'var(--success)' : 'var(--text-4)' }}>
                                    {t(labelKey)}
                                </span>
                            </div>
                        );
                    })}
                </div>
            )}
            {hint && !error && <span class="u-lh-normal u-text-sm u-color-3 u-text-center">{hint}</span>}
            {error && <span class="u-text-xs u-color-danger">{error}</span>}
        </div>
    );
}
