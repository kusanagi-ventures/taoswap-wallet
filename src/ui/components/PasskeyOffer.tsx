/**
 * Reusable popup/approval UI: PasskeyOffer.
 */
import { useState } from 'preact/hooks';
import { isPasskeyDismissed } from '../../platform/passkey';
import { AUTH_COPY } from '../../shared/constants';
import { debug, errDetail } from '../../shared/logger';
import { closePasskeyOffer } from '../lib/passkey-offer';
import { performPasskeySetup, PrfUnsupportedError } from '../lib/passkey-setup';
import { updateState } from '../lib/store';
import { PasskeySetupPrompt } from './PasskeySetupPrompt';
import { PrfUnsupportedSheet } from './PrfUnsupportedSheet';

/** Offers an unlocked wallet to do without its password, for as long as it is mounted. */
export function PasskeyOffer({ onDone }: { onDone: () => void }) {
    const [loading, setLoading] = useState(false);
    const [refused, setRefused] = useState(false);
    const [error, setError] = useState('');

    const enable = async () => {
        if (loading) return;
        setLoading(true);
        setError('');
        try {
            const state = await performPasskeySetup(undefined, { deviceOnly: true });
            updateState(state);
            // A lock may have fallen meanwhile: its screen is then the one to stay on.
            if (!state.isLocked) onDone();
        } catch (err) {
            debug('[PasskeyOffer]', 'passkey setup failed', errDetail(err));
            setRefused(err instanceof PrfUnsupportedError);
            if (!(err instanceof PrfUnsupportedError) && !isPasskeyDismissed(err)) {
                setError((err as Error).message || AUTH_COPY.enableFailed);
            }
        } finally {
            setLoading(false);
        }
    };

    const close = () => {
        if (loading) return;
        closePasskeyOffer();
        onDone();
    };

    return (
        <>
            <PasskeySetupPrompt
                open={!refused}
                loading={loading}
                error={error}
                onEnable={() => void enable()}
                onDismiss={close}
            />
            <PrfUnsupportedSheet
                deviceOnly
                open={refused}
                loading={loading}
                onRetry={() => void enable()}
                onDismiss={close}
            />
        </>
    );
}
