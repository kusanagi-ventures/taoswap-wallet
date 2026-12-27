// @vitest-environment jsdom
/** The passkey tab speaks the language of the wallet, and says why a verification failed. */
import { cleanup, render, screen, waitFor } from '@testing-library/preact';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import frAccounts from '../../i18n/locales/fr/accounts.json';
import frAuth from '../../i18n/locales/fr/auth.json';
import frCommon from '../../i18n/locales/fr/common.json';
import { setupI18nForTests } from '../../i18n/test-setup';
import { toBase64 } from '../../shared/base64';
import { WebAuthnPage } from './WebAuthnPage';

vi.mock('../lib/api', () => ({ sendMessage: async () => ({}) }));

const sent = vi.fn();
const get = vi.fn();
const create = vi.fn();

beforeAll(async () => {
    vi.stubGlobal('chrome', { runtime: { sendMessage: sent }, i18n: { getUILanguage: () => 'fr' } });
    vi.stubGlobal('navigator', { userAgent: '', credentials: { get, create } });
    await setupI18nForTests();
    i18n.addResourceBundle('fr', 'accounts', frAccounts);
    i18n.addResourceBundle('fr', 'auth', frAuth);
    i18n.addResourceBundle('fr', 'common', frCommon);
    await i18n.changeLanguage('fr');
});

const asks = (params: object) => (location.hash = encodeURIComponent(JSON.stringify(params)));

beforeEach(() => {
    asks({ op: 'get', credentialId: 'AAAA', salt: 'AAAA' });
});

afterEach(() => {
    cleanup();
    for (const mock of [sent, get, create]) mock.mockReset();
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

describe('an enrolment', () => {
    const output = new Uint8Array(32).fill(7);
    const credential = (prf: object) => ({
        rawId: new Uint8Array([1, 2, 3]).buffer,
        authenticatorAttachment: 'platform',
        response: { getTransports: () => ['internal'] },
        getClientExtensionResults: () => ({ prf }),
    });
    const saltOf = (mock: typeof create) =>
        toBase64(new Uint8Array(mock.mock.calls[0][0].publicKey.extensions.prf.eval.first));

    // Kept with another salt, the output would open nothing at the next unlock.
    it.each([
        ['as it is created', create, { enabled: true, results: { first: output.buffer } }],
        ['only in use', get, { enabled: true }],
    ])('sends the salt that gave the output, from a passkey that answers %s', async (_, answers, created) => {
        create.mockResolvedValue(credential(created));
        get.mockResolvedValue(credential({ results: { first: output.buffer } }));
        asks({ op: 'setup', userId: 'AAAA', deviceOnly: true });
        render(<WebAuthnPage />);
        await waitFor(() => expect(sent).toHaveBeenCalledOnce());
        expect(sent).toHaveBeenCalledWith(
            expect.objectContaining({ ok: true, prfOutput: toBase64(output), prfSalt: saltOf(answers) }),
        );
        expect(get).toHaveBeenCalledTimes(answers === get ? 1 : 0);
    });

    it('leaves security keys out only when asked to', async () => {
        create.mockResolvedValue(credential({ enabled: true, results: { first: output.buffer } }));
        for (const deviceOnly of [true, false]) {
            asks({ op: 'setup', userId: 'AAAA', deviceOnly });
            render(<WebAuthnPage />);
            await waitFor(() => expect(sent).toHaveBeenCalledOnce());
            sent.mockClear();
            cleanup();
        }
        const attachments = create.mock.calls.map(
            ([{ publicKey }]) => publicKey.authenticatorSelection.authenticatorAttachment,
        );
        expect(attachments).toEqual(['platform', undefined]);
    });
});
