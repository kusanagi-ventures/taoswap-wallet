/**
 * Roving focus shared by the composite widgets that own a single tab stop: menus, listboxes and
 * radio groups. They differ in what an item is and what activation means, not in how the arrow
 * keys walk the list, so only the traversal lives here.
 */

export function isRovingItemDisabled(item: HTMLElement): boolean {
    return item.matches(':disabled') || item.getAttribute('aria-disabled') === 'true';
}

/**
 * The item a roving key moves focus to, or undefined when the key is not a traversal key.
 * `orientation: 'both'` also accepts the horizontal arrows, as a radio group does.
 */
export function nextRovingTarget(
    items: HTMLElement[],
    current: HTMLElement,
    key: string,
    orientation: 'vertical' | 'both' = 'vertical',
): HTMLElement | undefined {
    const currentIndex = items.indexOf(current);
    if (currentIndex < 0) return undefined;

    const horizontal = orientation === 'both';
    if (key === 'ArrowDown' || (horizontal && key === 'ArrowRight')) {
        return items[(currentIndex + 1) % items.length];
    }
    if (key === 'ArrowUp' || (horizontal && key === 'ArrowLeft')) {
        return items[(currentIndex - 1 + items.length) % items.length];
    }
    if (key === 'Home') return items[0];
    if (key === 'End') return items[items.length - 1];
    return undefined;
}
