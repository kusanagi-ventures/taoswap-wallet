/**
 * The transactions started before this window opened or was unlocked, told one after the other: they go on without the
 * screens that asked for them.
 */
import type { ComponentProps } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { isTerminalTxOperationPhase, type PopupState, type TxOperationStatus } from '../../shared/types';
import { truncateMiddle } from '../../shared/utils';
import { i18n } from '../../i18n';
import { useTranslation } from '../../i18n/useTranslation';
import { resolveTranslation } from '../../i18n/resolve-translation';
import { walletState } from '../lib/store';
import { useTxOperationStatus } from '../lib/useTxOperationStatus';
import { AlertSheet } from './AlertSheet';
import { TxProgressInline } from './TxProgressInline';

type StateWords = Pick<ComponentProps<typeof AlertSheet>, 'tone' | 'title'> & { text: string };

/** A press that comes sooner was made for what the sheet said before, such as the second one of a double click. */
const UNREAD_MS = 500;

function stageOf({ phase, dispatchOutcome, txHash, verificationContext }: TxOperationStatus) {
    if (!isTerminalTxOperationPhase(phase)) return 'running';
    if (dispatchOutcome === 'unknown' && txHash && verificationContext) return 'unverified';
    return phase === 'done' ? 'done' : 'failed';
}

/** The transaction in a line, as its review showed it. An account keeps its address, as two may share a label. */
function nameOf({ summary }: TxOperationStatus, accounts: PopupState['accounts']): string {
    const { words = [], party = '' } = summary ?? {};
    const label = accounts.find(({ address }) => address === party)?.label;
    return [...words.map(resolveTranslation), label, truncateMiddle(party, 8, 6)].filter(Boolean).join(' · ');
}

export function EarlierOrderSheet() {
    const { t } = useTranslation('tx');
    const openedAt = useRef(0);
    const saidAt = useRef(0);
    const [operationId, setOperationId] = useState('');
    const [closed, setClosed] = useState<string[]>([]);
    const [verified, setVerified] = useState<TxOperationStatus | null>(null);
    const { accounts, isLocked, unseenOrders } = walletState.value;
    // An order read is one told, and a locked wallet shows none.
    const { status } = useTxOperationStatus({ operationId: isLocked ? '' : operationId });
    const operation = [verified, status].find((known) => known?.operationId === operationId);
    const isUnseen = unseenOrders?.some((order) => order.operationId === operationId);

    // An unlock opens the window again: the lock took away the screens that followed the orders.
    useEffect(() => {
        openedAt.current = Date.now();
        setClosed([]);
    }, [isLocked]);

    useEffect(() => {
        if (operation || isUnseen) return;
        const next = unseenOrders?.find(
            (order) => order.askedAt < openedAt.current && !closed.includes(order.operationId),
        );
        if (next) setOperationId(next.operationId);
    }, [unseenOrders, operation, closed, isLocked]);

    useLayoutEffect(() => {
        saidAt.current = performance.now();
    }, [operation && stageOf(operation)]);

    if (!operation || isLocked) return null;

    const close = () => {
        if (performance.now() - saidAt.current < UNREAD_MS) return;
        setClosed([...closed, operationId]);
        setOperationId('');
    };
    const states: Record<ReturnType<typeof stageOf>, StateWords> = {
        running: { tone: 'info', title: t('earlier.running'), text: t('earlier.wait') },
        unverified: { tone: 'warning', title: t('staking:transferUnverifiedTitle'), text: '' },
        done: { tone: 'info', title: t('earlier.done'), text: resolveTranslation(operation.message) },
        failed: { tone: 'error', title: t('earlier.failed'), text: resolveTranslation(operation.error) },
    };
    const { text, ...state } = states[stageOf(operation)];
    const time = new Date(operation.askedAt!).toLocaleString(i18n.language, {
        dateStyle: 'medium',
        timeStyle: 'medium',
    });

    return (
        <AlertSheet
            open
            onClose={close}
            {...state}
            description={nameOf(operation, accounts)}
            hint={t('earlier.started', { time })}
            actions={[{ label: t('common:close'), onClick: close }]}
        >
            {text && <p class="sheet-text u-text-center">{text}</p>}
            <TxProgressInline txOperation={operation} isBlocking={false} onVerified={setVerified} />
        </AlertSheet>
    );
}
