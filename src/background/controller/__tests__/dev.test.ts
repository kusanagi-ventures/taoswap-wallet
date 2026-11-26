import { beforeEach, describe, expect, it, vi } from 'vitest';

const { removeLocalStorageValue } = vi.hoisted(() => ({
    removeLocalStorageValue: vi.fn(async () => undefined),
}));

vi.mock('../../../platform/storage', () => ({
    removeLocalStorageValue,
}));

import { loadEnabledDevAccounts, type DevControllerContext } from '../dev';

describe('Developer Mode account migration', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('retains the legacy key while the vault is locked', async () => {
        const ctx = {
            vault: { unlockedState: null },
            enabledDevAccounts: new Set(['alice']),
            devSigningKeys: new Map(),
        } as unknown as DevControllerContext;

        await loadEnabledDevAccounts(ctx);

        expect(ctx.enabledDevAccounts).toEqual(new Set());
        expect(removeLocalStorageValue).not.toHaveBeenCalled();
    });
});
