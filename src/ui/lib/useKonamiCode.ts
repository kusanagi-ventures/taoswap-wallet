/**
 * Hook that detects the Konami Code sequence and fires a callback.
 */
import { useEffect, useRef } from 'preact/hooks';

const KONAMI_SEQUENCE = [
    'ArrowUp',
    'ArrowUp',
    'ArrowDown',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
    'ArrowLeft',
    'ArrowRight',
    'KeyB',
    'KeyA',
] as const;

const SEQUENCE_TIMEOUT_MS = 2000;

export function useKonamiCode(onActivate: () => void): void {
    const callbackRef = useRef(onActivate);
    callbackRef.current = onActivate;

    const buffer = useRef<string[]>([]);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            const target = e.target;
            if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;

            buffer.current.push(e.code);
            if (buffer.current.length > KONAMI_SEQUENCE.length) {
                buffer.current = buffer.current.slice(-KONAMI_SEQUENCE.length);
            }

            if (timer.current) clearTimeout(timer.current);
            timer.current = setTimeout(() => {
                buffer.current = [];
            }, SEQUENCE_TIMEOUT_MS);

            if (
                buffer.current.length === KONAMI_SEQUENCE.length &&
                buffer.current.every((k, i) => k === KONAMI_SEQUENCE[i])
            ) {
                buffer.current = [];
                if (timer.current) clearTimeout(timer.current);
                callbackRef.current();
            }
        };

        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('keydown', handleKeyDown);
            if (timer.current) clearTimeout(timer.current);
        };
    }, []);
}
