import { useEffect, useRef } from 'preact/hooks';
import { i18n } from '../../i18n';
import { focusFirstElement } from '../lib/focusTrap';
import { BottomSheet } from './BottomSheet';
import { WarningCallout } from './WarningCallout';
import { Button } from './ui';

export type SecretClipboardWarningKind = 'recoveryPhrase' | 'hexSeed';

interface SecretClipboardWarningContentProps {
    secretKind: SecretClipboardWarningKind;
    onAcknowledge: () => void;
}

interface SecretClipboardWarningSheetProps extends SecretClipboardWarningContentProps {
    open: boolean;
}

function warningMessage(secretKind: SecretClipboardWarningKind): string {
    return secretKind === 'hexSeed'
        ? i18n.t('common:secretClipboardWarning.hexSeed')
        : i18n.t('common:secretClipboardWarning.recoveryPhrase');
}

export function SecretClipboardWarningContent({ secretKind, onAcknowledge }: SecretClipboardWarningContentProps) {
    const contentRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        focusFirstElement(contentRef.current);
    }, []);

    return (
        <div ref={contentRef} class="u-flex-col u-gap-4">
            <WarningCallout messages={[warningMessage(secretKind)]} />
            <Button variant="primary" fullWidth onClick={onAcknowledge}>
                {i18n.t('common:secretClipboardWarning.acknowledge')}
            </Button>
        </div>
    );
}

export function SecretClipboardWarningSheet({ open, secretKind, onAcknowledge }: SecretClipboardWarningSheetProps) {
    return (
        <BottomSheet
            open={open}
            onClose={onAcknowledge}
            title={i18n.t('common:secretClipboardWarning.title')}
            dismissible={false}
        >
            <SecretClipboardWarningContent secretKind={secretKind} onAcknowledge={onAcknowledge} />
        </BottomSheet>
    );
}
