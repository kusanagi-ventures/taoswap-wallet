import type { ComponentChildren, JSX, Ref } from 'preact';
import { useRef } from 'preact/hooks';
import { isRovingItemDisabled, nextRovingTarget } from './roving-focus';
import { SurfaceButton } from './SurfaceButton';

type MenuSurfaceRole = 'menu' | 'listbox';
export type MenuItemRole = 'menuitem' | 'menuitemcheckbox' | 'menuitemradio' | 'option';

const MENU_ITEM_SELECTOR = '[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"]';

type MenuSurfaceProps = Omit<JSX.HTMLAttributes<HTMLDivElement>, 'role' | 'data-surface' | 'onKeyDown'> & {
    role: MenuSurfaceRole;
    children: ComponentChildren;
    surfaceRef?: Ref<HTMLDivElement>;
    /** Called for Escape and Tab. Callers close the menu and take focus back to their trigger. */
    onDismiss?: () => void;
};

type MenuItemButtonProps = Omit<JSX.HTMLAttributes<HTMLButtonElement>, 'role' | 'aria-selected' | 'aria-checked'> & {
    role?: MenuItemRole;
    selected?: boolean;
    danger?: boolean;
    disabled?: boolean;
    children: ComponentChildren;
};

/**
 * Shared elevated menu/listbox surface, owning the keyboard behaviour every such surface needs:
 * arrows and Home/End walk the enabled items, Space and Enter activate one. Callers own
 * positioning, and `onDismiss` if the surface can be closed. A caller whose focus lives outside
 * the surface (a combobox driving a listbox from its input) never reaches this handler.
 */
export function MenuSurface({ role, class: cls, children, surfaceRef, onDismiss, ...rest }: MenuSurfaceProps) {
    const ownRef = useRef<HTMLDivElement>(null);

    const handleKeyDown = (event: JSX.TargetedKeyboardEvent<HTMLDivElement>) => {
        const surface = ownRef.current;
        const eventTarget = event.target;
        if (!surface || !(eventTarget instanceof Element)) return;

        if (onDismiss && (event.key === 'Escape' || event.key === 'Tab')) {
            event.preventDefault();
            onDismiss();
            return;
        }

        const source = eventTarget.closest<HTMLElement>(MENU_ITEM_SELECTOR);
        if (!source || !surface.contains(source) || isRovingItemDisabled(source)) return;

        if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
            event.preventDefault();
            source.click();
            return;
        }

        const items = Array.from(surface.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR)).filter(
            (item) => !isRovingItemDisabled(item),
        );
        const target = nextRovingTarget(items, source, event.key);
        if (!target) return;
        event.preventDefault();
        target.focus();
    };

    return (
        <div
            {...rest}
            ref={(node) => {
                ownRef.current = node;
                if (typeof surfaceRef === 'function') surfaceRef(node);
                else if (surfaceRef) surfaceRef.current = node;
            }}
            role={role}
            class={`menu-surface${cls ? ` ${cls}` : ''}`}
            data-surface="overlay"
            onKeyDown={handleKeyDown}
        >
            {children}
        </div>
    );
}

/** Shared menu/listbox row with normal, selected, disabled, and danger states. */
export function MenuItemButton({
    role = 'menuitem',
    selected = false,
    danger = false,
    disabled = false,
    class: cls,
    children,
    ...rest
}: MenuItemButtonProps) {
    const isCheckable = role === 'menuitemcheckbox' || role === 'menuitemradio';
    return (
        <SurfaceButton
            {...rest}
            surface="row"
            role={role}
            aria-selected={role === 'option' ? selected : undefined}
            aria-checked={isCheckable ? selected : undefined}
            selected={selected}
            disabled={disabled}
            class={`menu-item${danger ? ' menu-item--danger' : ''}${cls ? ` ${cls}` : ''}`}
        >
            {children}
        </SurfaceButton>
    );
}
