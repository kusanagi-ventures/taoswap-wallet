/**
 * Reusable popup/approval UI: BottomSheet.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { focusFirstElement, keepFocusInside } from '../lib/focusTrap';

interface BottomSheetProps {
    open: boolean;
    onClose: () => void;
    title?: string;
    subtitle?: ComponentChildren;
    footer?: ComponentChildren;
    children: ComponentChildren;
    zIndex?: number | string;
    /** Optional id on the dialog panel for aria-controls from a trigger button. */
    id?: string;
    /** Keep keyboard focus inside the modal while it is open. */
    trapFocus?: boolean;
    /** Allow closing through Escape or backdrop interaction (default: true). */
    dismissible?: boolean;
    /** Override CSS class on the scrollable content area (default: "u-overflow-auto u-p-4 u-flex-1 u-min-w-0"). */
    contentClassName?: string;
    /** Assistive label for the dismissible backdrop (default: "Close dialog"). */
    closeLabel?: string;
}

export function BottomSheet({
    open,
    onClose,
    title,
    subtitle,
    footer,
    children,
    zIndex,
    id,
    trapFocus = true,
    dismissible = true,
    contentClassName,
    closeLabel = 'Close dialog',
}: BottomSheetProps) {
    const sheetRef = useRef<HTMLDivElement>(null);
    const previouslyFocusedRef = useRef<HTMLElement | null>(null);

    useEffect(() => {
        if (!open) return;
        const active = document.activeElement;
        previouslyFocusedRef.current = active instanceof HTMLElement ? active : null;
        return () => {
            previouslyFocusedRef.current?.focus({ preventScroll: true });
            previouslyFocusedRef.current = null;
        };
    }, [open]);

    useEffect(() => {
        if (open) {
            focusFirstElement(sheetRef.current);
        }
    }, [open]);

    if (!open) return null;

    return (
        <div
            onKeyDown={(e: KeyboardEvent) => {
                if (e.key === 'Escape') {
                    e.stopPropagation();
                    if (dismissible) onClose();
                    return;
                }
                if (e.key === 'Tab' && trapFocus) {
                    keepFocusInside(sheetRef.current, e);
                }
            }}
            class="bottom-sheet-wrapper"
            style={zIndex != null ? { zIndex } : undefined}
        >
            {/* Backdrop */}
            {dismissible ? (
                <div
                    role="button"
                    tabIndex={-1}
                    aria-label={closeLabel}
                    onClick={onClose}
                    onKeyDown={(e: KeyboardEvent) => {
                        if (e.key === 'Enter' || e.key === ' ') onClose();
                    }}
                    class="bottom-sheet-backdrop"
                />
            ) : (
                <div class="bottom-sheet-backdrop" />
            )}

            {/* Sheet */}
            <div
                ref={sheetRef}
                id={id}
                role="dialog"
                aria-modal="true"
                aria-label={title || 'Dialog'}
                data-surface="overlay"
                class="bottom-sheet-panel"
            >
                {/* Drag handle */}
                {dismissible && (
                    <div class="u-pt-2 u-flex u-justify-center">
                        <div class="bottom-sheet-handle" />
                    </div>
                )}

                {title && (
                    <div class="u-pt-2 u-pb-2 u-px-4 u-text-center">
                        <div class="u-role-primary u-text-base">{title}</div>
                        {subtitle && <div class="u-text-xs u-color-3">{subtitle}</div>}
                    </div>
                )}

                <div class={contentClassName ?? 'u-overflow-auto u-p-2 u-flex-1 u-min-w-0'} style={{ minHeight: 0 }}>
                    {children}
                </div>
                {footer && <div class="u-px-2 u-pb-2 u-pt-2 u-flex-shrink-0">{footer}</div>}
            </div>
        </div>
    );
}
