/**
 * Popup client utilities: usePasskeyReady.
 */
import { useState, useEffect } from 'preact/hooks';
import { isPasskeyAvailable } from '../../platform/passkey';
import { sendMessage } from './api';
import { isPasskeyUiAllowed } from './passkey-host';
import { debug, errDetail } from '../../shared/logger';
import { AUTHENTICATOR_TYPE, type AuthenticatorType } from '../../shared/constants';

export interface PasskeyReadyState {
    ready: boolean;
    credentialId: string | null;
    prfSalt: string | null;
    authenticatorType: AuthenticatorType | null;
}

export function usePasskeyReady(): PasskeyReadyState {
    const [state, setState] = useState<PasskeyReadyState>({
        ready: false,
        credentialId: null,
        prfSalt: null,
        authenticatorType: null,
    });

    useEffect(() => {
        if (!isPasskeyUiAllowed()) return;
        void (async () => {
            try {
                const [availability, info] = await Promise.all([isPasskeyAvailable(), sendMessage('get_passkey_info')]);
                if (availability.available && info.enabled && info.credentialId && info.prfSalt) {
                    setState({
                        ready: true,
                        credentialId: info.credentialId,
                        prfSalt: info.prfSalt,
                        authenticatorType: info.authenticatorType ?? AUTHENTICATOR_TYPE.PLATFORM,
                    });
                }
            } catch (err) {
                debug('[passkey]', 'passkey ready check failed', errDetail(err));
            }
        })();
    }, []);

    return state;
}
