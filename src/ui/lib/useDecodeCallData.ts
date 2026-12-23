import { useEffect, useState } from 'preact/hooks';
import type { DecodedCallInfo } from '../../shared/messages';
import { sendMessage } from './api';
import { catchDebug } from '../../shared/logger';

export interface DecodeResult {
    data: DecodedCallInfo | null;
    loading: boolean;
    error: string | null;
    retry: () => void;
}

/**
 * Fetches and decodes call data hex via the background controller.
 * Pass `null` for hex to skip fetching.
 */
export function useDecodeCallData(hex: string | null, errorMessage: string): DecodeResult {
    const [data, setData] = useState<DecodedCallInfo | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        if (!hex) {
            setData(null);
            setLoading(false);
            setError(null);
            return;
        }
        let stale = false;
        setLoading(true);
        setError(null);
        setData(null);
        sendMessage('decode_call_data', { hex })
            .then((result) => {
                if (stale) return;
                if (!result) setError(errorMessage);
                else setData(result);
            })
            .catch(
                catchDebug('[useDecodeCallData]', 'decode_call_data failed', () => {
                    if (!stale) setError(errorMessage);
                }),
            )
            .finally(() => {
                if (!stale) setLoading(false);
            });
        return () => {
            stale = true;
        };
    }, [hex, errorMessage, attempt]);

    return { data, loading, error, retry: () => setAttempt((count) => count + 1) };
}
