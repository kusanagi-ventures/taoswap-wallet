/**
 * Service worker module: utils.
 */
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
