import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { toHex } from '@polkadot-api/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { withPinnedChainHandle } from '../index';
import { RPC_METHODS } from '../consts';
const mocks = vi.hoisted(() => ({ create: vi.fn(), active: vi.fn() }));
vi.mock('../transport', () => ({ createDisposableClient: mocks.create, openClient: mocks.active }));
vi.mock('../../../platform/storage', () => ({
    getLocalStorageValue: vi.fn(async () => null),
    setLocalStorageValue: vi.fn(async () => {}),
}));
const metadata = toHex(
    gunzipSync(readFileSync(new URL('../../signing/__fixtures__/runtime-487.scale.gz', import.meta.url))),
);
const genesis = `0x${'16'.repeat(32)}`;
function client() {
    const request = vi.fn(async (method: string) => {
        if (method === RPC_METHODS.chain_getBlockHash) return genesis;
        if (method === RPC_METHODS.state_getRuntimeVersion) return { specVersion: 487, transactionVersion: 1 };
        if (method === RPC_METHODS.state_getMetadata) return metadata;
        if (method === RPC_METHODS.state_getStorage) return '0x00';
        throw new Error('Unsupported RPC');
    });
    const result = { request, destroy: vi.fn() };
    mocks.create.mockReturnValue(result);
    return result;
}
beforeEach(() => vi.clearAllMocks());
describe('pinned verification transport', () => {
    it('reads historical metadata and events through one disposable connection without touching the active network', async () => {
        const rpc = client();
        const result = await withPinnedChainHandle('wss://original.invalid', genesis, 'included', async (chain) => {
            expect(chain.genesisHash).toBe(genesis);
            return chain.getBlockEvents('included');
        });
        expect(result).toEqual([]);
        expect(mocks.create).toHaveBeenCalledWith('wss://original.invalid');
        expect(rpc.request).toHaveBeenCalledWith(RPC_METHODS.state_getMetadata, ['included']);
        expect(mocks.active).not.toHaveBeenCalled();
        expect(rpc.destroy).toHaveBeenCalledOnce();
    });
    it('downloads the metadata of each block, since its own is of another block than its version', async () => {
        const rpc = client();
        const read = withPinnedChainHandle('wss://original.invalid', genesis, 'included', (chain) =>
            chain.getMetadataAtBlock('other'),
        );
        expect(await read).toBe(metadata);
        expect(rpc.request).toHaveBeenCalledWith(RPC_METHODS.state_getMetadata, ['other']);
    });
    it('rejects the wrong RPC genesis before reading a transaction and closes the connection', async () => {
        const rpc = client();
        const read = vi.fn();
        await expect(
            withPinnedChainHandle('wss://wrong.invalid', `0x${'17'.repeat(32)}`, undefined, read),
        ).rejects.toThrow('Network mismatch');
        expect(read).not.toHaveBeenCalled();
        expect(rpc.destroy).toHaveBeenCalledOnce();
        expect(mocks.active).not.toHaveBeenCalled();
    });
    it('closes the disposable connection when historical verification fails', async () => {
        const rpc = client();
        await expect(
            withPinnedChainHandle('wss://original.invalid', genesis, undefined, async () => {
                throw new Error('archive unavailable');
            }),
        ).rejects.toThrow('archive unavailable');
        expect(rpc.destroy).toHaveBeenCalledOnce();
    });
});
