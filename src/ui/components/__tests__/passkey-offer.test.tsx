// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { initLanguage } from '../../../i18n';
import { PASSKEY_OFFER_CLOSED_KEY } from '../../../shared/constants';

const performPasskeySetup = vi.hoisted(() => vi.fn());
const available = vi.hoisted(() => vi.fn());
const allowed = vi.hoisted(() => vi.fn());

vi.mock('../../lib/passkey-setup', async () => ({
    ...(await vi.importActual<typeof import('../../lib/passkey-setup')>('../../lib/passkey-setup')),
    performPasskeySetup,
}));
vi.mock('../../lib/passkey-host', () => ({ isPasskeyUiAllowed: allowed }));
vi.mock('../../../platform/passkey', async () => ({
    ...(await vi.importActual<typeof import('../../../platform/passkey')>('../../../platform/passkey')),
    isPasskeyAvailable: available,
}));

import { PasskeyOffer } from '../PasskeyOffer';
import { shouldOfferPasskey } from '../../lib/passkey-offer';
import { walletState } from '../../lib/store';
import { PrfUnsupportedError } from '../../lib/passkey-setup';

const onDone = vi.fn();

beforeAll(async () => {
    await initLanguage();
});

beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh) Chrome/140.0.0.0');
    allowed.mockReturnValue(true);
    available.mockResolvedValue({ available: true, platformAvailable: true });
});

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

describe('PasskeyOffer', () => {
    it('sets the passkey up for the open wallet, with the sensor of this device alone', async () => {
        performPasskeySetup.mockResolvedValue({ hasVault: true, isLocked: false, passkeyEnabled: true });
        render(<PasskeyOffer onDone={onDone} />);
        fireEvent.click(screen.getByText('Enable'));
        await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
        expect(performPasskeySetup).toHaveBeenCalledWith(undefined, { deviceOnly: true });
        expect(localStorage.getItem(PASSKEY_OFFER_CLOSED_KEY)).toBeNull();
    });

    it('does not go on over a wallet that has locked meanwhile', async () => {
        performPasskeySetup.mockResolvedValue({ hasVault: true, isLocked: true, passkeyEnabled: true });
        render(<PasskeyOffer onDone={onDone} />);
        fireEvent.click(screen.getByText('Enable'));
        await waitFor(() => expect(walletState.value.passkeyEnabled).toBe(true));
        expect(onDone).not.toHaveBeenCalled();
    });

    it('stays up when the finger is not given, and says why it failed otherwise', async () => {
        performPasskeySetup.mockRejectedValueOnce(new DOMException('not allowed', 'NotAllowedError'));
        render(<PasskeyOffer onDone={onDone} />);
        fireEvent.click(screen.getByText('Enable'));
        await waitFor(() => expect(screen.getByText('Enable')).toBeTruthy());
        performPasskeySetup.mockRejectedValueOnce(new Error('The vault is busy.'));
        fireEvent.click(screen.getByText('Enable'));
        await waitFor(() => expect(screen.getByText('The vault is busy.')).toBeTruthy());
        expect(onDone).not.toHaveBeenCalled();
    });

    it('says which passkeys the wallet takes when it refuses one', async () => {
        vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0) Chrome/153.0.0.0');
        performPasskeySetup.mockRejectedValue(new PrfUnsupportedError());
        render(<PasskeyOffer onDone={onDone} />);
        fireEvent.click(screen.getByText('Enable'));
        await waitFor(() => expect(screen.getByText('Incompatible Passkey Provider')).toBeTruthy());
        // A security key is not taken here.
        expect(screen.getByText(/Try again with: Windows Hello, Google Password Manager\.$/)).toBeTruthy();
        expect(screen.queryByText(/System Settings/)).toBeNull();
        fireEvent.click(screen.getByText('Go Back'));
        expect(onDone).toHaveBeenCalledTimes(1);
    });

    it('is made until it is declined', async () => {
        expect(await shouldOfferPasskey(false)).toBe(true);
        render(<PasskeyOffer onDone={onDone} />);
        fireEvent.click(screen.getByText('Later'));
        expect(onDone).toHaveBeenCalledTimes(1);
        expect(await shouldOfferPasskey(false)).toBe(false);
    });

    it('is not made where the browser would forget that it was declined, and still closes there', async () => {
        const refuse = () => {
            throw new DOMException('denied', 'SecurityError');
        };
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(refuse);
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(refuse);
        expect(await shouldOfferPasskey(false)).toBe(false);
        render(<PasskeyOffer onDone={onDone} />);
        fireEvent.click(screen.getByText('Later'));
        expect(onDone).toHaveBeenCalledTimes(1);
    });

    it('is not made to a wallet that has a passkey, nor where none can work', async () => {
        expect(await shouldOfferPasskey(true)).toBe(false);
        available.mockResolvedValue({ available: true, platformAvailable: false });
        expect(await shouldOfferPasskey(false)).toBe(false);
        available.mockResolvedValue({ available: true, platformAvailable: true });
        allowed.mockReturnValue(false);
        expect(await shouldOfferPasskey(false)).toBe(false);
    });

    it('is made on ChromeOS from the version that has a place for the passkey', async () => {
        const agent = vi.spyOn(navigator, 'userAgent', 'get');
        agent.mockReturnValue('Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) Chrome/152.0.0.0');
        expect(await shouldOfferPasskey(false)).toBe(false);
        agent.mockReturnValue('Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) Chrome/153.0.0.0');
        expect(await shouldOfferPasskey(false)).toBe(true);
    });
});
