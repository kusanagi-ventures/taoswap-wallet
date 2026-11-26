/**
 * Reusable popup/approval UI: ContextMenu.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren, CSSProperties, RefObject, TargetedKeyboardEvent } from 'preact';
import { useTranslation } from '../../i18n/useTranslation';
import { CheckIcon, MoreVerticalIcon } from './icons';
import { MenuItemButton, MenuSurface, type MenuItemRole } from './Menu';
import { SelectCheckbox } from './ui';

export interface ContextMenuItem {
    label: string;
    icon?: ComponentChildren;
    trailing?: ComponentChildren;
    checked?: boolean;
    onClick: () => void;
    danger?: boolean;
    hidden?: boolean;
    disabled?: boolean;
}

interface ContextMenuProps {
    items: ContextMenuItem[];
    isOpen: boolean;
    onToggle: () => void;
}

interface ContextMenuPosition {
    top: number;
    right: number;
    maxHeight: number;
}

interface ContextMenuSurfaceProps {
    children: ComponentChildren;
    class?: string;
    id?: string;
    style?: CSSProperties;
    menuRef?: RefObject<HTMLDivElement>;
    onDismiss?: () => void;
}

interface ContextMenuItemButtonProps {
    children: ComponentChildren;
    role?: Extract<MenuItemRole, 'menuitem' | 'menuitemcheckbox' | 'menuitemradio'>;
    checked?: boolean;
    selected?: boolean;
    icon?: ComponentChildren;
    trailing?: ComponentChildren;
    danger?: boolean;
    disabled?: boolean;
    onClick: () => void;
}

// Gap between the trigger and the flipped-down menu; mirrors --sp-1 in tokens.css.
const CONTEXT_MENU_TRIGGER_GAP_PX = 4;
// Breathing room the menu keeps from the top and bottom edges of the window.
const CONTEXT_MENU_VIEWPORT_MARGIN_PX = 8;
// Keeps the menu out of view for the single pre-measurement layout pass so it never paints at a stale position.
const HIDDEN_MENU_STYLE: CSSProperties = { visibility: 'hidden' };

function borderWidth(value: string): number {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : 0;
}

function areMenuPositionsEqual(a: ContextMenuPosition, b: ContextMenuPosition): boolean {
    return a.top === b.top && a.right === b.right && a.maxHeight === b.maxHeight;
}

function getEnabledContextMenuItems(menu: HTMLDivElement): HTMLButtonElement[] {
    return Array.from(
        menu.querySelectorAll<HTMLButtonElement>(
            '[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]',
        ),
    ).filter((item) => !item.disabled && item.getAttribute('aria-disabled') !== 'true');
}

export function ContextMenuSurface({
    children,
    class: className = '',
    id,
    style,
    menuRef,
    onDismiss,
}: ContextMenuSurfaceProps) {
    return (
        <MenuSurface
            surfaceRef={menuRef}
            class={`context-menu${className ? ` ${className}` : ''}`}
            id={id}
            style={style}
            role="menu"
            onDismiss={onDismiss}
        >
            {children}
        </MenuSurface>
    );
}

export function ContextMenuItemButton({
    children,
    role = 'menuitem',
    checked,
    selected,
    icon,
    trailing,
    danger,
    disabled,
    onClick,
}: ContextMenuItemButtonProps) {
    const checkVisible = checked === true || selected === true;
    const reservesCheckColumn = checked !== undefined || selected !== undefined;
    const selectionState = checked ?? selected ?? false;
    const indicator =
        checked !== undefined ? (
            <SelectCheckbox checked={selectionState} />
        ) : checkVisible ? (
            <CheckIcon size={20} color="currentColor" />
        ) : reservesCheckColumn ? null : (
            icon
        );

    return (
        <MenuItemButton
            role={role}
            selected={selectionState}
            danger={danger}
            disabled={disabled}
            class="context-menu-item"
            onClick={(e) => {
                e.stopPropagation();
                if (disabled) return;
                onClick();
            }}
        >
            <span class="context-menu-item__icon">{indicator}</span>
            <span class="context-menu-item__label">{children}</span>
            {trailing && <span class="context-menu-item__trailing">{trailing}</span>}
        </MenuItemButton>
    );
}

export function ContextMenu({ items, isOpen, onToggle }: ContextMenuProps) {
    const { t } = useTranslation('common');
    const menuId = useId();
    const triggerRef = useRef<HTMLButtonElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const initialFocusAppliedRef = useRef(false);
    const [position, setPosition] = useState<ContextMenuPosition | null>(null);
    // Bumped when the window changes size, so the open menu is measured again.
    const [viewportTick, setViewportTick] = useState(0);

    const visibleItems = items.filter((i) => !i.hidden);

    const closeAndRestoreTriggerFocus = (options?: FocusOptions) => {
        onToggle();
        triggerRef.current?.focus(options);
    };

    useLayoutEffect(() => {
        const menu = menuRef.current;
        if (!isOpen) {
            initialFocusAppliedRef.current = false;
            return;
        }
        if (!menu || !position || initialFocusAppliedRef.current) return;

        const menuStyle = getComputedStyle(menu);
        if (menuStyle.visibility === 'hidden' || menuStyle.display === 'none') return;

        const enabledItems = getEnabledContextMenuItems(menu);
        const selectedItem = enabledItems.find(
            (item) =>
                (item.getAttribute('role') === 'menuitemcheckbox' || item.getAttribute('role') === 'menuitemradio') &&
                item.getAttribute('aria-checked') === 'true',
        );
        const initialFocusTarget = selectedItem ?? enabledItems[0];
        if (!initialFocusTarget) return;

        initialFocusAppliedRef.current = true;
        initialFocusTarget.focus();
    }, [isOpen, position, visibleItems.length]);

    useEffect(() => {
        if (!isOpen || !triggerRef.current) return;

        const closeOnClickOutside = (e: MouseEvent) => {
            if (menuRef.current?.contains(e.target as Node)) return;
            if (triggerRef.current?.contains(e.target as Node)) return;
            onToggle();
        };
        const closeOnEscape = (e: KeyboardEvent) => {
            if (e.key !== 'Escape' || e.defaultPrevented) return;
            if (!(e.target instanceof Node)) return;
            // Escape belongs to whoever holds focus, so a surface behind the menu keeps its own.
            // Focus resting on the body belongs to nobody, and the menu is the innermost surface.
            const ownsFocus =
                menuRef.current?.contains(e.target) ||
                triggerRef.current?.contains(e.target) ||
                document.activeElement === document.body;
            if (!ownsFocus) return;
            e.preventDefault();
            closeAndRestoreTriggerFocus();
        };
        // A scroll pulls the menu out from under the focused item, so focus goes back to the
        // trigger rather than to the body — without dragging the view back to it. Focus resting
        // somewhere else (another overlay opened meanwhile) is not this menu's to take.
        const closeOnScroll = () => {
            const active = document.activeElement;
            const ownsFocus =
                (active instanceof Node &&
                    (menuRef.current?.contains(active) || triggerRef.current?.contains(active))) ||
                active === document.body;
            if (ownsFocus) closeAndRestoreTriggerFocus({ preventScroll: true });
            else onToggle();
        };
        // The extension popup is a window Chrome resizes to fit its content, so a balance
        // arriving or a row appearing fires `resize`. Closing the menu there made it look like
        // it never opened at all; the menu is measured again instead.
        const repositionOnResize = () => setViewportTick((tick) => tick + 1);

        document.addEventListener('mousedown', closeOnClickOutside, true);
        document.addEventListener('keydown', closeOnEscape);
        window.addEventListener('resize', repositionOnResize);

        const scrollParent = triggerRef.current.closest('.screen-content');
        scrollParent?.addEventListener('scroll', closeOnScroll);

        return () => {
            document.removeEventListener('mousedown', closeOnClickOutside, true);
            document.removeEventListener('keydown', closeOnEscape);
            window.removeEventListener('resize', repositionOnResize);
            scrollParent?.removeEventListener('scroll', closeOnScroll);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen]);

    useLayoutEffect(() => {
        if (!isOpen || !triggerRef.current || !menuRef.current) {
            setPosition((current) => (current === null ? current : null));
            return;
        }

        const trigger = triggerRef.current.getBoundingClientRect();
        // The height the content wants, not the height it currently has. Once a measurement caps
        // the menu, its box is the cap, and measuring that again would let the menu settle at a
        // stale size and overlap the trigger the next time the window changes.
        const menuStyle = getComputedStyle(menuRef.current);
        const menuHeight =
            menuRef.current.scrollHeight +
            borderWidth(menuStyle.borderTopWidth) +
            borderWidth(menuStyle.borderBottomWidth);
        // The menu takes the side with more room and never more of it than there is, so it can
        // reach neither edge of the window nor the trigger it hangs from. A menu taller than its
        // side scrolls. Granting it more height than the side holds is what used to slide it back
        // over the button that opened it.
        const spaceBelow =
            window.innerHeight - trigger.bottom - CONTEXT_MENU_TRIGGER_GAP_PX - CONTEXT_MENU_VIEWPORT_MARGIN_PX;
        const spaceAbove = trigger.top - CONTEXT_MENU_VIEWPORT_MARGIN_PX;
        const flipUp = menuHeight > spaceBelow && spaceAbove > spaceBelow;
        const available = Math.max(flipUp ? spaceAbove : spaceBelow, 0);
        const height = Math.min(menuHeight, available);
        const next: ContextMenuPosition = {
            top: flipUp ? trigger.top - height : trigger.bottom + CONTEXT_MENU_TRIGGER_GAP_PX,
            right: window.innerWidth - trigger.right,
            maxHeight: available,
        };
        setPosition((current) => (current && areMenuPositionsEqual(current, next) ? current : next));
    }, [isOpen, visibleItems.length, viewportTick]);

    // Walking the items and activating one belong to every menu surface, so MenuSurface owns them.
    // What is left here is what only a menu with a trigger can do: Escape reaches this menu through
    // the document listener above, and Tab would otherwise walk focus out and strand it open.
    const handleKeyDown = (event: TargetedKeyboardEvent<HTMLDivElement>) => {
        const menu = menuRef.current;
        const eventTarget = event.target;
        if (event.key !== 'Tab' || !menu || !(eventTarget instanceof Element)) return;

        if (menu.contains(eventTarget)) {
            event.preventDefault();
            closeAndRestoreTriggerFocus();
            return;
        }
        // Tab away from the trigger of a still-open menu (nothing inside was focusable): close it
        // and let focus move on naturally — an open menu nothing holds cannot be dismissed later.
        if (triggerRef.current?.contains(eventTarget)) onToggle();
    };

    return (
        <div class="u-relative u-flex-shrink-0" onKeyDown={handleKeyDown}>
            <button
                ref={triggerRef}
                type="button"
                onClick={(e) => {
                    e.stopPropagation();
                    onToggle();
                }}
                aria-label={t('moreActions')}
                aria-haspopup="menu"
                aria-controls={menuId}
                aria-expanded={isOpen}
                class="account-action-btn"
            >
                <MoreVerticalIcon size={16} />
            </button>

            {isOpen && (
                <ContextMenuSurface
                    id={menuId}
                    menuRef={menuRef}
                    style={
                        position
                            ? {
                                  top: `${position.top}px`,
                                  right: `${position.right}px`,
                                  maxHeight: `${position.maxHeight}px`,
                              }
                            : HIDDEN_MENU_STYLE
                    }
                >
                    {visibleItems.map((item) => (
                        <ContextMenuItemButton
                            key={item.label}
                            role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
                            checked={item.checked}
                            icon={item.icon}
                            trailing={item.trailing}
                            disabled={item.disabled}
                            danger={item.danger}
                            onClick={() => {
                                closeAndRestoreTriggerFocus();
                                item.onClick();
                            }}
                        >
                            {item.label}
                        </ContextMenuItemButton>
                    ))}
                </ContextMenuSurface>
            )}
        </div>
    );
}
