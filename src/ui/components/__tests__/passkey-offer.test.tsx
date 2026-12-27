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
import { PrfUnsupportedError } from '../../lib/passkey-setup';

const onDone = vi.fn();

beforeAll(async () => {
    await initLanguage();
});

beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    allowed.mockReturnValue(true);
    available.mockResolvedValue({ available: true, platformAvailable: true });
});

afterEach(cleanup);

describe('PasskeyOffer', () => {
    it('sets the passkey up with the password just typed', async () => {
        performPasskeySetup.mockResolvedValue({ hasVault: true, isLocked: false, passkeyEnabled: true });
        render(<PasskeyOffer password="typed" onDone={onDone} />);
        fireEvent.click(screen.getByText('Enable'));
        await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
        expect(performPasskeySetup).toHaveBeenCalledWith('typed');
        expect(localStorage.getItem(PASSKEY_OFFER_CLOSED_KEY)).toBeNull();
    });

    it('stays up when the finger is not given, and says why it failed otherwise', async () => {
        performPasskeySetup.mockRejectedValueOnce(new DOMException('not allowed', 'NotAllowedError'));
        render(<PasskeyOffer password="typed" onDone={onDone} />);
        fireEvent.click(screen.getByText('Enable'));
        await waitFor(() => expect(screen.getByText('Enable')).toBeTruthy());
        performPasskeySetup.mockRejectedValueOnce(new Error('The vault is busy.'));
        fireEvent.click(screen.getByText('Enable'));
        await waitFor(() => expect(screen.getByText('The vault is busy.')).toBeTruthy());
        expect(onDone).not.toHaveBeenCalled();
    });

    it('says which passkeys the wallet takes when it refuses one', async () => {
        performPasskeySetup.mockRejectedValue(new PrfUnsupportedError());
        render(<PasskeyOffer password="typed" onDone={onDone} />);
        fireEvent.click(screen.getByText('Enable'));
        await waitFor(() => expect(screen.getByText('Incompatible Passkey Provider')).toBeTruthy());
        fireEvent.click(screen.getByText('Go Back'));
        expect(onDone).toHaveBeenCalledTimes(1);
    });

    it('is made until it is declined', async () => {
        expect(await shouldOfferPasskey(false)).toBe(true);
        render(<PasskeyOffer password="typed" onDone={onDone} />);
        fireEvent.click(screen.getByText('Later'));
        expect(onDone).toHaveBeenCalledTimes(1);
        expect(await shouldOfferPasskey(false)).toBe(false);
    });

    it('is not made to a wallet that has a passkey, nor where none can work', async () => {
        expect(await shouldOfferPasskey(true)).toBe(false);
        available.mockResolvedValue({ available: true, platformAvailable: false });
        expect(await shouldOfferPasskey(false)).toBe(false);
        available.mockResolvedValue({ available: true, platformAvailable: true });
        allowed.mockReturnValue(false);
        expect(await shouldOfferPasskey(false)).toBe(false);
    });
});
