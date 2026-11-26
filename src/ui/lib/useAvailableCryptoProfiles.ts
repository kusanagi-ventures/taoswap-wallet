/**
 * Popup client utilities: useAvailableCryptoProfiles.
 */
import { useEffect, useState } from 'preact/hooks';
import type { CryptoProfile } from '../../domain/subtensor-crypto/types';
import { sendMessage } from './api';
import { catchDebug } from '../../shared/logger';

const NO_PROFILES: readonly CryptoProfile[] = [];

/** Profiles the active network accepts now; `null` until the background answers, empty on failure. */
export function useAvailableCryptoProfiles(): readonly CryptoProfile[] | null {
    const [available, setAvailable] = useState<readonly CryptoProfile[] | null>(null);

    useEffect(() => {
        let active = true;
        void sendMessage('get_available_crypto_profiles')
            .then((profiles) => {
                if (active) setAvailable(profiles);
            })
            .catch(
                catchDebug('[crypto-profiles]', 'Key type availability failed', () => {
                    if (active) setAvailable(NO_PROFILES);
                }),
            );
        return () => {
            active = false;
        };
    }, []);

    return available;
}
