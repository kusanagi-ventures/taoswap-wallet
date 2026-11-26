import { describe, expect, it, vi, beforeEach } from 'vitest';

vi.mock('../../../platform/browser', () => ({
    webext: {
        storage: { local: { get: vi.fn(), set: vi.fn(), remove: vi.fn() }, session: { get: vi.fn(), set: vi.fn() } },
    },
}));

vi.mock('../../rpc', () => ({
    wsRpcCall: vi.fn(),
}));

vi.mock('../../../shared/logger', () => ({
    debug: vi.fn(),
    error: vi.fn(),
    errDetail: vi.fn((err: unknown) => err),
    catchDebug: vi.fn((_t: string, _m: string, fallback?: (e: unknown) => void) => (e: unknown) => {
        fallback?.(e);
    }),
}));

import { resolveBlockTime } from '../settings';
import { wsRpcCall } from '../../rpc';
import { DEFAULT_BLOCK_TIME_SECONDS } from '../../../shared/constants';

const mockWsRpcCall = vi.mocked(wsRpcCall);

beforeEach(() => {
    vi.clearAllMocks();
});

describe('resolveBlockTime', () => {
    it('parses SCALE-encoded u64 LE for 12000ms (12 seconds)', async () => {
        // 12000 = 0x2EE0 → LE bytes: E0 2E 00 00 00 00 00 00
        mockWsRpcCall.mockResolvedValueOnce('0xe02e000000000000');
        const result = await resolveBlockTime('wss://example.com');
        expect(result).toBe(12);
    });

    it('parses SCALE-encoded u64 LE for 6000ms (6 seconds)', async () => {
        // 6000 = 0x1770 → LE bytes: 70 17 00 00 00 00 00 00
        mockWsRpcCall.mockResolvedValueOnce('0x7017000000000000');
        const result = await resolveBlockTime('wss://example.com');
        expect(result).toBe(6);
    });

    it('parses SCALE-encoded u64 LE for 24000ms (24 seconds)', async () => {
        // 24000 = 0x5DC0 → LE bytes: C0 5D 00 00 00 00 00 00
        mockWsRpcCall.mockResolvedValueOnce('0xc05d000000000000');
        const result = await resolveBlockTime('wss://example.com');
        expect(result).toBe(24);
    });

    it('returns default when wsRpcCall throws', async () => {
        mockWsRpcCall.mockRejectedValueOnce(new Error('connection refused'));
        const result = await resolveBlockTime('wss://example.com');
        expect(result).toBe(DEFAULT_BLOCK_TIME_SECONDS);
    });

    it('returns default when result is null', async () => {
        mockWsRpcCall.mockResolvedValueOnce(null);
        const result = await resolveBlockTime('wss://example.com');
        expect(result).toBe(DEFAULT_BLOCK_TIME_SECONDS);
    });

    it('returns default when hex is too short', async () => {
        mockWsRpcCall.mockResolvedValueOnce('0xe02e');
        const result = await resolveBlockTime('wss://example.com');
        expect(result).toBe(DEFAULT_BLOCK_TIME_SECONDS);
    });

    it('returns default when parsed value is 0', async () => {
        mockWsRpcCall.mockResolvedValueOnce('0x0000000000000000');
        const result = await resolveBlockTime('wss://example.com');
        expect(result).toBe(DEFAULT_BLOCK_TIME_SECONDS);
    });

    it('returns default when parsed value exceeds max slot duration', async () => {
        // 700000ms = 0x000AAE60 → LE: 60 AE 0A 00 00 00 00 00
        mockWsRpcCall.mockResolvedValueOnce('0x60ae0a0000000000');
        const result = await resolveBlockTime('wss://example.com');
        expect(result).toBe(DEFAULT_BLOCK_TIME_SECONDS);
    });

    it('calls wsRpcCall with correct parameters', async () => {
        mockWsRpcCall.mockResolvedValueOnce('0xe02e000000000000');
        await resolveBlockTime('wss://test-node.io');
        expect(mockWsRpcCall).toHaveBeenCalledWith(
            'wss://test-node.io',
            'state_call',
            ['AuraApi_slot_duration', '0x'],
            expect.any(Number),
        );
    });

    it('handles extra trailing bytes gracefully', async () => {
        // 12000ms LE with extra trailing data
        mockWsRpcCall.mockResolvedValueOnce('0xe02e000000000000abcdef');
        const result = await resolveBlockTime('wss://example.com');
        expect(result).toBe(12);
    });

    it('preserves sub-second precision for fast chains (250ms)', async () => {
        // 250 = 0xFA → LE bytes: FA 00 00 00 00 00 00 00
        mockWsRpcCall.mockResolvedValueOnce('0xfa00000000000000');
        const result = await resolveBlockTime('wss://example.com');
        expect(result).toBe(0.25);
    });
});
