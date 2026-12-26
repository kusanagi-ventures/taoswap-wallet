/**
 * The transaction started before this window opened: it goes on without the window it was started in.
 */
import type { ComponentProps } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { isTerminalTxOperationPhase, type TxOperationStatus } from '../../shared/types';
import { useTranslation } from '../../i18n/useTranslation';
import { resolveTranslation } from '../../i18n/resolve-translation';
import { walletState } from '../lib/store';
import { useTxOperationStatus } from '../lib/useTxOperationStatus';
import { AlertSheet } from './AlertSheet';
import { TxProgressInline } from './TxProgressInline';

type AlertWords = Pick<ComponentProps<typeof AlertSheet>, 'tone' | 'title' | 'description'>;

function stageOf({ phase, dispatchOutcome, txHash, verificationContext }: TxOperationStatus) {
    if (!isTerminalTxOperationPhase(phase)) return 'running';
    if (dispatchOutcome === 'unknown' && txHash && verificationContext) return 'unverified';
    return phase === 'done' ? 'done' : 'failed';
}

export function EarlierOrderSheet() {
    const { t } = useTranslation('tx');
    const [openedAt] = useState(Date.now);
    const [order, setOrder] = useState({ operationId: '', isClosed: true });
    const [verified, setVerified] = useState<TxOperationStatus | null>(null);
    const { isLocked, unseenOrder } = walletState.value;
    const { status } = useTxOperationStatus({ operationId: order.isClosed ? '' : order.operationId });

    useEffect(() => {
        if (!unseenOrder || unseenOrder.askedAt >= openedAt) return;
        const { operationId } = unseenOrder;
        setOrder((shown) =>
            shown.isClosed && shown.operationId !== operationId ? { operationId, isClosed: false } : shown,
        );
    }, [unseenOrder?.operationId, order.isClosed]);

    const operation = status && verified?.operationId === status.operationId ? verified : status;
    if (!operation || order.isClosed || isLocked) return null;

    const close = () => setOrder({ ...order, isClosed: true });
    const words: Record<ReturnType<typeof stageOf>, AlertWords> = {
        running: { tone: 'info', title: t('earlier.running'), description: t('earlier.wait') },
        unverified: { tone: 'warning', title: t('staking:transferUnverifiedTitle'), description: '' },
        done: {
            tone: 'info',
            title: t('earlier.done'),
            description: resolveTranslation(
                operation === verified ? 'accounts:messageAuthority.verifiedSuccess' : operation.message,
            ),
        },
        failed: { tone: 'error', title: t('earlier.failed'), description: resolveTranslation(operation.error) },
    };

    return (
        <AlertSheet
            open
            onClose={close}
            {...words[stageOf(operation)]}
            actions={[{ label: t('common:close'), onClick: close }]}
        >
            <TxProgressInline txOperation={operation} isBlocking={false} onVerified={setVerified} />
        </AlertSheet>
    );
}
