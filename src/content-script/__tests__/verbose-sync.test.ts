import { beforeEach, describe, expect, it } from 'vitest';
import { isVerbose, setVerbose } from '../../shared/logger';
import { syncVerboseFromBackgroundResponse } from '../verbose-sync';

describe('content-script verbose logging synchronization', () => {
    beforeEach(() => setVerbose(false));

    it('enables verbose logging only when the background explicitly enables it', () => {
        syncVerboseFromBackgroundResponse({ verboseLogging: true });
        expect(isVerbose()).toBe(true);
    });

    it('fails closed when the response disables or omits the flag', () => {
        setVerbose(true);
        syncVerboseFromBackgroundResponse({ verboseLogging: false });
        expect(isVerbose()).toBe(false);

        setVerbose(true);
        syncVerboseFromBackgroundResponse(undefined);
        expect(isVerbose()).toBe(false);
    });
});
