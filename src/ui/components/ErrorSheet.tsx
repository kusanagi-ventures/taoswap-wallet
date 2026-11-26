import type { TxOperationStatus } from '../../shared/types';
import { TxVerificationStatus } from './TxVerificationStatus';
/**
 * Reusable popup/approval UI: ErrorSheet.
 */
import { AlertSheet } from './AlertSheet';
import { useTranslation } from '../../i18n/useTranslation';

interface ErrorSheetProps {
    txOperation?: TxOperationStatus | null;
    error: string;
    onClose: () => void;
    title?: string;
}

export function ErrorSheet({ error, onClose, title, txOperation }: ErrorSheetProps) {
    const { t } = useTranslation('common');
    return (
        <AlertSheet
            open={!!error}
            onClose={onClose}
            zIndex={510}
            tone="error"
            title={title ?? t('error')}
            description={error}
            actions={[{ label: 'OK', variant: 'secondary', onClick: onClose }]}
        >
            <TxVerificationStatus operation={txOperation} />
        </AlertSheet>
    );
}
