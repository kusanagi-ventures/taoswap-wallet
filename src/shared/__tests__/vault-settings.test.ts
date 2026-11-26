import { beforeEach, describe, expect, it, vi } from 'vitest';

const getLocalStorageValueMock = vi.fn();
const setLocalStorageValueMock = vi.fn();

vi.mock('../../platform/storage', () => ({
    getLocalStorageValue: (...args: unknown[]) => getLocalStorageValueMock(...args),
    setLocalStorageValue: (...args: unknown[]) => setLocalStorageValueMock(...args),
}));

import { isVaultV7Enabled, setVaultV7Enabled } from '../vault-settings';
import { STORAGE_KEYS } from '../constants';

describe('vault-settings', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('isVaultV7Enabled returns true when storage returns null (default on)', async () => {
        getLocalStorageValueMock.mockResolvedValueOnce(null);
        expect(await isVaultV7Enabled()).toBe(true);
        expect(getLocalStorageValueMock).toHaveBeenCalledWith(STORAGE_KEYS.vaultV7Enabled);
    });

    it('isVaultV7Enabled returns false when storage returns false', async () => {
        getLocalStorageValueMock.mockResolvedValueOnce(false);
        expect(await isVaultV7Enabled()).toBe(false);
    });

    it('isVaultV7Enabled returns true when storage returns true', async () => {
        getLocalStorageValueMock.mockResolvedValueOnce(true);
        expect(await isVaultV7Enabled()).toBe(true);
    });

    it('setVaultV7Enabled(true) writes true to storage', async () => {
        setLocalStorageValueMock.mockResolvedValueOnce(undefined);
        await setVaultV7Enabled(true);
        expect(setLocalStorageValueMock).toHaveBeenCalledWith(STORAGE_KEYS.vaultV7Enabled, true);
    });

    it('setVaultV7Enabled(false) writes false to storage', async () => {
        setLocalStorageValueMock.mockResolvedValueOnce(undefined);
        await setVaultV7Enabled(false);
        expect(setLocalStorageValueMock).toHaveBeenCalledWith(STORAGE_KEYS.vaultV7Enabled, false);
    });
});
