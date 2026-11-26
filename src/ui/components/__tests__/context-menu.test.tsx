/**
 * Unit tests for context-menu (src/ui/components/__tests__/context-menu.test.tsx).
 */
// @vitest-environment jsdom
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { useState } from 'preact/hooks';
import { ContextMenu, ContextMenuItemButton, ContextMenuSurface, type ContextMenuItem } from '../ContextMenu';
import { MenuItemButton, MenuSurface } from '../Menu';

afterEach(cleanup);
afterEach(() => vi.restoreAllMocks());

function makeRect(overrides: Partial<DOMRect>): DOMRect {
    return {
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        width: 0,
        height: 0,
        x: 0,
        y: 0,
        toJSON: () => ({}),
        ...overrides,
    } as DOMRect;
}

function mockMenuGeometry({
    trigger,
    menuHeight,
    viewportHeight = 768,
}: {
    trigger: Partial<DOMRect>;
    menuHeight: number;
    viewportHeight?: number;
}) {
    Object.defineProperty(window, 'innerHeight', { value: viewportHeight, configurable: true });
    Object.defineProperty(window, 'innerWidth', { value: 1024, configurable: true });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        if (this.classList.contains('context-menu')) {
            // A real box is capped by the max-height it was given; jsdom does not do that itself,
            // and without it a test cannot tell a content measurement from a box measurement.
            const cap = Number.parseFloat((this as HTMLElement).style.maxHeight);
            return makeRect({ height: Number.isFinite(cap) ? Math.min(menuHeight, cap) : menuHeight });
        }
        if (this.classList.contains('account-action-btn')) return makeRect(trigger);
        return makeRect({});
    });
    // The component reads the height the content wants, which a capped box no longer reports.
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
        return this.classList.contains('context-menu') ? menuHeight : 0;
    });
}

function makeItems(overrides?: Array<Partial<ContextMenuItem> | undefined>): ContextMenuItem[] {
    return [
        { label: 'Copy', icon: <span>C</span>, onClick: vi.fn(), ...overrides?.[0] },
        { label: 'Rename', icon: <span>R</span>, onClick: vi.fn(), ...overrides?.[1] },
        { label: 'Delete', icon: <span>D</span>, onClick: vi.fn(), danger: true, ...overrides?.[2] },
    ];
}

function ControlledContextMenu({ items = makeItems() }: { items?: ContextMenuItem[] }) {
    const [isOpen, setIsOpen] = useState(true);
    return <ContextMenu items={items} isOpen={isOpen} onToggle={() => setIsOpen((open) => !open)} />;
}

describe('ContextMenu', () => {
    it('links the button trigger to the controlled menu', () => {
        const { rerender } = render(<ContextMenu items={makeItems()} isOpen={false} onToggle={vi.fn()} />);
        const trigger = screen.getByLabelText('More actions');
        const menuId = trigger.getAttribute('aria-controls');

        expect(trigger.getAttribute('type')).toBe('button');
        expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
        expect(trigger.getAttribute('aria-expanded')).toBe('false');
        expect(menuId).toBeTruthy();

        rerender(<ContextMenu items={makeItems()} isOpen={true} onToggle={vi.fn()} />);

        expect(trigger.getAttribute('aria-expanded')).toBe('true');
        expect(trigger.getAttribute('aria-controls')).toBe(menuId);
        expect(screen.getByRole('menu').id).toBe(menuId);
    });

    it('uses distinct menu ids for multiple instances', () => {
        render(
            <>
                <ContextMenu items={makeItems()} isOpen={true} onToggle={vi.fn()} />
                <ContextMenu items={makeItems()} isOpen={true} onToggle={vi.fn()} />
            </>,
        );

        const triggers = screen.getAllByLabelText('More actions');
        const menus = screen.getAllByRole('menu');
        expect(triggers[0].getAttribute('aria-controls')).toBe(menus[0].id);
        expect(triggers[1].getAttribute('aria-controls')).toBe(menus[1].id);
        expect(menus[0].id).not.toBe(menus[1].id);
    });

    it('shows menu items when open', () => {
        render(<ContextMenu items={makeItems()} isOpen={true} onToggle={vi.fn()} />);
        expect(screen.getByText('Copy')).toBeDefined();
        expect(screen.getByText('Rename')).toBeDefined();
        expect(screen.getByText('Delete')).toBeDefined();
    });

    it('hides menu items when closed', () => {
        render(<ContextMenu items={makeItems()} isOpen={false} onToggle={vi.fn()} />);
        expect(screen.queryByText('Copy')).toBeNull();
    });

    it('hides items with hidden: true', () => {
        const items = makeItems();
        items[1].hidden = true;
        render(<ContextMenu items={items} isOpen={true} onToggle={vi.fn()} />);
        expect(screen.queryByText('Rename')).toBeNull();
        expect(screen.getByText('Copy')).toBeDefined();
    });

    it('calls onClick when item clicked', () => {
        const items = makeItems();
        const onToggle = vi.fn();
        render(<ContextMenu items={items} isOpen={true} onToggle={onToggle} />);
        fireEvent.click(screen.getByText('Copy'));
        expect(items[0].onClick).toHaveBeenCalled();
        expect(onToggle).toHaveBeenCalled();
    });

    it('returns focus to the trigger after selecting an item', () => {
        render(<ControlledContextMenu />);
        const trigger = screen.getByLabelText('More actions');

        fireEvent.click(screen.getByRole('menuitem', { name: /Copy/ }));

        expect(screen.queryByRole('menu')).toBeNull();
        expect(document.activeElement).toBe(trigger);
    });

    it('calls onToggle when trigger clicked', () => {
        const onToggle = vi.fn();
        render(<ContextMenu items={makeItems()} isOpen={false} onToggle={onToggle} />);
        fireEvent.click(screen.getByLabelText('More actions'));
        expect(onToggle).toHaveBeenCalled();
    });

    it('focuses a selected checkable item when opened', () => {
        render(<ContextMenu items={makeItems([undefined, { checked: true }])} isOpen={true} onToggle={vi.fn()} />);

        expect(document.activeElement).toBe(screen.getByRole('menuitemcheckbox'));
    });

    it('focuses the first enabled item when no selected checkable item is available', () => {
        render(<ContextMenu items={makeItems([{ disabled: true }])} isOpen={true} onToggle={vi.fn()} />);

        expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: /Rename/ }));
    });

    it('focuses once after positioning and does not steal focus when resize repositions', () => {
        mockMenuGeometry({ trigger: { top: 80, bottom: 100, right: 300 }, menuHeight: 100 });
        const nativeFocus = HTMLElement.prototype.focus;
        const focusRecords: Array<{ label: string; visibility: string }> = [];
        vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement) {
            if (this.getAttribute('role')?.startsWith('menuitem')) {
                const menu = this.closest<HTMLElement>('[role="menu"]');
                focusRecords.push({
                    label: this.textContent ?? '',
                    visibility: menu?.style.visibility ?? 'missing',
                });
            }
            nativeFocus.call(this);
        });

        const { rerender } = render(<ContextMenu items={makeItems()} isOpen={true} onToggle={vi.fn()} />);
        const remove = screen.getByRole('menuitem', { name: /Delete/ });

        expect(focusRecords).toEqual([{ label: 'CCopy', visibility: '' }]);

        remove.focus();
        const callsAfterUserFocus = focusRecords.length;
        mockMenuGeometry({ trigger: { top: 40, bottom: 60, right: 300 }, menuHeight: 100 });
        fireEvent(window, new Event('resize'));

        expect(document.activeElement).toBe(remove);
        expect(focusRecords).toHaveLength(callsAfterUserFocus);

        rerender(<ContextMenu items={makeItems()} isOpen={false} onToggle={vi.fn()} />);
        rerender(<ContextMenu items={makeItems()} isOpen={true} onToggle={vi.fn()} />);

        expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: /Copy/ }));
        expect(focusRecords).toHaveLength(callsAfterUserFocus + 1);
        expect(focusRecords.at(-1)).toEqual({ label: 'CCopy', visibility: '' });
    });

    it('wraps Arrow navigation and skips disabled items', () => {
        render(<ContextMenu items={makeItems([undefined, { disabled: true }])} isOpen={true} onToggle={vi.fn()} />);
        const copy = screen.getByRole('menuitem', { name: /Copy/ });
        const remove = screen.getByRole('menuitem', { name: /Delete/ });

        expect(document.activeElement).toBe(copy);
        fireEvent.keyDown(copy, { key: 'ArrowDown' });
        expect(document.activeElement).toBe(remove);
        fireEvent.keyDown(remove, { key: 'ArrowDown' });
        expect(document.activeElement).toBe(copy);
        fireEvent.keyDown(copy, { key: 'ArrowUp' });
        expect(document.activeElement).toBe(remove);
    });

    it('moves to the first and last enabled items with Home and End', () => {
        render(<ContextMenu items={makeItems([undefined, { disabled: true }])} isOpen={true} onToggle={vi.fn()} />);
        const copy = screen.getByRole('menuitem', { name: /Copy/ });
        const remove = screen.getByRole('menuitem', { name: /Delete/ });

        fireEvent.keyDown(copy, { key: 'End' });
        expect(document.activeElement).toBe(remove);
        fireEvent.keyDown(remove, { key: 'Home' });
        expect(document.activeElement).toBe(copy);
    });

    it('activates an item exactly once with Enter or Space', () => {
        const items = makeItems();
        const onToggle = vi.fn();
        render(<ContextMenu items={items} isOpen={true} onToggle={onToggle} />);
        const copy = screen.getByRole('menuitem', { name: /Copy/ });
        const rename = screen.getByRole('menuitem', { name: /Rename/ });

        fireEvent.keyDown(copy, { key: 'Enter' });
        expect(items[0].onClick).toHaveBeenCalledTimes(1);
        expect(onToggle).toHaveBeenCalledTimes(1);

        fireEvent.keyDown(rename, { key: ' ' });
        expect(items[1].onClick).toHaveBeenCalledTimes(1);
        expect(onToggle).toHaveBeenCalledTimes(2);
    });

    it('closes on Escape and returns focus to its trigger', () => {
        const onToggle = vi.fn();
        render(<ContextMenu items={makeItems()} isOpen={true} onToggle={onToggle} />);
        const trigger = screen.getByLabelText('More actions');
        const firstItem = screen.getByRole('menuitem', { name: /Copy/ });

        expect(document.activeElement).toBe(firstItem);
        fireEvent.keyDown(firstItem, { key: 'Escape' });
        expect(onToggle).toHaveBeenCalledTimes(1);
        expect(document.activeElement).toBe(trigger);
    });

    it('closes on Escape when keyboard navigation returns focus to its trigger', () => {
        render(<ControlledContextMenu />);
        const trigger = screen.getByLabelText('More actions');
        trigger.focus();

        fireEvent.keyDown(trigger, { key: 'Escape' });

        expect(screen.queryByRole('menu')).toBeNull();
        expect(document.activeElement).toBe(trigger);
    });

    it('returns Escape focus to the trigger for the menu that owned focus', () => {
        const firstToggle = vi.fn();
        const secondToggle = vi.fn();
        render(
            <>
                <ContextMenu items={makeItems()} isOpen={true} onToggle={firstToggle} />
                <ContextMenu items={makeItems()} isOpen={true} onToggle={secondToggle} />
            </>,
        );
        const triggers = screen.getAllByLabelText('More actions');
        const firstMenu = screen.getAllByRole('menu')[0];
        const firstItem = firstMenu.querySelector<HTMLButtonElement>('[role="menuitem"]');
        firstItem?.focus();

        fireEvent.keyDown(firstItem as HTMLButtonElement, { key: 'Escape' });

        expect(firstToggle).toHaveBeenCalledTimes(1);
        expect(secondToggle).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(triggers[0]);
    });

    it('applies danger styling to danger items', () => {
        render(<ContextMenu items={makeItems()} isOpen={true} onToggle={vi.fn()} />);
        const deleteBtn = screen.getByText('Delete').closest('button');
        expect(deleteBtn?.className).toContain('menu-item--danger');
    });

    it('sets aria-expanded correctly', () => {
        const { rerender } = render(<ContextMenu items={makeItems()} isOpen={false} onToggle={vi.fn()} />);
        expect(screen.getByLabelText('More actions').getAttribute('aria-expanded')).toBe('false');

        rerender(<ContextMenu items={makeItems()} isOpen={true} onToggle={vi.fn()} />);
        expect(screen.getByLabelText('More actions').getAttribute('aria-expanded')).toBe('true');
    });

    it('preserves outside-click and scroll closing behavior', () => {
        const onOutsideToggle = vi.fn();
        const { unmount } = render(<ContextMenu items={makeItems()} isOpen={true} onToggle={onOutsideToggle} />);

        fireEvent.mouseDown(document.body);
        expect(onOutsideToggle).toHaveBeenCalledTimes(1);
        unmount();

        const onScrollToggle = vi.fn();
        const { container } = render(
            <div class="screen-content">
                <ContextMenu items={makeItems()} isOpen={true} onToggle={onScrollToggle} />
            </div>,
        );
        fireEvent.scroll(container.firstElementChild as Element);
        expect(onScrollToggle).toHaveBeenCalledTimes(1);
    });

    it('hands focus back to the trigger when a scroll closes the menu', () => {
        const { container } = render(
            <div class="screen-content">
                <ContextMenu items={makeItems()} isOpen={true} onToggle={vi.fn()} />
            </div>,
        );
        const item = screen.getAllByRole('menuitem')[0];
        item.focus();
        expect(document.activeElement).toBe(item);

        fireEvent.scroll(container.firstElementChild as Element);

        expect(document.activeElement).toBe(screen.getByLabelText('More actions'));
    });

    it('closes on Tab instead of stranding an open menu behind the page', () => {
        const onToggle = vi.fn();
        render(<ContextMenu items={makeItems()} isOpen={true} onToggle={onToggle} />);
        const item = screen.getAllByRole('menuitem')[0];
        item.focus();

        fireEvent.keyDown(item, { key: 'Tab' });

        expect(onToggle).toHaveBeenCalledTimes(1);
        expect(document.activeElement).toBe(screen.getByLabelText('More actions'));
    });

    it('answers Escape once focus has fallen back to the body', () => {
        const onToggle = vi.fn();
        render(<ContextMenu items={makeItems()} isOpen={true} onToggle={onToggle} />);
        (document.activeElement as HTMLElement | null)?.blur();

        fireEvent.keyDown(document.body, { key: 'Escape' });

        expect(onToggle).toHaveBeenCalledTimes(1);
        expect(document.activeElement).toBe(screen.getByLabelText('More actions'));
    });

    it('yields Escape to an overlay that already handled it', () => {
        const onToggle = vi.fn();
        render(<ContextMenu items={makeItems()} isOpen={true} onToggle={onToggle} />);
        (document.activeElement as HTMLElement | null)?.blur();
        const handled = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true });
        handled.preventDefault();

        document.body.dispatchEvent(handled);

        expect(onToggle).not.toHaveBeenCalled();
    });

    it('closes when Tab leaves the trigger of a menu nothing inside holds', () => {
        const onToggle = vi.fn();
        render(
            <ContextMenu
                items={[{ label: 'Disabled only', disabled: true, onClick: vi.fn() }]}
                isOpen={true}
                onToggle={onToggle}
            />,
        );
        const trigger = screen.getByLabelText('More actions');
        trigger.focus();

        fireEvent.keyDown(trigger, { key: 'Tab' });

        expect(onToggle).toHaveBeenCalledTimes(1);
    });

    it('renders checked items as menu item checkboxes with a trailing slot', () => {
        render(
            <ContextMenu
                items={[
                    {
                        label: 'Include multisig',
                        checked: true,
                        trailing: <span data-testid="count">4</span>,
                        onClick: vi.fn(),
                    },
                ]}
                isOpen={true}
                onToggle={vi.fn()}
            />,
        );

        const item = screen.getByRole('menuitemcheckbox');
        expect(item.getAttribute('aria-checked')).toBe('true');
        expect(item.querySelector('.context-menu-item__icon svg')).not.toBeNull();
        expect(item.querySelector('.context-menu-item__label')?.textContent).toBe('Include multisig');
        expect(item.querySelector('.context-menu-item__trailing')?.textContent).toBe('4');
    });

    it('reserves the checkmark column for unchecked checkbox items', () => {
        render(
            <ContextMenu
                items={[
                    {
                        label: 'Show zero balances',
                        checked: false,
                        onClick: vi.fn(),
                    },
                ]}
                isOpen={true}
                onToggle={vi.fn()}
            />,
        );

        const item = screen.getByRole('menuitemcheckbox');
        expect(item.getAttribute('aria-checked')).toBe('false');
        expect(item.querySelector('.select-checkbox')).not.toBeNull();
        expect(item.querySelector('.select-checkbox--checked')).toBeNull();
        expect(item.querySelector('.context-menu-item__icon svg')).toBeNull();
    });

    it('exposes a shared menu surface for custom triggers', () => {
        render(
            <ContextMenuSurface class="context-menu--custom" style={{ top: '12px', right: '8px' }}>
                <span>Custom item</span>
            </ContextMenuSurface>,
        );

        const menu = screen.getByRole('menu');
        expect(menu.getAttribute('data-surface')).toBe('overlay');
        expect(menu.className).toContain('context-menu');
        expect(menu.className).toContain('context-menu--custom');
        expect((menu as HTMLElement).style.top).toBe('12px');
        expect((menu as HTMLElement).style.right).toBe('8px');
    });

    it('renders selected radio items with the shared selected treatment', () => {
        render(
            <ContextMenuSurface>
                <ContextMenuItemButton role="menuitemradio" selected={true} onClick={vi.fn()}>
                    24H change
                </ContextMenuItemButton>
            </ContextMenuSurface>,
        );

        const item = screen.getByRole('menuitemradio');
        expect(item.getAttribute('aria-checked')).toBe('true');
        expect(item.getAttribute('data-selected')).toBe('true');
        expect(item.querySelector('.context-menu-item__icon svg')).not.toBeNull();
        expect(item.querySelector('.context-menu-item__label')?.textContent).toBe('24H change');
    });

    it('walks and activates its own items, so every menu surface has a keyboard', () => {
        const onSecond = vi.fn();
        render(
            <MenuSurface role="menu">
                <MenuItemButton onClick={vi.fn()}>First</MenuItemButton>
                <MenuItemButton disabled onClick={vi.fn()}>
                    Skipped
                </MenuItemButton>
                <MenuItemButton onClick={onSecond}>Second</MenuItemButton>
            </MenuSurface>,
        );
        const first = screen.getByRole('menuitem', { name: 'First' });
        const second = screen.getByRole('menuitem', { name: 'Second' });
        first.focus();

        fireEvent.keyDown(first, { key: 'ArrowDown' });
        expect(document.activeElement).toBe(second);

        fireEvent.keyDown(second, { key: 'Home' });
        expect(document.activeElement).toBe(first);

        fireEvent.keyDown(first, { key: 'End' });
        expect(document.activeElement).toBe(second);

        fireEvent.keyDown(second, { key: 'Enter' });
        expect(onSecond).toHaveBeenCalledOnce();
    });

    it('reports Escape and Tab to the caller that owns the trigger', () => {
        const onDismiss = vi.fn();
        render(
            <MenuSurface role="menu" onDismiss={onDismiss}>
                <MenuItemButton onClick={vi.fn()}>Only</MenuItemButton>
            </MenuSurface>,
        );
        const item = screen.getByRole('menuitem', { name: 'Only' });

        fireEvent.keyDown(item, { key: 'Escape' });
        fireEvent.keyDown(item, { key: 'Tab' });

        expect(onDismiss).toHaveBeenCalledTimes(2);
    });

    it('uses role-specific selection semantics without aria-pressed for menus and listboxes', () => {
        render(
            <>
                <MenuSurface role="menu">
                    <MenuItemButton role="menuitem" selected>
                        Plain action
                    </MenuItemButton>
                    <MenuItemButton role="menuitemcheckbox" selected>
                        Checked action
                    </MenuItemButton>
                    <MenuItemButton role="menuitemradio" selected>
                        Radio action
                    </MenuItemButton>
                </MenuSurface>
                <MenuSurface role="listbox">
                    <MenuItemButton role="option" selected>
                        Selected option
                    </MenuItemButton>
                </MenuSurface>
            </>,
        );

        const plain = screen.getByRole('menuitem', { name: 'Plain action' });
        const checkbox = screen.getByRole('menuitemcheckbox', { name: 'Checked action' });
        const radio = screen.getByRole('menuitemradio', { name: 'Radio action' });
        const option = screen.getByRole('option', { name: 'Selected option' });

        for (const item of [plain, checkbox, radio, option]) expect(item.getAttribute('aria-pressed')).toBeNull();
        expect(plain.getAttribute('aria-checked')).toBeNull();
        expect(plain.getAttribute('aria-selected')).toBeNull();
        expect(checkbox.getAttribute('aria-checked')).toBe('true');
        expect(radio.getAttribute('aria-checked')).toBe('true');
        expect(option.getAttribute('aria-selected')).toBe('true');
    });

    it('prevents callers from overriding menu selection and surface ownership', () => {
        type ItemProps = Parameters<typeof MenuItemButton>[0];
        type SurfaceProps = Parameters<typeof MenuSurface>[0];
        type ForbiddenItemProps = Extract<keyof ItemProps, 'aria-checked' | 'aria-selected'>;
        type ForbiddenSurfaceProps = Extract<keyof SurfaceProps, 'data-surface'>;
        expectTypeOf<ForbiddenItemProps>().toEqualTypeOf<never>();
        expectTypeOf<ForbiddenSurfaceProps>().toEqualTypeOf<never>();

        const itemOverrides = {
            'aria-checked': 'false',
            'aria-selected': 'false',
        } as Record<string, string>;
        const surfaceOverrides = { 'data-surface': 'card' } as Record<string, string>;
        render(
            <MenuSurface role="listbox" {...surfaceOverrides}>
                <MenuItemButton role="option" selected {...itemOverrides}>
                    Owned option
                </MenuItemButton>
            </MenuSurface>,
        );

        const listbox = screen.getByRole('listbox');
        const option = screen.getByRole('option', { name: 'Owned option' });
        expect(listbox.getAttribute('data-surface')).toBe('overlay');
        expect(option.getAttribute('aria-selected')).toBe('true');
        expect(option.getAttribute('aria-checked')).toBeNull();
    });

    it('positions the menu below the trigger using the measured menu height', () => {
        mockMenuGeometry({ trigger: { top: 80, bottom: 100, right: 300 }, menuHeight: 100 });
        render(<ContextMenu items={makeItems()} isOpen={true} onToggle={vi.fn()} />);

        const menu = screen.getByRole('menu') as HTMLElement;
        expect(menu.style.top).toBe('104px');
        expect(menu.style.right).toBe('724px');
        expect(menu.style.visibility).toBe('');
    });

    it('flips the menu above the trigger when it would overflow the viewport bottom', () => {
        mockMenuGeometry({ trigger: { top: 740, bottom: 760, right: 300 }, menuHeight: 100 });
        render(<ContextMenu items={makeItems()} isOpen={true} onToggle={vi.fn()} />);

        const menu = screen.getByRole('menu') as HTMLElement;
        expect(menu.style.top).toBe('640px');
        expect(menu.style.right).toBe('724px');
    });

    it('keeps a menu taller than the window on screen instead of flipping it out of view', () => {
        // A ten item menu under a header trigger in a short popup. Flipping it above the trigger
        // would put it at a negative top, where it reads as "the menu does not open".
        mockMenuGeometry({ trigger: { top: 5, bottom: 37, right: 372 }, menuHeight: 372, viewportHeight: 400 });
        render(<ContextMenu items={makeItems()} isOpen={true} onToggle={vi.fn()} />);

        const menu = screen.getByRole('menu') as HTMLElement;
        expect(Number.parseInt(menu.style.top, 10)).toBeGreaterThanOrEqual(0);
        expect(menu.style.top).toBe('41px');
        expect(menu.style.maxHeight).toBe('351px');
    });

    it('never puts a flipped menu above the top edge of the window', () => {
        mockMenuGeometry({ trigger: { top: 120, bottom: 152, right: 372 }, menuHeight: 372, viewportHeight: 200 });
        render(<ContextMenu items={makeItems()} isOpen={true} onToggle={vi.fn()} />);

        const menu = screen.getByRole('menu') as HTMLElement;
        expect(Number.parseInt(menu.style.top, 10)).toBeGreaterThanOrEqual(0);
    });

    it('stays open when the window resizes, and takes the new position', () => {
        // The extension popup is a window Chrome resizes to fit its content, so `resize` fires
        // while the menu is open. Closing it there is what made the menu look like it never
        // opened: the click landed, and the menu was gone before it painted.
        mockMenuGeometry({ trigger: { top: 80, bottom: 100, right: 300 }, menuHeight: 100 });
        const onToggle = vi.fn();
        render(<ContextMenu items={makeItems()} isOpen={true} onToggle={onToggle} />);

        expect((screen.getByRole('menu') as HTMLElement).style.top).toBe('104px');

        mockMenuGeometry({ trigger: { top: 40, bottom: 60, right: 300 }, menuHeight: 100 });
        fireEvent(window, new Event('resize'));

        expect(onToggle).not.toHaveBeenCalled();
        const menu = screen.getByRole('menu') as HTMLElement;
        expect(menu).toBeTruthy();
        expect(menu.style.top).toBe('64px');
    });

    it('keeps the menu inside a window too short for its minimum height', () => {
        // The minimum height is there to keep a cramped menu usable; it must not become the reason
        // the menu hangs over an edge.
        mockMenuGeometry({ trigger: { top: 5, bottom: 37, right: 372 }, menuHeight: 372, viewportHeight: 140 });
        render(<ContextMenu items={makeItems()} isOpen={true} onToggle={vi.fn()} />);

        const menu = screen.getByRole('menu') as HTMLElement;
        const top = Number.parseInt(menu.style.top, 10);
        const maxHeight = Number.parseInt(menu.style.maxHeight, 10);
        expect(top).toBeGreaterThanOrEqual(0);
        expect(top + maxHeight).toBeLessThanOrEqual(140);
    });

    it('does not let a capped menu drift over the trigger when room opens up', () => {
        // Once the menu is capped, its box is the cap. Measuring that box instead of the content
        // would place a flipped menu by a stale height and run it down across the trigger.
        mockMenuGeometry({ trigger: { top: 300, bottom: 332, right: 372 }, menuHeight: 372, viewportHeight: 400 });
        render(<ContextMenu items={makeItems()} isOpen={true} onToggle={vi.fn()} />);

        const flipped = screen.getByRole('menu') as HTMLElement;
        expect(Number.parseInt(flipped.style.top, 10)).toBe(8);

        // The window grows and the trigger reflows further down, so more room opens above.
        mockMenuGeometry({ trigger: { top: 500, bottom: 532, right: 372 }, menuHeight: 372, viewportHeight: 700 });
        fireEvent(window, new Event('resize'));

        const menu = screen.getByRole('menu') as HTMLElement;
        const top = Number.parseInt(menu.style.top, 10);
        const maxHeight = Number.parseInt(menu.style.maxHeight, 10);
        expect(top + Math.min(372, maxHeight)).toBeLessThanOrEqual(500);
    });

    it('never lays the menu over the trigger it hangs from', () => {
        // A window too short for a comfortable menu is still not a reason to cover the button that
        // opened it: the menu takes the room its side has and scrolls inside it.
        mockMenuGeometry({ trigger: { top: 5, bottom: 37, right: 372 }, menuHeight: 372, viewportHeight: 140 });
        render(<ContextMenu items={makeItems()} isOpen={true} onToggle={vi.fn()} />);

        const menu = screen.getByRole('menu') as HTMLElement;
        const top = Number.parseInt(menu.style.top, 10);
        const maxHeight = Number.parseInt(menu.style.maxHeight, 10);
        expect(top).toBeGreaterThanOrEqual(37);
        expect(top + maxHeight).toBeLessThanOrEqual(140);
    });

    it('keeps the resolved position stable across re-renders with unchanged geometry', () => {
        mockMenuGeometry({ trigger: { top: 80, bottom: 100, right: 300 }, menuHeight: 100 });
        const { rerender } = render(<ContextMenu items={makeItems()} isOpen={true} onToggle={vi.fn()} />);

        expect((screen.getByRole('menu') as HTMLElement).style.top).toBe('104px');

        rerender(<ContextMenu items={makeItems()} isOpen={true} onToggle={vi.fn()} />);
        expect((screen.getByRole('menu') as HTMLElement).style.top).toBe('104px');
    });
});
