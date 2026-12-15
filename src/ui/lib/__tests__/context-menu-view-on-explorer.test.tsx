/**
 * Wiring tests for the "View on explorer" context-menu item across the account,
 * multisig-overview and pure-proxy builders. These guard the contract the four
 * detail/list screens rely on: when a screen supplies an `onViewOnExplorer`
 * handler (which routes to `openTaoswapPortfolio`), the menu item invokes it with
 * the right argument; when the handler is omitted (e.g. non-Finney networks) the
 * item is hidden.
 */
// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { KIND, type VaultAccountPublicInfo } from '../../../shared/types';
import { i18n } from '../../../i18n';
import { buildAccountContextMenuItems } from '../account-context-menu';
import { buildMultisigOverviewContextMenuItems } from '../multisig-overview-context-menu';
import { buildPureProxyContextMenuItems } from '../pure-proxy-context-menu';

const ADDRESS = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

const ACCOUNT: VaultAccountPublicInfo = {
    id: 'acct_alice',
    label: 'Alice',
    address: ADDRESS,
    createdAt: '2024-01-01T00:00:00.000Z',
    signer: { kind: KIND.software },
};

function viewOnExplorerItem(items: ReturnType<typeof buildAccountContextMenuItems>) {
    const item = items.find((i) => i.label === i18n.t('accounts:menu.viewOnExplorer'));
    expect(item).toBeDefined();
    return item!;
}

describe('account context menu — view on explorer wiring', () => {
    it('invokes onViewOnExplorer with the account address when handler is provided', () => {
        const onViewOnExplorer = vi.fn();
        const item = viewOnExplorerItem(
            buildAccountContextMenuItems(ACCOUNT, { onCopyAddress: vi.fn(), onRename: vi.fn(), onViewOnExplorer }),
        );

        expect(item.hidden).toBe(false);
        item.onClick?.();
        expect(onViewOnExplorer).toHaveBeenCalledTimes(1);
        expect(onViewOnExplorer).toHaveBeenCalledWith(ADDRESS);
    });

    it('hides the item when no onViewOnExplorer handler is provided', () => {
        const item = viewOnExplorerItem(
            buildAccountContextMenuItems(ACCOUNT, { onCopyAddress: vi.fn(), onRename: vi.fn() }),
        );
        expect(item.hidden).toBe(true);
    });
});

describe('multisig overview context menu — view on explorer wiring', () => {
    const baseHandlers = () => ({
        onNewOperation: vi.fn(),
        onProxySetup: vi.fn(),
        onAddFunds: vi.fn(),
        onRename: vi.fn(),
        onCopyAddress: vi.fn(),
        onImportSetup: vi.fn(),
        onShareSetup: vi.fn(),
        onRemoveFromWallet: vi.fn(),
    });

    it('invokes onViewOnExplorer when handler is provided', () => {
        const onViewOnExplorer = vi.fn();
        const item = viewOnExplorerItem(
            buildMultisigOverviewContextMenuItems(ACCOUNT, { ...baseHandlers(), onViewOnExplorer }),
        );

        expect(item.hidden).toBe(false);
        item.onClick?.();
        expect(onViewOnExplorer).toHaveBeenCalledTimes(1);
    });

    it('hides the item when no onViewOnExplorer handler is provided', () => {
        const item = viewOnExplorerItem(buildMultisigOverviewContextMenuItems(ACCOUNT, baseHandlers()));
        expect(item.hidden).toBe(true);
    });
});

describe('pure proxy context menu — view on explorer wiring', () => {
    const baseHandlers = () => ({
        onAddType: vi.fn(),
        onAddFunds: vi.fn(),
        onWithdraw: vi.fn(),
        onRename: vi.fn(),
        onCopyAddress: vi.fn(),
    });

    it('distinguishes funding a proxy from receiving a withdrawal', async () => {
        const { render, cleanup } = await import('@testing-library/preact');
        const handlers = baseHandlers();
        const items = buildPureProxyContextMenuItems(ACCOUNT, handlers);
        const cases = [
            ['accounts:menu.addFunds', handlers.onAddFunds, 'M22 2 15 22 11 13 2 9 22 2z'],
            ['accounts:menu.withdrawFunds', handlers.onWithdraw, 'M7 10 12 15 17 10'],
        ] as const;
        for (const [label, handler, path] of cases) {
            const item = items.find((entry) => entry.label === i18n.t(label))!;
            const view = render(item.icon);
            expect(
                [...view.container.querySelectorAll('path')].some((element) => element.getAttribute('d') === path),
            ).toBe(true);
            const svg = view.container.querySelector('svg')!;
            expect([svg.getAttribute('width'), svg.getAttribute('stroke'), svg.getAttribute('stroke-width')]).toEqual([
                '20',
                'currentColor',
                '1.8',
            ]);
            item.onClick?.();
            expect(handler).toHaveBeenCalledTimes(1);
            cleanup();
        }
    });

    it('invokes onViewOnExplorer when handler is provided', () => {
        const onViewOnExplorer = vi.fn();
        const item = viewOnExplorerItem(
            buildPureProxyContextMenuItems(ACCOUNT, { ...baseHandlers(), onViewOnExplorer }),
        );

        expect(item.hidden).toBe(false);
        item.onClick?.();
        expect(onViewOnExplorer).toHaveBeenCalledTimes(1);
    });

    it('hides the item when no onViewOnExplorer handler is provided', () => {
        const item = viewOnExplorerItem(buildPureProxyContextMenuItems(ACCOUNT, baseHandlers()));
        expect(item.hidden).toBe(true);
    });
});

describe('multisig action icons', () => {
    it('uses the operation, proxy and import drawings on their respective actions', async () => {
        const { render, cleanup } = await import('@testing-library/preact');
        const onNewOperation = vi.fn();
        const onProxySetup = vi.fn();
        const onImportSetup = vi.fn();
        const items = buildMultisigOverviewContextMenuItems(ACCOUNT, {
            onNewOperation,
            onProxySetup,
            onAddFunds: vi.fn(),
            onRename: vi.fn(),
            onCopyAddress: vi.fn(),
            onImportSetup,
            onShareSetup: vi.fn(),
            onRemoveFromWallet: vi.fn(),
        });
        const cases = [
            ['accounts:menu.newOperation', onNewOperation, 'M18.5 16.3v2.4l1.5 1'],
            ['accounts:menu.proxySetup', onProxySetup, 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2'],
            ['accounts:menu.importMultisigSetup', onImportSetup, 'M18.5 14.2v5.8'],
        ] as const;
        for (const [label, handler, path] of cases) {
            const item = items.find((entry) => entry.label === i18n.t(label))!;
            const view = render(item.icon);
            expect(
                [...view.container.querySelectorAll('path')].some((element) => element.getAttribute('d') === path),
            ).toBe(true);
            item.onClick?.();
            expect(handler).toHaveBeenCalledTimes(1);
            cleanup();
        }
    });
});
