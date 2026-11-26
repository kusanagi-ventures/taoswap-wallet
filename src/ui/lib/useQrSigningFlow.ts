/**
 * Hook: manages the QR signing flow for Polkadot Vault transactions.
 *
 * When a tx operation enters the signing phase for a QR signer account,
 * this hook fetches the UOS payload from the background adapter and exposes
 * it so the UI can render the QrSigningFlow component.
 *
 * The phase sequence for QR signers is:
 *   waiting_user → signing  (transitions almost immediately when signAndSendExtrinsic starts)
 * The adapter creates the UOS payload during `signing` phase, so the hook
 * must trigger on both phases.  The backend's `get_qr_signing_payload`
 * awaits `adapter.payloadReady`, so it's safe to call early.
 */
import { useState, useEffect, useCallback, useRef } from 'preact/hooks';
import { sendMessage } from './api';
import { catchDebug, error as logError } from '../../shared/logger';

const QR_ACTIVE_PHASES = new Set(['waiting_user', 'signing']);

const QR_PAYLOAD_FETCH_FAILED_KEY = 'tx:error.qrPayloadFetchFailed';

interface UseQrSigningFlowOptions {
    operationId: string | null;
    phase: string | undefined;
    isQrSigner: boolean;
    signingTarget?: string;
}

interface UseQrSigningFlowResult {
    /** Whether the QR signing flow should be shown. */
    showQrFlow: boolean;
    /** Hex-encoded UOS payload for QR display. */
    uosPayloadHex: string | null;
    /** Dismiss the QR flow (e.g. user cancelled). */
    dismissQrFlow: () => void;
    /** Re-encode the UOS payload after a v7 toggle change. */
    regeneratePayload: (isV7: boolean) => Promise<void>;
    /** Re-arm the hook after a dismiss, allowing re-fetch on retry. */
    resetForRetry: () => void;
    /** i18n key set when fetching the UOS payload fails; null otherwise. */
    payloadFetchError: string | null;
    /** Clears the fetch error and retries the payload fetch. */
    retryFetchPayload: () => void;
}

export function useQrSigningFlow({
    operationId,
    phase,
    isQrSigner,
    signingTarget,
}: UseQrSigningFlowOptions): UseQrSigningFlowResult {
    const [uosPayloadHex, setUosPayloadHex] = useState<string | null>(null);
    const [dismissed, setDismissed] = useState(false);
    const [payloadFetchError, setPayloadFetchError] = useState<string | null>(null);
    const [fetchAttempt, setFetchAttempt] = useState(0);
    const fetchedForRef = useRef<string | null>(null);
    const regenerateGenRef = useRef(0);
    const lastTargetRef = useRef<string | undefined>(signingTarget);

    const isActivePhase = phase != null && QR_ACTIVE_PHASES.has(phase);

    useEffect(() => {
        if (signingTarget !== lastTargetRef.current) {
            lastTargetRef.current = signingTarget;
            fetchedForRef.current = null;
            setUosPayloadHex(null);
            setPayloadFetchError(null);
        }
    }, [signingTarget]);

    useEffect(() => {
        if (!operationId || !isQrSigner || !isActivePhase || dismissed) {
            return;
        }
        if (fetchedForRef.current === operationId) return;

        let cancelled = false;
        fetchedForRef.current = operationId;

        void sendMessage('get_qr_signing_payload', { requestId: operationId })
            .then((result) => {
                if (!cancelled) setUosPayloadHex(result.uosPayload);
            })
            .catch(
                catchDebug('[QrSigningFlow]', 'get qr signing payload failed', () => {
                    if (!cancelled) {
                        fetchedForRef.current = null;
                        setPayloadFetchError(QR_PAYLOAD_FETCH_FAILED_KEY);
                    }
                }),
            );

        return () => {
            cancelled = true;
        };
    }, [operationId, isActivePhase, isQrSigner, dismissed, signingTarget, fetchAttempt]);

    useEffect(() => {
        if (phase === 'done' || phase === 'error' || !operationId) {
            setUosPayloadHex(null);
            setDismissed(false);
            setPayloadFetchError(null);
            fetchedForRef.current = null;
            regenerateGenRef.current = 0;
        }
    }, [phase, operationId]);

    useEffect(() => {
        if (!isActivePhase) {
            setUosPayloadHex(null);
            setPayloadFetchError(null);
            fetchedForRef.current = null;
            regenerateGenRef.current = 0;
        }
    }, [isActivePhase]);

    const dismissQrFlow = useCallback(() => {
        setDismissed(true);
        setUosPayloadHex(null);
    }, []);

    const resetForRetry = useCallback(() => {
        setDismissed(false);
        fetchedForRef.current = null;
    }, []);

    const retryFetchPayload = useCallback(() => {
        setPayloadFetchError(null);
        fetchedForRef.current = null;
        setFetchAttempt((a) => a + 1);
    }, []);

    const regeneratePayload = useCallback(
        async (isV7: boolean) => {
            if (!operationId) return;
            const gen = ++regenerateGenRef.current;
            try {
                const result = await sendMessage('regenerate_qr_payload', { requestId: operationId, isV7 });
                if (gen === regenerateGenRef.current) {
                    setUosPayloadHex(result.uosPayload);
                }
            } catch (err) {
                logError('[useQrSigningFlow] regenerate failed', err);
                setPayloadFetchError(QR_PAYLOAD_FETCH_FAILED_KEY);
            }
        },
        [operationId],
    );

    return {
        showQrFlow: isQrSigner && isActivePhase && uosPayloadHex !== null && !dismissed,
        uosPayloadHex,
        dismissQrFlow,
        regeneratePayload,
        resetForRetry,
        payloadFetchError,
        retryFetchPayload,
    };
}
