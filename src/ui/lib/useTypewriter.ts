import { useState, useEffect } from 'preact/hooks';

const TYPING_SPEED_MS = 30;
const ERASING_SPEED_MS = 15;
const PAUSE_AFTER_TYPED_MS = 4000;

/**
 * Cycles through `phrases` with a character-by-character typing/erasing animation.
 * Returns the current visible text.
 *
 * @param phrases - array of strings to cycle through (must be a stable reference)
 * @param options.paused - when true, animation freezes (e.g., when user is interacting)
 * @param options.sequential - when true, phrases are shown in order; when false, random
 */
export function useTypewriter(
    phrases: readonly string[],
    options?: { paused?: boolean; sequential?: boolean },
): string {
    const [displayText, setDisplayText] = useState('');
    const [currentIndex, setCurrentIndex] = useState(0);
    const [isTyping, setIsTyping] = useState(true);

    const paused = options?.paused ?? false;
    const sequential = options?.sequential ?? false;

    useEffect(() => {
        if (paused) return;
        const phrase = phrases[currentIndex];
        if (!phrase) return;

        let timeout: ReturnType<typeof setTimeout>;

        if (isTyping) {
            if (displayText.length < phrase.length) {
                timeout = setTimeout(() => setDisplayText(phrase.slice(0, displayText.length + 1)), TYPING_SPEED_MS);
            } else {
                timeout = setTimeout(() => setIsTyping(false), PAUSE_AFTER_TYPED_MS);
            }
        } else {
            if (displayText.length > 0) {
                timeout = setTimeout(() => setDisplayText(displayText.slice(0, -1)), ERASING_SPEED_MS);
            } else {
                const next = sequential
                    ? (currentIndex + 1) % phrases.length
                    : Math.floor(Math.random() * phrases.length);
                setCurrentIndex(next);
                setIsTyping(true);
            }
        }

        return () => clearTimeout(timeout);
    }, [displayText, isTyping, currentIndex, paused, phrases, sequential]);

    return displayText;
}
