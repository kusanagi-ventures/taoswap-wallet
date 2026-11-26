import { useEffect, useRef, useState } from 'preact/hooks';
import type { TxOperationStatus } from '../../shared/types';
import { useTranslation } from '../../i18n/useTranslation';
import { debug, errDetail } from '../../shared/logger';
import { sendMessage } from '../lib/api';
import { Button, CopyButton } from './ui';
import { truncateMiddle } from '../lib/format';

/** Explicit, bounded verification of a saved receipt. This control never starts a transaction. */
export function TxVerificationStatus({
    operation,
    onVerified,
}: {
    operation: TxOperationStatus | null | undefined;
    onVerified?: (operation: TxOperationStatus) => void;
}) {
    const { t } = useTranslation('accounts');
    const [verified, setVerified] = useState<TxOperationStatus | null>(null);
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    const current = useRef(operation?.operationId);
    current.current = operation?.operationId;
    useEffect(() => {
        current.current = operation?.operationId;
        setVerified(null);
        setBusy(false);
        setFailed(false);
        return () => {
            current.current = undefined;
        };
    }, [operation?.operationId]);
    const result = verified ?? operation;
    if (!operation || operation.dispatchOutcome !== 'unknown' || !operation.txHash || !operation.verificationContext)
        return null;
    const refresh = async () => {
        const id = operation.operationId;
        setBusy(true);
        setFailed(false);
        try {
            const next = await sendMessage('get_tx_operation_status', { operationId: id, refresh: true });
            if (current.current === id && next?.operationId === id) {
                setVerified(next);
                onVerified?.(next);
            }
        } catch (error) {
            debug('[tx-status]', 'verification retry failed', errDetail(error));
            if (current.current === id) setFailed(true);
        } finally {
            if (current.current === id) setBusy(false);
        }
    };
    return (
        <div class="u-flex-col u-gap-2" role="status">
            <p class="sheet-text">
                {t(
                    result?.dispatchOutcome === 'success'
                        ? 'messageAuthority.verifiedSuccess'
                        : result?.dispatchOutcome === 'failure'
                          ? 'messageAuthority.verifiedFailure'
                          : 'messageAuthority.verificationUnknown',
                )}
            </p>
            <div class="u-flex u-items-center u-gap-2 u-role-address u-color-2">
                <span>{truncateMiddle(operation.txHash, 10, 8)}</span>
                <CopyButton text={operation.txHash} size="sm" />
            </div>
            {failed && <p class="sheet-text">{t('common:operationFailed')}</p>}
            {result?.dispatchOutcome === 'unknown' && (
                <Button variant="secondary" disabled={busy} onClick={() => void refresh()}>
                    {t('messageAuthority.verify')}
                </Button>
            )}
        </div>
    );
}
