/**
 * SavantFooterInput — reusable "Ask Savant" text input with typewriter animation.
 * Used on Home and Unlock screens.
 */
import { useEffect, useId, useRef, useState } from 'preact/hooks';
import { useTypewriter } from '../lib/useTypewriter';
import { SavantIcon, SendMessageIcon } from '../components/icons';
import { taoAppSavantUrl, TAO_APP_SAVANT_MATCH_PATTERNS } from '../../shared/links';
import { openOrFocusTab } from '../lib/tabs';
import { useTranslation } from '../../i18n/useTranslation';
import { TOUR_TARGETS } from '../tour/tourTargets';

export function SavantFooterInput() {
    const { t } = useTranslation('home');
    const inputId = useId();
    const inputRef = useRef<HTMLInputElement>(null);
    const [query, setQuery] = useState('');
    const [isFocused, setIsFocused] = useState(false);
    const [isHovered, setIsHovered] = useState(false);

    const phrases = t<string[]>('savantPhrases', { returnObjects: true });
    const displayText = useTypewriter(phrases, { paused: isFocused || !!query });

    useEffect(() => {
        if (isFocused && inputRef.current) {
            inputRef.current.focus();
        }
    }, [isFocused]);

    const handleSubmit = () => {
        const q = query.trim() || displayText.trim();
        if (!q) return;
        void openOrFocusTab({
            url: taoAppSavantUrl(q),
            matchUrl: TAO_APP_SAVANT_MATCH_PATTERNS,
            navigateOnReuse: true,
            logTag: '[savant]',
        });
        setQuery('');
    };

    return (
        <div class="u-flex-shrink-0 u-pb-2" data-tour-id={TOUR_TARGETS.homeFirstAccount.savant}>
            <div class="savant-pulse u-text-xs u-mb-1 u-px-1 u-flex u-items-center u-justify-center u-gap-1">
                <SavantIcon size={12} />
                {t('askSavant')}
            </div>
            <div
                class="field-shell savant-field-shell u-flex u-items-center u-gap-2 u-px-3 u-py-2 u-r-md"
                data-focused={isFocused ? 'true' : undefined}
                data-hovered={isHovered ? 'true' : undefined}
                onMouseEnter={() => setIsHovered(true)}
                onMouseLeave={() => setIsHovered(false)}
                onClick={() => {
                    if (isFocused) inputRef.current?.focus();
                    else setIsFocused(true);
                }}
            >
                <div class="u-flex-1 u-flex u-items-center u-overflow-hidden u-min-w-0 u-relative">
                    {isFocused ? (
                        <input
                            id={inputId}
                            ref={inputRef}
                            type="text"
                            aria-label={t('savantInputAriaLabel')}
                            value={query}
                            onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') handleSubmit();
                            }}
                            onFocus={() => setIsFocused(true)}
                            onBlur={() => setIsFocused(false)}
                            placeholder={t('savantPlaceholder')}
                            class="savant-input u-flex-1 u-text-sm u-min-w-0 u-color-1"
                        />
                    ) : (
                        <button
                            type="button"
                            aria-label={t('savantInputAriaLabel')}
                            class="savant-placeholder u-text-sm u-color-2 u-truncate u-min-w-0"
                            onClick={() => setIsFocused(true)}
                        >
                            {displayText}
                        </button>
                    )}
                </div>

                <button
                    onClick={(e) => {
                        e.stopPropagation();
                        handleSubmit();
                    }}
                    aria-label={t('askSavant')}
                    class="savant-submit u-flex-center u-flex-shrink-0 u-cursor-pointer"
                    data-active={isHovered || isFocused ? 'true' : undefined}
                >
                    <SendMessageIcon size={14} color="var(--accent)" />
                </button>
            </div>
        </div>
    );
}
