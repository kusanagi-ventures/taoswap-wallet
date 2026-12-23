// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { assertInnerExecutable } from './inner-order';

const SOURCE = { specVersion: '0x25a', transactionVersion: '1', blockHash: '0xanchor', blockNumber: '0x64' };
const chainAt = ({ head = 100, specVersion = 602, transactionVersion = 1, anchor = '0xanchor' }) => ({
    request: vi.fn(async (method: string): Promise<unknown> => {
        if (method === 'state_getRuntimeVersion') return { specVersion, transactionVersion };
        if (method === 'chain_getHeader') return { number: `0x${head.toString(16)}` };
        return anchor;
    }),
});

describe('assertInnerExecutable', () => {
    it('leaves the two blocks the order needs before its last one, 115', async () => {
        await expect(assertInnerExecutable(chainAt({ head: 113 }), SOURCE)).resolves.toBeUndefined();
        await expect(assertInnerExecutable(chainAt({ head: 114 }), SOURCE)).rejects.toThrow('SessionExpired');
    });

    it.each([
        ['an upgraded runtime', { specVersion: 603 }],
        ['another transaction format', { transactionVersion: 2 }],
        ['a block that left the chain', { anchor: '0xother' }],
        ['a node behind the order', { head: 99 }],
    ])('refuses %s', async (_, state) => {
        await expect(assertInnerExecutable(chainAt(state), SOURCE)).rejects.toThrow('SessionExpired');
    });

    it('refuses an order it knows nothing of', async () => {
        await expect(assertInnerExecutable(chainAt({}), undefined)).rejects.toThrow('SessionExpired');
    });
});
