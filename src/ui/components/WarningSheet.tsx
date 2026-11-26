import { useMemo } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { i18n } from '../../i18n';
import { BottomSheet } from './BottomSheet';
import { WarningTriangleIcon } from './icons';
import { Button } from './ui';

interface WarningSheetProps {
    open: boolean;
    onClose: () => void;
    title?: string;
    messages: readonly string[];
}

export function WarningSheet({ open, onClose, title, messages }: WarningSheetProps) {
    const footer = useMemo(
        () => (
            <Button variant="secondary" fullWidth onClick={onClose}>
                {i18n.t('common:done')}
            </Button>
        ),
        [onClose],
    );

    const sheet = (
        <BottomSheet
            open={open}
            onClose={onClose}
            title={title ?? i18n.t('common:warnings')}
            zIndex="var(--z-sheet-content)"
            footer={footer}
            contentClassName="warning-sheet u-overflow-auto u-px-2 u-py-2 u-flex-col u-gap-2 u-flex-1 u-min-w-0"
        >
            {messages.map((message) => (
                <div key={message} class="warning-sheet__row">
                    <WarningTriangleIcon size={16} class="warning-sheet__icon" />
                    <span>{message}</span>
                </div>
            ))}
        </BottomSheet>
    );

    return typeof document === 'undefined' ? sheet : createPortal(sheet, document.body);
}
