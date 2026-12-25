/**
 * Popup client utilities: api.
 */
import { i18n } from '../../i18n';
import { resolveTranslation } from '../../i18n/resolve-translation';
import { webext } from '../../platform/browser';
import type { ApiResponse, PopupAction, PopupActionResultMap } from '../../shared/messages';
import { RPC_TIMEOUT_MS } from '../../shared/constants';
import { walletState } from './store';

const NOT_RESPONDING_ERROR = 'Extension is not responding. Please reload the extension.';

/**
 * Worst-case background handler executes 2 sequential RPC calls (each bounded
 * by RPC_TIMEOUT_MS) plus vault I/O overhead (~1× RPC_TIMEOUT_MS).
 */
const SEND_MESSAGE_TIMEOUT_MS = RPC_TIMEOUT_MS * 3;

function sendRuntimeMessage(message: unknown): Promise<unknown> {
    return new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
            if (!settled) {
                settled = true;
                reject(new Error(NOT_RESPONDING_ERROR));
            }
        }, SEND_MESSAGE_TIMEOUT_MS);

        webext.runtime.sendMessage(message, (response: unknown) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            const err = webext.runtime.lastError;
            if (err) {
                reject(new Error(err.message ?? 'Extension messaging failed.'));
                return;
            }
            resolve(response);
        });
    });
}

/** Typed `runtime.sendMessage` to the background for a given `PopupAction`. A refusal is said in the wallet's language. */
export async function sendMessage<A extends PopupAction>(
    action: A,
    payload?: unknown,
): Promise<PopupActionResultMap[A]> {
    const response = (await sendRuntimeMessage({
        channel: 'tao-wallet',
        scope: 'popup',
        action,
        payload,
        genesisHash: walletState.value.network.genesisHash,
    })) as ApiResponse<PopupActionResultMap[A]>;

    if (!response) {
        throw new Error(NOT_RESPONDING_ERROR);
    }

    if (!response.ok) {
        const reason = response.error ?? 'Unknown error';
        const err = Object.assign(new Error(resolveTranslation(reason)), {
            lockedUntil: (response as { lockedUntil?: number }).lockedUntil,
            code: response.errorCode,
            errorCode: response.errorCode,
            opId: response.ledgerOpId,
            ledgerOpId: response.ledgerOpId,
            retryable: response.retryable,
            i18nKey: response.i18nKey ?? (i18n.exists(reason) ? reason : undefined),
        });
        throw err;
    }

    return response.data as PopupActionResultMap[A];
}
