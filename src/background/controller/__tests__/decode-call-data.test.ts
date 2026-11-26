import { describe, expect, it, vi, beforeEach } from 'vitest';

vi.mock('../../../platform/browser', () => ({ webext: {} }));

const mockChainHandle = {
    decodeCall: vi.fn(),
    decodeCallRecursive: vi.fn(),
    endpoint: 'wss://test',
    genesisHash: '0x01',
    specVersion: 1,
    transactionVersion: 1,
    getMetadataHex: vi.fn(() => '0x'),
    buildCall: vi.fn(),
    buildBatchAll: vi.fn(),
    flattenBatch: vi.fn(),
    getConstant: vi.fn(),
    decodeCallFromPayload: vi.fn(),
    decodeModuleError: vi.fn(),
    getSignerPayload: vi.fn(),
    assembleSignedExtrinsic: vi.fn(),
    getFeeEstimate: vi.fn(),
    getNonce: vi.fn(),
    ensureAlive: vi.fn(),
    submitExtrinsic: vi.fn(),
    submitAndWatch: vi.fn(),
    subscribe: vi.fn(),
    getBlockEvents: vi.fn(async () => []),
    getStorage: vi.fn(),
    runtimeCall: vi.fn(),
    request: vi.fn(),
    getMetadataAtBlock: vi.fn(async () => '0x'),
    getPalletIndex: vi.fn(() => 0),
    disconnect: vi.fn(),
};

const chain = mockChainHandle as unknown as ChainHandle;

vi.mock('../../chain', () => {
    class CallDecodeError extends Error {
        constructor(public readonly reason: string) {
            super(`Call decode failed: ${reason}`);
            this.name = 'CallDecodeError';
        }
    }
    return {
        getChainHandle: vi.fn(() => Promise.resolve(mockChainHandle)),
        CallDecodeError,
    };
});

vi.mock('../../rpc', () => ({
    wsRpcCall: vi.fn(),
    closeConnection: vi.fn(),
}));

vi.mock('../../signing', () => ({
    signAndSendExtrinsic: vi.fn(),
}));

vi.mock('../../signing/engine-papi', () => ({
    signAndSendExtrinsic: vi.fn(),
}));

vi.mock('../../proxy-chain', () => ({
    wrapCallForProxyOrAnnounce: vi.fn(),
    estimateProxyTransferFee: vi.fn(),
    buildProxyCallDataOrAnnounce: vi.fn(),
    getAnnouncementDepositInfo: vi.fn(),
}));

vi.mock('../tx-ops', () => ({
    buildProgressCallback: vi.fn(),
}));

vi.mock('../../../shared/logger', () => ({
    debug: vi.fn(),
    errDetail: vi.fn((e: unknown) => String(e)),
    catchDebug: vi.fn(),
}));

import { decodeCallData, decodeCallInfo } from '../extrinsic';
import type { ControllerContext } from '../context';
import type { ChainHandle } from '../../chain';

const ctx = {
    requireInitialized: vi.fn(),
    vault: { unlockedState: { settings: { network: { rpcEndpoint: 'wss://test' } } } },
    lastNetwork: { rpcEndpoint: 'wss://test' },
} as unknown as ControllerContext;

beforeEach(() => {
    vi.clearAllMocks();
});

describe('decodeCallData via ChainHandle', () => {
    it('decodes a simple call with no inner calls', async () => {
        mockChainHandle.decodeCallRecursive.mockReturnValue({
            palletName: 'Balances',
            methodName: 'transfer_keep_alive',
            args: { dest: '5abc', value: '123' },
        });

        const result = await decodeCallData(ctx, '0x0503aabb');
        expect(result).toEqual({
            section: 'balances',
            method: 'transferKeepAlive',
            args: [
                { name: 'dest', value: '5abc' },
                { name: 'value', value: '123' },
            ],
        });
    });

    it('populates innerCalls from recursive decoding', async () => {
        mockChainHandle.decodeCallRecursive.mockReturnValue({
            palletName: 'Utility',
            methodName: 'batch_all',
            args: { calls: '...' },
            innerCalls: [
                { palletName: 'Balances', methodName: 'transfer_keep_alive', args: { dest: '5abc', value: '100' } },
                { palletName: 'SubtensorModule', methodName: 'add_stake', args: { hotkey: '5xyz', amount: '999' } },
            ],
        });

        const result = await decodeCallData(ctx, '0x1a0200');
        expect(result).toBeDefined();
        expect(result!.section).toBe('utility');
        expect(result!.method).toBe('batchAll');
        expect(result!.innerCalls).toHaveLength(2);
        expect(result!.innerCalls![0].section).toBe('balances');
        expect(result!.innerCalls![1].section).toBe('subtensorModule');
    });

    it('returns undefined when decodeCallRecursive throws', async () => {
        mockChainHandle.decodeCallRecursive.mockImplementation(() => {
            throw new Error('decode failed');
        });

        const result = await decodeCallData(ctx, '0xdeadbeef');
        expect(result).toBeUndefined();
    });
});

describe('decodeCallInfo export', () => {
    it('prefers decodeCallRecursive when available', () => {
        mockChainHandle.decodeCallRecursive.mockReturnValue({
            palletName: 'SubtensorModule',
            methodName: 'add_stake',
            args: { hotkey: '5xyz', netuid: '14', amount_staked: '999' },
        });

        const result = decodeCallInfo(chain, '0x0702deadbeef');
        expect(result.status).toBe('ok');
        expect(result.info).toBeDefined();
        expect(result.info!.section).toBe('subtensorModule');
        expect(result.info!.method).toBe('addStake');
        expect(result.info!.args).toHaveLength(3);
        expect(result.info!.args[0]).toEqual({ name: 'hotkey', value: '5xyz' });
    });

    it('normalizes PascalCase pallets, snake_case methods and args to camelCase', () => {
        mockChainHandle.decodeCallRecursive.mockReturnValue({
            palletName: 'SubtensorModule',
            methodName: 'add_stake',
            args: { hotkey: '5xyz', net_uid: '14', amount_staked: '999' },
        });

        const result = decodeCallInfo(chain, '0x0702deadbeef');
        expect(result.status).toBe('ok');
        expect(result.info!.section).toBe('subtensorModule');
        expect(result.info!.method).toBe('addStake');
        expect(result.info!.args).toEqual([
            { name: 'hotkey', value: '5xyz' },
            { name: 'netUid', value: '14' },
            { name: 'amountStaked', value: '999' },
        ]);
    });

    it('normalizes inner call names recursively', () => {
        mockChainHandle.decodeCallRecursive.mockReturnValue({
            palletName: 'Utility',
            methodName: 'batch_all',
            args: { calls: '...' },
            innerCalls: [
                { palletName: 'SubtensorModule', methodName: 'remove_stake', args: { amount_unstaked: '500' } },
            ],
        });

        const result = decodeCallInfo(chain, '0x1a0200');
        expect(result.status).toBe('ok');
        expect(result.info!.section).toBe('utility');
        expect(result.info!.method).toBe('batchAll');
        expect(result.info!.innerCalls).toHaveLength(1);
        expect(result.info!.innerCalls![0].section).toBe('subtensorModule');
        expect(result.info!.innerCalls![0].method).toBe('removeStake');
        expect(result.info!.innerCalls![0].args[0]).toEqual({ name: 'amountUnstaked', value: '500' });
    });

    it('serializes PAPI enum variant args (unit variant)', () => {
        mockChainHandle.decodeCallRecursive.mockReturnValue({
            palletName: 'Proxy',
            methodName: 'add_proxy',
            args: { delegate: '5abc', proxy_type: { type: 'Staking' }, delay: 0 },
        });

        const result = decodeCallInfo(chain, '0x1d01aabb');
        expect(result.status).toBe('ok');
        expect(result.info!.args.find((a) => a.name === 'proxyType')?.value).toBe('Staking');
        expect(result.info!.args.find((a) => a.name === 'delay')?.value).toBe('0');
    });

    it('serializes PAPI enum variant args (valued variant)', () => {
        mockChainHandle.decodeCallRecursive.mockReturnValue({
            palletName: 'Balances',
            methodName: 'transfer_keep_alive',
            args: { dest: { type: 'Id', value: '5abc' }, value: BigInt('1000000000') },
        });

        const result = decodeCallInfo(chain, '0x0503aabb');
        expect(result.status).toBe('ok');
        expect(result.info!.args.find((a) => a.name === 'dest')?.value).toBe('5abc');
        expect(result.info!.args.find((a) => a.name === 'value')?.value).toBe('1000000000');
    });

    it('serializes Uint8Array args as hex', () => {
        mockChainHandle.decodeCallRecursive.mockReturnValue({
            palletName: 'System',
            methodName: 'remark',
            args: { remark: new Uint8Array([0xde, 0xad, 0xbe, 0xef]) },
        });

        const result = decodeCallInfo(chain, '0x0001dead');
        expect(result.status).toBe('ok');
        expect(result.info!.args[0].value).toBe('0xdeadbeef');
    });

    it('serializes PAPI byte-objects (numeric-keyed) as hex', () => {
        mockChainHandle.decodeCallRecursive.mockReturnValue({
            palletName: 'System',
            methodName: 'remark',
            args: { remark: { 0: 0xca, 1: 0xfe } },
        });

        const result = decodeCallInfo(chain, '0x0001cafe');
        expect(result.status).toBe('ok');
        expect(result.info!.args[0].value).toBe('0xcafe');
    });

    it('serializes complex nested object args as readable key-value pairs (no embedded JSON)', () => {
        mockChainHandle.decodeCallRecursive.mockReturnValue({
            palletName: 'SubtensorModule',
            methodName: 'add_stake',
            args: { params: { nested: true, amount: BigInt(42) } },
        });

        const result = decodeCallInfo(chain, '0x0702aabb');
        expect(result.status).toBe('ok');
        expect(result.info!.args[0].value).toBe('nested: true, amount: 42');
        expect(result.info!.args[0].value).not.toContain('"');
    });

    it('serializes PAPI enum with nested object value without embedded JSON', () => {
        mockChainHandle.decodeCallRecursive.mockReturnValue({
            palletName: 'Proxy',
            methodName: 'add_proxy',
            args: { filter: { type: 'Named', value: { height: 10, index: 0 } } },
        });

        const result = decodeCallInfo(chain, '0x1d01aabb');
        expect(result.status).toBe('ok');
        const filterValue = result.info!.args.find((a) => a.name === 'filter')?.value ?? '';
        expect(filterValue).not.toContain('"');
        expect(filterValue).toContain('Named');
    });

    it('serializes Vec<T> arrays (comma-joined elements, no numeric-key prefix)', () => {
        mockChainHandle.decodeCallRecursive.mockReturnValue({
            palletName: 'Utility',
            methodName: 'batch',
            args: { calls: [{ type: 'Staking' }, { type: 'Any' }, BigInt(7)] },
        });

        const result = decodeCallInfo(chain, '0x1a00aabb');
        expect(result.status).toBe('ok');
        const callsValue = result.info!.args.find((a) => a.name === 'calls')?.value ?? '';
        expect(callsValue).toBe('Staking, Any, 7');
        expect(callsValue).not.toContain('0:');
        expect(callsValue).not.toContain('"');
    });

    it('does not misidentify Vec<T> numeric array as byte-object', () => {
        mockChainHandle.decodeCallRecursive.mockReturnValue({
            palletName: 'System',
            methodName: 'remark',
            args: { remark: [{ type: 'Staking' }, { type: 'Any' }] },
        });

        const result = decodeCallInfo(chain, '0x0001aabb');
        expect(result.status).toBe('ok');
        expect(result.info!.args[0].value).not.toMatch(/^0x/);
        expect(result.info!.args[0].value).toBe('Staking, Any');
    });

    it('returns metadata_missing status when decodeCallRecursive throws a non-CallDecodeError', () => {
        mockChainHandle.decodeCallRecursive.mockImplementation(() => {
            throw new Error('metadata not available');
        });

        const result = decodeCallInfo(chain, '0xdeadbeef');
        expect(result.status).toBe('metadata_missing');
        expect(result.info).toBeNull();
    });
});
