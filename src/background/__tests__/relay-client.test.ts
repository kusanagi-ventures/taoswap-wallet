import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { submitViaRelay } from '../relay-client';

const { TEST_RELAY } = vi.hoisted(() => ({
    TEST_RELAY: {
        submitUrl: 'https://relay.example.invalid/api/relay/submit',
        feeRecipient: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
        feeRao: '210000',
    },
}));
vi.mock('../../shared/constants', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../shared/constants')>()),
    EXTERNAL_RELAY: TEST_RELAY,
}));

vi.mock('../../shared/logger', () => ({
    debug: vi.fn(),
    errDetail: (e: unknown) => String(e),
}));

const AUTHOR = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const CIPHERTEXT = '0xdeadbeef';

describe('submitViaRelay', () => {
    const originalFetch = globalThis.fetch;

    beforeEach(() => {
        globalThis.fetch = vi.fn();
    });

    afterEach(() => {
        globalThis.fetch = originalFetch;
    });

    it('returns success with submissionId and blockHash on HTTP 200', async () => {
        (globalThis.fetch as any).mockResolvedValueOnce({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ submission_id: 'abc123', block_hash: '0xblockhash' }),
        });

        const result = await submitViaRelay(AUTHOR, CIPHERTEXT);
        expect(result).toEqual({
            success: true,
            submissionId: 'abc123',
            blockHash: '0xblockhash',
        });
        expect(globalThis.fetch).toHaveBeenCalledWith(
            expect.stringContaining('/relay/submit'),
            expect.objectContaining({
                method: 'POST',
                body: JSON.stringify({ author: AUTHOR, ciphertext: CIPHERTEXT }),
            }),
        );
    });

    it('returns failure on HTTP 400', async () => {
        (globalThis.fetch as any).mockResolvedValueOnce({
            ok: false,
            status: 400,
            json: () => Promise.resolve({ detail: 'Bad request' }),
        });

        const result = await submitViaRelay(AUTHOR, CIPHERTEXT);
        expect(result.success).toBe(false);
        expect(result.error).toBeDefined();
    });

    it('returns failure when HTTP 200 but no submission_id in response', async () => {
        (globalThis.fetch as any).mockResolvedValueOnce({
            ok: true,
            status: 200,
            json: () => Promise.resolve({}),
        });

        const result = await submitViaRelay(AUTHOR, CIPHERTEXT);
        expect(result.success).toBe(false);
        expect(result.error).toContain('no submission ID');
    });

    it('returns failure with network error message when fetch throws', async () => {
        (globalThis.fetch as any).mockRejectedValueOnce(new Error('Network unreachable'));

        const result = await submitViaRelay(AUTHOR, CIPHERTEXT);
        expect(result.success).toBe(false);
        expect(result.error).toContain('Network error');
    });
});
