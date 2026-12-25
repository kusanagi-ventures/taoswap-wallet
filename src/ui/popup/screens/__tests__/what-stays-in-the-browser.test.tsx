/** What a deletion and a password change leave in the browser's own files, said where the choice is made. */
// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { setupI18nForTests } from '../../../../i18n/test-setup';
import { ForgotPassword } from '../ForgotPassword';
import { SettingsAccountDelete } from '../SettingsAccountDelete';
import { SettingsSecurityPassword } from '../SettingsSecurityPassword';

vi.mock('../../../lib/api', () => ({ sendMessage: vi.fn() }));

beforeAll(setupI18nForTests);
afterEach(cleanup);

const COPY_AFTER_DELETION =
    "An encrypted copy can stay in the browser's files. If you give this computer away, uninstall the extension too.";

it('says what a deletion leaves, from the settings', () => {
    render(<SettingsAccountDelete />);
    expect(screen.getByText(COPY_AFTER_DELETION)).toBeTruthy();
    expect(screen.getByText(/^This removes your wallet, .* from the extension\. /)).toBeTruthy();
});

it('says it to whoever forgot the password too', () => {
    render(<ForgotPassword />);
    fireEvent.click(screen.getByText('Delete Wallet and Start Over'));
    expect(screen.getByText(COPY_AFTER_DELETION)).toBeTruthy();
    expect(screen.getByText(/will be removed from the extension\.$/)).toBeTruthy();
});

it('says what a new password does not protect', () => {
    render(<SettingsSecurityPassword />);
    expect(
        screen.getByText(
            'If someone may know your current password, move your funds to a new wallet: an earlier copy of this one still opens with it.',
        ),
    ).toBeTruthy();
});
