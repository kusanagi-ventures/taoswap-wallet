import { READ_AGAIN_MS } from '../../shared/constants';
import { catchDebug } from '../../shared/logger';
import { pollWhileVisible } from './poll-while-visible';

interface Reading<T> {
    /** Names it in the log. */
    scope: string;
    /** Gives null for what could not be read. */
    ask: () => Promise<T | null>;
    tell: (value: T | null) => void;
    /** How long a value holds before it is asked again; for good by default. */
    holdsMs?: number;
}

/**
 * Asks at once, then every `READ_AGAIN_MS` while the page is shown until it is read, and tells each answer: a node that was
 * slow or out of reach when a screen opened fills it as soon as it answers. Stopped, it tells nothing more.
 */
export function askUntilRead<T>({ scope, ask, tell, holdsMs = Infinity }: Reading<T>): () => void {
    let isAsking = false;
    let isStopped = false;
    let dueAt = 0;
    const look = async () => {
        if (isAsking || Date.now() < dueAt) return;
        isAsking = true;
        const askedAt = Date.now();
        const value = (await ask().catch(catchDebug(scope, 'read failed'))) ?? null;
        isAsking = false;
        if (isStopped) return;
        if (value !== null) dueAt = askedAt + holdsMs;
        tell(value);
    };
    const stopPolling = pollWhileVisible(() => void look(), READ_AGAIN_MS);
    void look();
    return () => {
        isStopped = true;
        stopPolling();
    };
}
