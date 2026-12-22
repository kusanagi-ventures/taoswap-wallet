/** A swap is quoted in the wallet, to the runtime's own figures, and the node learns nothing of it. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { toHex } from '@polkadot-api/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SimulateSwapPayload } from '../../shared/messages';
import recorded from '../__fixtures__/runtime-swaps.json';
import { parseMetadataHex } from '../chain/metadata';

const RPC = 'wss://node';

const mocks = vi.hoisted(() => ({
    chain: {
        request: vi.fn(),
        runtimeCall: vi.fn(),
        batchGetStorage: vi.fn(),
        buildStorageKey: vi.fn(),
        getStorage: vi.fn(),
    },
}));
vi.mock('../chain', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../chain')>()),
    getChainHandle: vi.fn(async () => mocks.chain),
}));

import type { ControllerContext } from '../controller/context';
import { checkSubtokenEnabled, simulateSwap } from '../controller/staking';
import { swapOutput } from '../swap-pools';

const { builder } = parseMetadataHex(
    toHex(gunzipSync(readFileSync(new URL('../signing/__fixtures__/runtime-600.scale.gz', import.meta.url)))),
);
const pools: Record<string, { taoRao: string; alphaRao: string; quote: string; feeRate: number }> = recorded.pools;
const ctx = {
    requireInitialized: () => {},
    vault: { requireUnlockedState: () => ({ settings: { network: { rpcEndpoint: RPC } } }) },
} as unknown as ControllerContext;

/** Every request the node receives. */
let asked: unknown[][];
let head = `0x${'0'.repeat(64)}`;
const nextBlock = () => {
    head = `0x${(BigInt(head) + 1n).toString(16).padStart(64, '0')}`;
};

/** What the node is asked for `run` at a new block, the hash of that block left out. */
async function askedFor(run: () => Promise<unknown>): Promise<string[]> {
    asked = [];
    nextBlock();
    await run();
    const text = (_: string, value: unknown) => (typeof value === 'bigint' ? String(value) : value);
    return asked.map((request) => JSON.stringify(request, text).replace(head, 'the head'));
}

/** A node that holds the recorded pools; every value goes through the runtime's own encoding. */
beforeEach(() => {
    asked = [];
    nextBlock();
    const values: Record<string, (netuid: string) => unknown> = {
        SubnetTAO: (netuid) => BigInt(pools[netuid].taoRao),
        SubnetAlphaIn: (netuid) => BigInt(pools[netuid].alphaRao),
        SwapBalancer: (netuid) => (netuid === '142' ? undefined : BigInt(pools[netuid].quote)),
        FeeRate: (netuid) => (netuid === '104' ? pools[netuid].feeRate : undefined),
        SubtokenEnabled: (netuid) => netuid !== '142',
    };
    mocks.chain.request.mockImplementation(async (...args: unknown[]) => {
        asked.push(args);
        return head;
    });
    mocks.chain.runtimeCall.mockImplementation(async (...args: [string, string, unknown[], string?]) => {
        asked.push(args);
        const [api, method] = args;
        const codec = builder.buildRuntimeCall(api, method);
        const prices = [0, ...Object.keys(pools)].map((netuid) => ({ netuid: Number(netuid), price: 1n }));
        return codec.value.dec(codec.value.enc(prices));
    });
    mocks.chain.batchGetStorage.mockImplementation(async (...args: [string, string, number[][], string?]) => {
        asked.push(args);
        const [pallet, entry, keys] = args;
        const codec = builder.buildStorage(pallet, entry);
        return keys.map(([netuid]) => {
            const value = values[entry](String(netuid));
            return value === undefined ? undefined : codec.value.dec(codec.value.enc(value));
        });
    });
    mocks.chain.getStorage.mockImplementation(async (...args: unknown[]) => {
        asked.push(args);
        return 33;
    });
    mocks.chain.buildStorageKey.mockReturnValue('0x');
});

const quote = async (swap: Omit<SimulateSwapPayload, 'direction'> & { direction: string }) => {
    const { taoAmountRao, alphaAmountRao } = await simulateSwap(ctx, swap as SimulateSwapPayload);
    return BigInt(swap.direction === 'tao_to_alpha' ? alphaAmountRao : taoAmountRao);
};

describe('a quote', () => {
    it("is the runtime's own simulation, to the rao", async () => {
        const off: string[] = [];
        for (const { outputRao, ...swap } of recorded.swaps) {
            const error = (await quote(swap)) - BigInt(outputRao);
            // The runtime rounds its power down in the pool's favor: a rao at most.
            if (error < 0n || error > 1n) off.push(`SN${swap.netuid} ${swap.direction} ${swap.amountRao}: ${error}`);
        }
        expect(off).toEqual([]);
    });

    it('asks the node the same whatever is traded: every pool, at one block', async () => {
        const buy = await askedFor(() => quote({ netuid: 64, direction: 'tao_to_alpha', amountRao: '5432100000' }));
        const sale = await askedFor(() => quote({ netuid: 16, direction: 'alpha_to_tao', amountRao: '7000000001' }));
        expect(sale).toEqual(buy);
        const every = JSON.stringify(Object.keys(pools).map((netuid) => [Number(netuid)]));
        const at = (entry: string, keys: string) => expect.stringContaining(`"${entry}",${keys},"the head"`);
        expect(buy).toEqual([
            '["chain_getBlockHash",[]]',
            at('current_alpha_price_all', '[]'),
            at('SubnetTAO', every),
            at('SubnetAlphaIn', every),
            at('SwapBalancer', every),
            at('FeeRate', every),
            at('SubtokenEnabled', every),
            at('DefaultFeeRateStore', 'null'),
        ]);
    });

    it('reads the pools once per block, however many ask', async () => {
        const buy = { netuid: 64, direction: 'tao_to_alpha', amountRao: '5432100000' };
        const reads = (await askedFor(() => quote(buy))).length;
        expect(reads).toBeGreaterThan(1);
        expect(await askedFor(() => Promise.all([quote(buy), quote(buy)]))).toHaveLength(reads + 1);
        asked = [];
        await quote(buy);
        expect(asked).toEqual([['chain_getBlockHash', []]]);
    });

    it.each(['runtimeCall', 'batchGetStorage', 'getStorage'] as const)(
        'fails when %s does, and reads the pools again',
        async (read) => {
            const buy = { netuid: 64, direction: 'tao_to_alpha', amountRao: '5432100000' };
            mocks.chain[read].mockRejectedValueOnce(new Error('no answer'));
            await expect(quote(buy)).rejects.toThrow('no answer');
            expect(await quote(buy)).toBeGreaterThan(0n);
        },
    );

    it('charges the fee of the subnet, else the default of the chain, else the one it had before 601', async () => {
        const buy = (netuid: number) => ({ netuid, direction: 'tao_to_alpha', amountRao: '65535000000' });
        const paid = (netuid: number, feeRate: number) => {
            const { taoRao, alphaRao, quote: weight } = pools[netuid];
            const pool = { taoRao: BigInt(taoRao), alphaRao: BigInt(alphaRao), taoWeight: Number(weight) / 1e18 };
            const net = 65_535_000_000n - BigInt(feeRate) * 1_000_000n;
            return swapOutput({ ...pool, feeRate: 0, open: true }, net, 'tao_to_alpha');
        };
        mocks.chain.getStorage.mockResolvedValue(655);
        expect([await quote(buy(104)), await quote(buy(64))]).toEqual([paid(104, 33), paid(64, 655)]);
        nextBlock();
        // The recorded metadata is of runtime 600, which has no such entry.
        mocks.chain.buildStorageKey.mockImplementation((pallet: string, entry: string) =>
            builder.buildStorage(pallet, entry).keys.enc(),
        );
        expect(await quote(buy(64))).toBe(paid(64, 33));
    });

    it('weighs each side of the pool', () => {
        const pool = { taoWeight: 1 / 3, feeRate: 0, open: true };
        // (3/4)^(1/2) of the alpha stays after a buy, (3/4)^2 of the TAO after a sale.
        const buy = { ...pool, taoRao: 300_000_000_000n, alphaRao: 1_000_000_000_000n };
        expect(swapOutput(buy, 100_000_000_000n, 'tao_to_alpha')).toBe(133_974_596_215n);
        const sale = { ...pool, taoRao: 1_000_000_000_000n, alphaRao: 300_000_000_000n };
        expect(swapOutput(sale, 100_000_000_000n, 'alpha_to_tao')).toBe(437_500_000_000n);
    });

    it('is nothing from a side under the minimum the runtime swaps, nor for nothing', () => {
        const pool = { taoRao: 1_000_000n, alphaRao: 10_000_000_000n, taoWeight: 0.5, feeRate: 33, open: true };
        expect(swapOutput(pool, 1_000_000_000n, 'alpha_to_tao')).toBeGreaterThan(0n);
        expect(swapOutput({ ...pool, taoRao: 999_999n }, 1_000_000_000n, 'alpha_to_tao')).toBe(0n);
        expect(swapOutput({ ...pool, taoRao: 0n }, 0n, 'tao_to_alpha')).toBe(0n);
    });

    it('fails for a subnet the wallet does not know', async () => {
        await expect(quote({ netuid: 65, direction: 'tao_to_alpha', amountRao: '1' })).rejects.toThrow();
    });
});

describe('checkSubtokenEnabled', () => {
    it('tells where trading is open without naming the subnet to the node', async () => {
        expect(await checkSubtokenEnabled(ctx, { netuid: 64 })).toEqual({ enabled: true });
        expect(await checkSubtokenEnabled(ctx, { netuid: 142 })).toEqual({ enabled: false });
        const open = await askedFor(() => checkSubtokenEnabled(ctx, { netuid: 64 }));
        expect(await askedFor(() => checkSubtokenEnabled(ctx, { netuid: 142 }))).toEqual(open);
    });

    it('is closed when it cannot be read', async () => {
        mocks.chain.batchGetStorage.mockRejectedValue(new Error('no answer'));
        expect(await checkSubtokenEnabled(ctx, { netuid: 64 })).toEqual({ enabled: false });
    });
});
