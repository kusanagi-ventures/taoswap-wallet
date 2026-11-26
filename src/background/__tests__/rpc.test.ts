/**
 * Unit tests for rpc (src/background/__tests__/rpc.test.ts).
 *
 * wsRpcCall and getFinalizedBlockHeader use PAPI transport (chain/transport.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockPapiRpcCall = vi.fn();
const mockCloseTransport = vi.fn();

vi.mock('../chain/transport', () => ({
    papiRpcCall: (...args: unknown[]) => mockPapiRpcCall(...args),
    closeTransport: () => mockCloseTransport(),
    trackCallStart: vi.fn(),
    trackCallEnd: vi.fn(),
}));

beforeEach(() => {
    vi.resetModules();
    mockPapiRpcCall.mockReset();
    mockCloseTransport.mockReset();
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe('wsRpcCall (PAPI transport)', () => {
    it('delegates to papiRpcCall', async () => {
        mockPapiRpcCall.mockResolvedValueOnce({ result: 42 });
        const { wsRpcCall } = await import('../rpc');

        const result = await wsRpcCall('wss://test:443', 'system_health', []);

        expect(result).toEqual({ result: 42 });
        expect(mockPapiRpcCall).toHaveBeenCalledWith('wss://test:443', 'system_health', [], expect.any(Number));
    });

    it('propagates RPC errors from PAPI transport', async () => {
        mockPapiRpcCall.mockRejectedValueOnce(new Error('RPC failed'));
        const { wsRpcCall } = await import('../rpc');

        await expect(wsRpcCall('wss://test:443', 'bad_method', [])).rejects.toThrow('RPC failed');
    });

    it('accepts custom timeout', async () => {
        mockPapiRpcCall.mockResolvedValueOnce('ok');
        const { wsRpcCall } = await import('../rpc');

        await wsRpcCall('wss://test:443', 'method', [], 5_000);

        expect(mockPapiRpcCall).toHaveBeenCalledWith('wss://test:443', 'method', [], 5_000);
    });
});

describe('getFinalizedBlockHeader', () => {
    it('returns finalized hash and decoded block number', async () => {
        mockPapiRpcCall
            .mockResolvedValueOnce('0xfinalizedhash')
            .mockResolvedValueOnce({ number: '0x1e8480', parentHash: '0xparent' });
        const { getFinalizedBlockHeader } = await import('../rpc');

        const result = await getFinalizedBlockHeader('wss://test:443');

        expect(result).toEqual({ hash: '0xfinalizedhash', number: 2_000_000 });
    });

    it('returns null when the node reports no finalized head', async () => {
        mockPapiRpcCall.mockResolvedValueOnce(null);
        const { getFinalizedBlockHeader } = await import('../rpc');

        const result = await getFinalizedBlockHeader('wss://test:443');

        expect(result).toBeNull();
    });

    it('returns null when the finalized header is unreadable', async () => {
        mockPapiRpcCall.mockResolvedValueOnce('0xfinalizedhash').mockResolvedValueOnce(null);
        const { getFinalizedBlockHeader } = await import('../rpc');

        const result = await getFinalizedBlockHeader('wss://test:443');

        expect(result).toBeNull();
    });

    it('returns null when the header number is not a hex string', async () => {
        mockPapiRpcCall.mockResolvedValueOnce('0xfinalizedhash').mockResolvedValueOnce({ number: 12345 });
        const { getFinalizedBlockHeader } = await import('../rpc');

        const result = await getFinalizedBlockHeader('wss://test:443');

        expect(result).toBeNull();
    });
});

describe('closeConnection', () => {
    it('delegates to closeTransport', async () => {
        const { closeConnection } = await import('../rpc');

        closeConnection();

        expect(mockCloseTransport).toHaveBeenCalledTimes(1);
    });
});
