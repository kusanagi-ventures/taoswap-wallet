// @vitest-environment jsdom
/** The passkey tab speaks the language of the wallet, and says why a verification failed. */
import { cleanup, render, screen } from '@testing-library/preact';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import frAccounts from '../../i18n/locales/fr/accounts.json';
import frAuth from '../../i18n/locales/fr/auth.json';
import frCommon from '../../i18n/locales/fr/common.json';
import { setupI18nForTests } from '../../i18n/test-setup';
import { WebAuthnPage } from './WebAuthnPage';

vi.mock('../lib/api', () => ({ sendMessage: async () => ({}) }));

const sent = vi.fn();
const get = vi.fn();

beforeAll(async () => {
    vi.stubGlobal('chrome', { runtime: { sendMessage: sent }, i18n: { getUILanguage: () => 'fr' } });
    vi.stubGlobal('navigator', { credentials: { get } });
    await setupI18nForTests();
    i18n.addResourceBundle('fr', 'accounts', frAccounts);
    i18n.addResourceBundle('fr', 'auth', frAuth);
    i18n.addResourceBundle('fr', 'common', frCommon);
    await i18n.changeLanguage('fr');
    location.hash = encodeURIComponent(JSON.stringify({ op: 'get', credentialId: 'AAAA', salt: 'AAAA' }));
});

afterEach(() => {
    cleanup();
    sent.mockClear();
});

afterAll(() => i18n.changeLanguage('en'));

it('while it waits', () => {
    get.mockReturnValue(new Promise(() => {}));
    render(<WebAuthnPage />);
    expect(screen.getByText(frAuth['passkey.tab.verify'])).toBeTruthy();
    expect(screen.getByText(frAuth['passkey.tab.running'])).toBeTruthy();
    expect(screen.getByText(frAuth['passkey.tab.waiting'])).toBeTruthy();
});

it('when it fails, to the wallet too', async () => {
    get.mockResolvedValue(null);
    render(<WebAuthnPage />);
    expect(await screen.findByText(frAuth['passkey.tab.failed'])).toBeTruthy();
    expect(screen.getByText(frAuth['passkey.verificationCancelled'])).toBeTruthy();
    expect(screen.getByText(frCommon['tryAgain'])).toBeTruthy();
    expect(sent).toHaveBeenCalledWith(expect.objectContaining({ error: frAuth['passkey.verificationCancelled'] }));
});
