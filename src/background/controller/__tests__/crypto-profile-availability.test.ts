import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { u8aToHex } from '@polkadot/util';
import { metadata as metadataCodec } from '@polkadot-api/substrate-bindings';
import { fromHex } from '@polkadot-api/utils';
import { CRYPTO_PROFILES, loadCryptoSdk } from '../../../platform/subtensor-crypto';
import type { NetworkConfig } from '../../../shared/types';
import type { ControllerContext } from '../context';

const mocks = vi.hoisted(() => ({ chain: undefined as any, getChainHandle: vi.fn() }));
vi.mock('../../chain', async (original) => ({
    ...(await original<typeof import('../../chain')>()),
    getChainHandle: mocks.getChainHandle,
}));
vi.mock('../../../shared/logger', () => ({ debug: vi.fn(), error: vi.fn(), errDetail: vi.fn((err: unknown) => err) }));

import { getAvailableCryptoProfiles } from '../accounts';

const metadataHex = u8aToHex(
    gunzipSync(readFileSync(new URL('../../signing/__fixtures__/runtime-487.scale.gz', import.meta.url))),
);
const lastNetwork: NetworkConfig = {
    name: 'last',
    chainId: 'last',
    rpcEndpoint: 'ws://last.invalid',
    genesisHash: `0x${'16'.repeat(32)}`,
};
let enabled: unknown;

function context(unlockedNetwork?: NetworkConfig): ControllerContext {
    return {
        requireInitialized: vi.fn(),
        vault: { unlockedState: unlockedNetwork ? { settings: { network: unlockedNetwork } } : null },
        lastNetwork,
    } as unknown as ControllerContext;
}

function metadataWithout(
    missing: 'HashedAccounts' | 'HashedAccountsEnabled' | 'MldsaAccountProfiles' | 'FalconAccountProfiles',
): string {
    const decoded = metadataCodec.dec(fromHex(metadataHex));
    if (decoded.metadata.tag !== 'v14' && decoded.metadata.tag !== 'v15')
        throw new Error('Unexpected fixture metadata version');
    const { pallets, lookup } = decoded.metadata.value;
    if (missing === 'HashedAccounts') {
        decoded.metadata.value.pallets = pallets.filter((pallet) => pallet.name !== missing);
        const { def } = lookup.find(({ path }) => path.at(-1) === 'RuntimeCall')!;
        if (def.tag === 'variant') def.value = def.value.filter(({ name }) => name !== missing);
    } else if (missing === 'MldsaAccountProfiles' || missing === 'FalconAccountProfiles') {
        const hashed = pallets.find((pallet) => pallet.name === 'HashedAccounts')!;
        if (!hashed.constants.some((constant) => constant.name === missing))
            throw new Error(`Fixture metadata lacks ${missing}`);
        hashed.constants = hashed.constants.filter((constant) => constant.name !== missing);
    } else {
        const admin = pallets.find((pallet) => pallet.name === 'AdminUtils')!;
        admin.storage!.items = admin.storage!.items.filter((entry) => entry.name !== missing);
    }
    return u8aToHex(metadataCodec.enc(decoded));
}

beforeAll(async () => {
    vi.stubGlobal(
        'fetch',
        async (input: URL) =>
            new Response(readFileSync(fileURLToPath(input)), { headers: { 'Content-Type': 'application/wasm' } }),
    );
    await loadCryptoSdk();
});

beforeEach(() => {
    enabled = true;
    mocks.chain = {
        getMetadataAtBlock: vi.fn(async () => metadataHex),
        request: vi.fn(async (method: string) => {
            if (method === 'chain_getFinalizedHead') return 'finalized';
            if (method === 'state_getRuntimeVersion') return { specVersion: 487, transactionVersion: 1 };
            throw new Error(`Unexpected RPC ${method}`);
        }),
        getStorage: vi.fn(async (_pallet: string, entry: string) => {
            if (entry === 'HashedAccountsEnabled') return enabled;
            throw new Error(`Unexpected storage ${entry}`);
        }),
    };
    mocks.getChainHandle.mockReset().mockImplementation(async () => mocks.chain);
});

describe('getAvailableCryptoProfiles', () => {
    it('returns every runtime-supported profile at the finalized block when authorization is enabled', async () => {
        await expect(getAvailableCryptoProfiles(context())).resolves.toEqual(Object.keys(CRYPTO_PROFILES));
        expect(mocks.getChainHandle).toHaveBeenCalledWith(lastNetwork.rpcEndpoint);
        expect(mocks.chain.getMetadataAtBlock).toHaveBeenCalledWith('finalized');
        expect(mocks.chain.getStorage).toHaveBeenCalledWith('AdminUtils', 'HashedAccountsEnabled', [], 'finalized');
    });

    it('reads the unlocked wallet network instead of the last known network', async () => {
        const unlocked = { ...lastNetwork, rpcEndpoint: 'ws://unlocked.invalid' };
        await getAvailableCryptoProfiles(context(unlocked));
        expect(mocks.getChainHandle).toHaveBeenCalledWith(unlocked.rpcEndpoint);
    });

    it.each([false, undefined])('returns no profiles when HashedAccountsEnabled is %s', async (value) => {
        enabled = value;
        await expect(getAvailableCryptoProfiles(context())).resolves.toEqual([]);
    });

    it.each(['HashedAccounts', 'HashedAccountsEnabled'] as const)(
        'returns no profiles without reading the flag when %s is absent from metadata',
        async (missing) => {
            mocks.chain.getMetadataAtBlock.mockResolvedValue(metadataWithout(missing));
            await expect(getAvailableCryptoProfiles(context())).resolves.toEqual([]);
            expect(mocks.chain.getStorage).not.toHaveBeenCalled();
        },
    );

    it.each([
        ['MldsaAccountProfiles', ['mldsa65-fixed']],
        ['FalconAccountProfiles', ['falcon512-fixed', 'falcon512-rotating', 'falcon1024-fixed', 'falcon1024-rotating']],
    ] as const)('gates only the profiles advertised by %s', async (missing, gated) => {
        mocks.chain.getMetadataAtBlock.mockResolvedValue(metadataWithout(missing));
        await expect(getAvailableCryptoProfiles(context())).resolves.toEqual(
            Object.keys(CRYPTO_PROFILES).filter((profile) => !(gated as readonly string[]).includes(profile)),
        );
    });

    it('returns no profiles when the network is unreachable', async () => {
        mocks.getChainHandle.mockRejectedValue(new Error('offline'));
        await expect(getAvailableCryptoProfiles(context())).resolves.toEqual([]);
    });
});
