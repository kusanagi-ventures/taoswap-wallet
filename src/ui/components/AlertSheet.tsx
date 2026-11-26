/**
 * Reusable popup/approval UI: AlertSheet.
 */
import { BottomSheet } from './BottomSheet';
import { Button } from './ui';
import { ErrorCircleIcon, WarningTriangleIcon, InfoCircleIcon } from './icons';
import type { ComponentChildren } from 'preact';

type AlertTone = 'error' | 'warning' | 'info';
export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'ghost-danger' | 'ledger' | 'vault';

interface AlertAction {
    label: string;
    onClick: () => void;
    variant?: ButtonVariant;
    disabled?: boolean;
}

interface AlertSheetProps {
    open: boolean;
    onClose: () => void;
    tone: AlertTone;
    title: string;
    description: string;
    hint?: string;
    actions: AlertAction[];
    zIndex?: number | string;
    children?: ComponentChildren;
}

function toneColors(tone: AlertTone): { fg: string; bg: string } {
    if (tone === 'error') return { fg: 'var(--danger)', bg: 'var(--danger-soft)' };
    if (tone === 'warning') return { fg: 'var(--warning)', bg: 'var(--warning-soft)' };
    return { fg: 'var(--accent)', bg: 'var(--accent-soft)' };
}

function ToneIcon({ tone }: { tone: AlertTone }) {
    if (tone === 'error') {
        return <ErrorCircleIcon size={22} />;
    }
    if (tone === 'warning') {
        return <WarningTriangleIcon size={22} />;
    }
    return <InfoCircleIcon size={22} />;
}

export function AlertSheet({
    open,
    onClose,
    tone,
    title,
    description,
    hint,
    actions,
    zIndex,
    children,
}: AlertSheetProps) {
    const colors = toneColors(tone);

    return (
        <BottomSheet open={open} onClose={onClose} title={title} zIndex={zIndex ?? 'var(--z-sheet-content)'}>
            <div class="u-flex-col u-gap-4">
                <div class="u-flex u-justify-center">
                    <div
                        class="u-flex-center u-r-pill"
                        style={{
                            width: '48px',
                            height: '48px',
                            background: colors.bg,
                            color: colors.fg,
                        }}
                    >
                        <ToneIcon tone={tone} />
                    </div>
                </div>

                <div class="u-flex-col u-gap-2 u-text-center">
                    <div class="u-text-sm u-color-2 u-lh-relaxed">{description}</div>
                    {hint && <div class="u-text-xs u-color-3 u-lh-relaxed">{hint}</div>}
                </div>

                {children}

                <div class="u-flex-col u-gap-2">
                    {actions.map((action, index) => (
                        <Button
                            key={`${action.label}-${index}`}
                            fullWidth
                            variant={action.variant ?? 'secondary'}
                            disabled={action.disabled}
                            onClick={action.onClick}
                        >
                            {action.label}
                        </Button>
                    ))}
                </div>
            </div>
        </BottomSheet>
    );
}
