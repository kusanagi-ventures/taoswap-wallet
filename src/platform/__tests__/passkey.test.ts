// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toBase64 } from '../../shared/base64';
import { abortPendingPasskey, getPasskeyPrfKey, PrfUnsupportedError, setupPasskeyCredential } from '../passkey';

const { tabs, onMessage } = vi.hoisted(() => {
    const event = () => ({ addListener: vi.fn(), removeListener: vi.fn() });
    return { tabs: { create: vi.fn(), remove: vi.fn(), onRemoved: event() }, onMessage: event() };
});
vi.mock('../browser', () => ({ webext: { runtime: { getURL: (path: string) => path, onMessage }, tabs } }));

const create = vi.fn();
const get = vi.fn();
const output = new Uint8Array(32).fill(7);

/** A new credential's authenticator data, as far as the AAGUID that names who keeps it. */
const keptBy = (aaguid: string) => {
    const data = new Uint8Array(55);
    data[32] = 0x40;
    data.set(
        aaguid
            .replaceAll('-', '')
            .match(/../g)!
            .map((byte) => parseInt(byte, 16)),
        37,
    );
    return data.buffer;
};
const ICLOUD = 'fbfc3007-154e-4ecc-8c0b-6e020557d7bd';
const GOOGLE = 'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4';
const CHROME_PROFILE = 'adce0002-35bc-c60a-648b-0b25f1f05503';

const credential = (prf: { enabled?: boolean; results?: { first: ArrayBuffer } }, keeper = ICLOUD) => ({
    rawId: new Uint8Array([1, 2, 3]).buffer,
    authenticatorAttachment: 'platform',
    response: { getTransports: () => ['internal'], getAuthenticatorData: () => keptBy(keeper) },
    getClientExtensionResults: () => ({ prf }),
});

beforeEach(() => {
    vi.stubGlobal('chrome', {
        runtime: { getURL: (path: string) => path },
        storage: { local: { get: async () => ({}), set: async () => undefined } },
    });
    Object.defineProperty(navigator, 'credentials', { configurable: true, value: { create, get } });
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

describe('setupPasskeyCredential', () => {
    it('takes one touch where the passkey answers as it is created', async () => {
        create.mockResolvedValue(credential({ enabled: true, results: { first: output.buffer } }));
        const result = await setupPasskeyCredential();
        const asked = create.mock.calls[0][0].publicKey.extensions.prf.eval.first;
        expect(result.prfOutput).toBe(toBase64(output));
        expect(result.prfSalt).toBe(toBase64(asked));
        expect(get).not.toHaveBeenCalled();
    });

    it('asks again, with the same salt, where it only answers in use', async () => {
        create.mockResolvedValue(credential({ enabled: true }));
        get.mockResolvedValue(credential({ results: { first: output.buffer } }));
        const result = await setupPasskeyCredential();
        const asked = new Uint8Array(get.mock.calls[0][0].publicKey.extensions.prf.eval.first);
        expect(result.prfOutput).toBe(toBase64(output));
        expect(result.prfSalt).toBe(toBase64(asked));
    });

    it('leaves security keys out only when asked to', async () => {
        create.mockResolvedValue(credential({ enabled: true, results: { first: output.buffer } }));
        await setupPasskeyCredential(undefined, true);
        await setupPasskeyCredential();
        const asked = create.mock.calls.map(([{ publicKey }]) => publicKey.authenticatorSelection);
        expect(asked).toEqual([
            { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
            { userVerification: 'required', residentKey: 'discouraged' },
        ]);
    });

    it('refuses a passkey that derives nothing', async () => {
        create.mockResolvedValue(credential({}));
        await expect(setupPasskeyCredential()).rejects.toBeInstanceOf(PrfUnsupportedError);
        expect(get).not.toHaveBeenCalled();
    });

    it('takes a passkey kept by Google once a side panel can show its dialog, never one of the Chrome profile', async () => {
        const browser = vi.spyOn(navigator, 'userAgent', 'get');
        const answers = { enabled: true, results: { first: output.buffer } };
        create.mockResolvedValue(credential(answers, GOOGLE));
        browser.mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/152.0.0.0 Safari/537.36');
        await expect(setupPasskeyCredential()).rejects.toBeInstanceOf(PrfUnsupportedError);
        browser.mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/153.0.0.0 Safari/537.36');
        expect((await setupPasskeyCredential()).prfOutput).toBe(toBase64(output));
        create.mockResolvedValue(credential(answers, CHROME_PROFILE));
        await expect(setupPasskeyCredential()).rejects.toBeInstanceOf(PrfUnsupportedError);
    });
});

describe('getPasskeyPrfKey in the tab of a security key', () => {
    const TAB = 7;
    const ask = () => getPasskeyPrfKey('AQID', new Uint8Array(32), 'cross-platform');

    beforeEach(() => {
        window.history.replaceState(null, '', '/ui/sidepanel/index.html');
        tabs.create.mockResolvedValue({ id: TAB });
        tabs.remove.mockResolvedValue(undefined);
    });
    afterEach(() => window.history.replaceState(null, '', '/'));

    it('gives what the key derives, and closes the tab', async () => {
        const asked = ask();
        await vi.waitFor(() => expect(onMessage.addListener).toHaveBeenCalledOnce());
        const [listen] = onMessage.addListener.mock.calls[0];
        listen({ type: 'webauthn_result', ok: true, prfOutput: toBase64(output) }, { tab: { id: TAB } });
        expect(await asked).toEqual(output);
        expect(tabs.remove.mock.calls).toEqual([[TAB]]);
    });

    it('closes the tab once it is given up, and listens to it no more', async () => {
        const asked = ask();
        const refused = expect(asked).rejects.toMatchObject({ name: 'AbortError' });
        await vi.waitFor(() => expect(onMessage.addListener).toHaveBeenCalledOnce());
        abortPendingPasskey();
        await refused;
        expect(tabs.remove.mock.calls).toEqual([[TAB]]);
        expect(onMessage.removeListener.mock.calls).toEqual(onMessage.addListener.mock.calls);
    });

    it('closes the tab that was still opening', async () => {
        let open!: (tab: object) => void;
        tabs.create.mockReturnValue(new Promise((resolve) => (open = resolve)));
        const asked = ask();
        const refused = expect(asked).rejects.toMatchObject({ name: 'AbortError' });
        await vi.waitFor(() => expect(tabs.create).toHaveBeenCalledOnce());
        abortPendingPasskey();
        open({ id: TAB });
        await refused;
        expect(tabs.remove.mock.calls).toEqual([[TAB]]);
    });
});
