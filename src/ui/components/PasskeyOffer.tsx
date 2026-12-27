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

interface PasskeyOfferProps {
    /** The password that has just opened the wallet. The offer is up as long as there is one. */
    password: string;
    onDone: () => void;
}

export function PasskeyOffer({ password, onDone }: PasskeyOfferProps) {
    const [loading, setLoading] = useState(false);
    const [refused, setRefused] = useState(false);
    const [error, setError] = useState('');

    const enable = async () => {
        if (loading) return;
        setLoading(true);
        setError('');
        try {
            updateState(await performPasskeySetup(password));
            onDone();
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
                open={Boolean(password) && !refused}
                loading={loading}
                error={error}
                onEnable={() => void enable()}
                onDismiss={close}
            />
            <PrfUnsupportedSheet
                open={Boolean(password) && refused}
                loading={loading}
                onRetry={() => void enable()}
                onDismiss={close}
            />
        </>
    );
}
