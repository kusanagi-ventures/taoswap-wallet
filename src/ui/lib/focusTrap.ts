/**
 * Shared keyboard focus helpers for modal surfaces.
 */

const FOCUSABLE_SELECTOR =
    'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])';

export function getFocusableElements(root: HTMLElement | null): HTMLElement[] {
    if (!root) return [];
    return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (element) => !element.hidden && element.getAttribute('aria-hidden') !== 'true',
    );
}

export function focusFirstElement(root: HTMLElement | null): void {
    getFocusableElements(root)[0]?.focus({ preventScroll: true });
}

export function keepFocusInside(root: HTMLElement | null, event: KeyboardEvent): void {
    const focusable = getFocusableElements(root);
    if (focusable.length === 0) {
        event.preventDefault();
        root?.focus({ preventScroll: true });
        return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const activeElement = document.activeElement;

    if (!root?.contains(activeElement)) {
        event.preventDefault();
        first.focus({ preventScroll: true });
        return;
    }

    if (event.shiftKey && activeElement === first) {
        event.preventDefault();
        last.focus({ preventScroll: true });
    } else if (!event.shiftKey && activeElement === last) {
        event.preventDefault();
        first.focus({ preventScroll: true });
    }
}
