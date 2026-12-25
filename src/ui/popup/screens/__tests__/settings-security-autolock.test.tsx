// @vitest-environment jsdom
/**
 * Popup screen tests: settings-security-autolock.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../../i18n';
import { makePopupState } from '../../../../test-helpers/popup-state';
import { walletState } from '../../../lib/store';
import { SettingsSecurityAutolock } from '../SettingsSecurityAutolock';

const { sendMessageMock } = vi.hoisted(() => ({ sendMessageMock: vi.fn() }));
vi.mock('../../../lib/api', () => ({ sendMessage: sendMessageMock }));

beforeAll(() => initLanguage());
beforeEach(() => {
    walletState.value = makePopupState({ autoLockMinutes: 5 });
    sendMessageMock.mockImplementation(async (_action: string, { minutes }: { minutes: number }) =>
        makePopupState({ autoLockMinutes: minutes }),
    );
});
afterEach(cleanup);

describe('SettingsSecurityAutolock', () => {
    it.each([
        ['0', 1],
        ['30', 30],
    ])('saves the shortest delay for zero, and any other as typed: %s', async (typed, minutes) => {
        render(<SettingsSecurityAutolock />);
        const input = screen.getByRole('textbox') as HTMLInputElement;
        fireEvent.input(input, { target: { value: typed } });
        fireEvent.click(screen.getByText('Save changes'));

        await waitFor(() => expect(walletState.value.autoLockMinutes).toBe(minutes));
        expect(sendMessageMock).toHaveBeenCalledWith('update_auto_lock', { minutes });
        await waitFor(() => expect(input.value).toBe(String(minutes)));
        expect(screen.queryByText('Save changes')).toBeNull();
    });
});
