/** The network that Polkadot Vault is given to scan, on the real runtime 602. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { metadata as codec } from '@polkadot-api/substrate-bindings';
import { toHex } from '@polkadot-api/utils';
import { beforeEach, expect, it, vi } from 'vitest';
import { CONTRADICTORY_NODE_ERROR } from '../../../shared/tx-messages';
import type { ControllerContext } from '../context';

const node = vi.hoisted(() => ({ metadataHex: '' }));
vi.mock('../../rpc', () => ({
    wsRpcCall: vi.fn(async (_endpoint: string, method: string) => {
        if (method === 'state_getMetadata') return node.metadataHex;
        if (method === 'chain_getBlockHash') return `0x${'16'.repeat(32)}`;
        if (method === 'state_getRuntimeVersion') return { specName: 'node-subtensor', specVersion: 602 };
        return { ss58Format: 42, tokenDecimals: 9, tokenSymbol: 'TAO' };
    }),
}));

import { generateVaultMetadata } from '../vault-metadata';

const REAL = new Uint8Array(
    gunzipSync(readFileSync(new URL('../../signing/__fixtures__/runtime-602.scale.gz', import.meta.url))),
);
const network = { name: 'Finney', rpcEndpoint: 'wss://node.example', genesisHash: `0x${'16'.repeat(32)}` };
const ctx = {
    requireInitialized: vi.fn(),
    vault: { requireUnlockedState: () => ({ settings: { network } }) },
} as unknown as ControllerContext;

beforeEach(() => {
    node.metadataHex = toHex(REAL);
});

it('carries the metadata of the node', async () => {
    const { metadataPayloadHex } = await generateVaultMetadata(ctx);
    expect(metadataPayloadHex).toContain(node.metadataHex.slice(2));
});

it('is not made from a metadata that contradicts itself', async () => {
    const decoded = codec.dec(REAL);
    const { pallets } = decoded.metadata.value as { pallets: { index: number }[] };
    [pallets[3].index, pallets[4].index] = [pallets[4].index, pallets[3].index];
    node.metadataHex = toHex(codec.enc(decoded));
    await expect(generateVaultMetadata(ctx)).rejects.toThrow(CONTRADICTORY_NODE_ERROR);
});
