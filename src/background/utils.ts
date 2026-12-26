/**
 * Service worker module: utils.
 */
import { DestroyedError } from '@polkadot-api/substrate-client';
import { RPC_TIMEOUT_MS } from '../shared/constants';
import { SILENT_NETWORK_ERROR } from '../shared/tx-messages';

export class TimeoutError extends Error {
    constructor(label: string, timeoutMs: number) {
        super(`${label} timed out after ${Math.round(timeoutMs / 1000)}s`);
        this.name = 'TimeoutError';
    }
}

export function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const timeoutId = setTimeout(() => {
            reject(new TimeoutError(label, timeoutMs));
        }, timeoutMs);

        promise
            .then((value) => {
                clearTimeout(timeoutId);
                resolve(value);
            })
            .catch((err) => {
                clearTimeout(timeoutId);
                reject(err);
            });
    });
}

/** The words of the client for a request made once its line is closed. */
const CLOSED_LINE_ERROR = 'Not connected';

/** What the network answers, or an error that says in the wallet's language that it did not: in time, or before its line closed. */
export async function answered<T>(answer: Promise<T>, label: string, timeoutMs = RPC_TIMEOUT_MS): Promise<T> {
    try {
        return await withTimeout(answer, timeoutMs, label);
    } catch (err) {
        const isClosed = err instanceof DestroyedError || (err instanceof Error && err.message === CLOSED_LINE_ERROR);
        if (isClosed || err instanceof TimeoutError) Object.assign(err, { i18nKey: SILENT_NETWORK_ERROR });
        throw err;
    }
}
