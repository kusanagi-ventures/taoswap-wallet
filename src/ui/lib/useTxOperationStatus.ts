/**
 * Popup client utilities: useTxOperationStatus.
 */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { isTerminalTxOperationPhase } from '../../shared/types';
import type { TxOperationStatus } from '../../shared/types';
import { sendMessage } from './api';
import { rememberNetwork } from './order-networks';
import { markTold } from './told-orders';
import { debug, errDetail } from '../../shared/logger';

const DEFAULT_POLL_MS = 1_000;

export interface UseTxOperationStatusParams {
    operationId?: string;
    requestId?: string;
    enabled?: boolean;
    pollMs?: number;
    stopOnTerminal?: boolean;
}

export interface UseTxOperationStatusResult {
    status: TxOperationStatus | null;
    countdownSec: number | null;
    refreshError: string;
}

export function useTxOperationStatus({
    operationId,
    requestId,
    enabled = true,
    pollMs = DEFAULT_POLL_MS,
    stopOnTerminal = true,
}: UseTxOperationStatusParams): UseTxOperationStatusResult {
    const [status, setStatus] = useState<TxOperationStatus | null>(null);
    const [refreshError, setRefreshError] = useState('');
    const [now, setNow] = useState(() => Date.now());

    const normalizedOperationId = operationId?.trim() ?? '';
    const normalizedRequestId = requestId?.trim() ?? '';
    const hasTarget = normalizedOperationId.length > 0 || normalizedRequestId.length > 0;
    const shouldPoll = enabled && hasTarget;
    useEffect(() => {
        setStatus((previous) =>
            !normalizedOperationId && !normalizedRequestId && previous?.dispatchOutcome === 'unknown' ? previous : null,
        );
        setRefreshError('');
    }, [normalizedOperationId, normalizedRequestId]);

    useEffect(() => {
        if (!shouldPoll) return;

        let cancelled = false;
        let timer: number | null = null;
        let isOver = false;

        const refresh = async () => {
            try {
                const next = await sendMessage('get_tx_operation_status', {
                    ...(normalizedOperationId
                        ? { operationId: normalizedOperationId }
                        : { requestId: normalizedRequestId }),
                });
                if (cancelled) return;
                setStatus(next);
                setRefreshError('');
                if (!next) return;
                rememberNetwork(next);
                const wasOver = isOver;
                isOver = isTerminalTxOperationPhase(next.phase);
                // Running, it is told again only if signed again since its end: its sheet may have been closed meanwhile.
                if (isOver || wasOver) markTold(next.operationId, isOver);
                if (!isOver) return;
                if (stopOnTerminal && timer !== null) {
                    clearInterval(timer);
                    timer = null;
                }
            } catch (error) {
                debug('[tx-status]', 'get tx operation status failed', errDetail(error));
                if (cancelled) return;
                setRefreshError(error instanceof Error ? error.message : 'Failed to refresh transaction status.');
            }
        };

        void refresh();
        timer = window.setInterval(
            () => {
                void refresh();
            },
            Math.max(250, pollMs),
        );

        return () => {
            cancelled = true;
            if (timer !== null) {
                clearInterval(timer);
            }
        };
    }, [pollMs, shouldPoll, normalizedOperationId, normalizedRequestId, stopOnTerminal]);

    useEffect(() => {
        if (!status?.deadlineAt) return;
        const timer = window.setInterval(() => {
            setNow(Date.now());
        }, 1_000);
        return () => clearInterval(timer);
    }, [status?.deadlineAt]);

    const countdownSec = useMemo(() => {
        const deadlineAt = status?.deadlineAt;
        if (!deadlineAt) return null;
        return Math.max(0, Math.ceil((deadlineAt - now) / 1000));
    }, [status?.deadlineAt, now]);

    return {
        status,
        countdownSec,
        refreshError,
    };
}
