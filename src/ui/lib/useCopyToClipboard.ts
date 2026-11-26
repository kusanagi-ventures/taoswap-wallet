import { useEffect, useRef, useState } from 'preact/hooks';
import { debug, errDetail } from '../../shared/logger';

const DEFAULT_COPIED_DURATION_MS = 1_000;

interface UseCopyOptions {
    copiedDurationMs?: number;
    onCopyError?: (error: Error) => void;
}

export function useCopyToClipboard(options: UseCopyOptions = {}) {
    const { copiedDurationMs = DEFAULT_COPIED_DURATION_MS, onCopyError } = options;
    const [copied, setCopied] = useState(false);
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        return () => {
            if (timerRef.current) clearTimeout(timerRef.current);
        };
    }, []);

    const copy = async (text: string): Promise<boolean> => {
        try {
            await navigator.clipboard.writeText(text);
            setCopied(true);
            if (timerRef.current) clearTimeout(timerRef.current);
            timerRef.current = setTimeout(() => {
                setCopied(false);
            }, copiedDurationMs);
            return true;
        } catch (error) {
            debug('[clipboard]', 'copy text failed', errDetail(error));
            onCopyError?.(error as Error);
            return false;
        }
    };

    return { copied, copy };
}
