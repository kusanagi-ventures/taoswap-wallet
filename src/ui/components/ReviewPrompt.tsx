import { useEffect, useState } from 'preact/hooks';
import { useTranslation } from '../../i18n/useTranslation';
import { STORE_REVIEW_URL } from '../../shared/links';
import { Button, Checkbox } from './ui';
import { CrossIcon, StarFilledIcon, StarIcon } from './icons';
import { REVIEW_PROMPT_STORAGE_KEY } from '../../shared/constants';
import {
    dismissReviewPrompt,
    reviewPromptVisible,
    setReviewPromptDisabled,
    syncReviewPromptPreference,
} from '../lib/review-prompt';

const REVIEW_STARS = [1, 2, 3, 4, 5] as const;

export function ReviewPromptHost({ enabled }: { enabled: boolean }) {
    useEffect(() => {
        if (!enabled) dismissReviewPrompt();
    }, [enabled]);
    useEffect(() => {
        const onStorage = (event: StorageEvent) => {
            if (event.key === REVIEW_PROMPT_STORAGE_KEY || event.key === null) syncReviewPromptPreference();
        };
        window.addEventListener('storage', onStorage);
        return () => window.removeEventListener('storage', onStorage);
    }, []);
    if (!enabled || !STORE_REVIEW_URL || !reviewPromptVisible.value) return null;
    return (
        <div class="review-prompt-host">
            <ReviewPrompt
                reviewUrl={STORE_REVIEW_URL}
                onClose={dismissReviewPrompt}
                onNeverAgain={setReviewPromptDisabled}
            />
        </div>
    );
}

interface ReviewPromptProps {
    reviewUrl: string;
    onClose: () => void;
    onNeverAgain: (checked: boolean) => void;
}

export function ReviewPrompt({ reviewUrl, onClose, onNeverAgain }: ReviewPromptProps) {
    const { t } = useTranslation('common');
    const [hover, setHover] = useState(0);
    const [focus, setFocus] = useState(0);
    const [neverAgain, setNeverAgain] = useState(false);
    const highlighted = hover || focus;

    return (
        <section aria-label={t('reviewPrompt.title')} class="card review-prompt u-flex-col u-gap-2">
            <div class="u-flex u-items-center u-gap-2">
                <div class="u-role-primary u-text-base u-flex-1">{t('reviewPrompt.title')}</div>
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    class="review-prompt__close"
                    aria-label={t('reviewPrompt.close')}
                    onClick={onClose}
                >
                    <CrossIcon size={16} color="var(--text-3)" />
                </Button>
            </div>
            <p class="u-text-xs u-color-2 u-lh-relaxed">{t('reviewPrompt.description')}</p>
            <div class="u-flex u-justify-center u-gap-2" onMouseLeave={() => setHover(0)}>
                {REVIEW_STARS.map((star) => (
                    <a
                        key={star}
                        href={reviewUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        class="review-prompt__star"
                        aria-label={t('reviewPrompt.star', { number: star })}
                        data-highlighted={highlighted >= star}
                        onMouseEnter={() => setHover(star)}
                        onFocus={() => setFocus(star)}
                        onBlur={() => setFocus(0)}
                        onClick={onClose}
                    >
                        {highlighted >= star ? <StarFilledIcon size={32} /> : <StarIcon size={32} />}
                    </a>
                ))}
            </div>
            <Checkbox
                checked={neverAgain}
                onChange={(checked) => {
                    setNeverAgain(checked);
                    onNeverAgain(checked);
                }}
                label={<span class="u-text-xs">{t('reviewPrompt.neverAgain')}</span>}
            />
        </section>
    );
}
