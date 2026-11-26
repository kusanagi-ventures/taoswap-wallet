import { setVerbose } from '../shared/logger';

interface VerboseBackgroundResponse {
    verboseLogging?: unknown;
}

/** Fail-closed synchronization from the background-owned logging state. */
export function syncVerboseFromBackgroundResponse(response: VerboseBackgroundResponse | null | undefined): void {
    setVerbose(response?.verboseLogging === true);
}
