// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChainHandle, RawDecodedCall } from '../chain';
import type { PureProxyHoldings } from '../../shared/types';

vi.mock('../../platform/browser', () => ({ webext: {} }));

const { getChainHandle } = vi.hoisted(() => ({ getChainHandle: vi.fn() }));
vi.mock('../chain', async (importOriginal) => ({ ...(await importOriginal<object>()), getChainHandle }));
vi.mock('../proxy-filter', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    getProxyFilterData: vi.fn(async () => undefined),
    getProxyTypeIndex: vi.fn(() => 0),
}));

const { assertNothingLost, assertPureProxyEmpty, derivePureProxyAddress, readDestroyedHoldings } =
    await import('../proxy-chain');

const SPAWNER = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const PURE = derivePureProxyAddress(SPAWNER, 'Any', 0, 100, 2);
const HAS_FUNDS = 'accounts:pureProxy.details.destroyHasFundsTitle';

interface Held {
    free?: bigint;
    reserved?: bigint;
    stakes?: Array<{ netuid: number; stake: bigint }>;
    lending?: unknown[];
}

function chainHolding(
    { free = 0n, reserved = 0n, stakes = [], lending = [] }: Held,
    call?: RawDecodedCall,
): ChainHandle {
    return {
        getPalletIndex: () => 30,
        getStorage: vi.fn(async (pallet: string) =>
            pallet === 'System' ? { data: { free, reserved } } : lending.length ? lending : undefined,
        ),
        runtimeCall: vi.fn(async () => [[PURE, stakes]]),
        decodeCallRecursive: vi.fn(() => call),
    } as unknown as ChainHandle;
}

function call(palletName: string, methodName: string, innerCalls: RawDecodedCall[] = [], args = {}): RawDecodedCall {
    return { palletName, methodName, args, innerCalls } as RawDecodedCall;
}

const KILL = call('Proxy', 'kill_pure', [], {
    spawner: { type: 'Id', value: SPAWNER },
    proxy_type: { type: 'Any' },
    index: 0,
    height: 100,
    ext_index: 2,
});

describe('destroying a pure proxy, which drops the only key to what it holds', () => {
    it.each<[string, Held]>([
        ['TAO', { free: 1n }],
        ['a deposit', { reserved: 1n }],
        ['a stake alone', { stakes: [{ netuid: 64, stake: 1n }] }],
        ['a short or a long', { lending: [[{ type: 'Short' }, 1]] }],
    ])('is refused while the account holds %s', async (_, held) => {
        await expect(assertPureProxyEmpty(chainHolding(held), PURE)).rejects.toThrow(HAS_FUNDS);
    });

    it('is allowed once the account is empty', async () => {
        await expect(assertPureProxyEmpty(chainHolding({}), PURE)).resolves.toBeUndefined();
    });

    it('is refused when what the account holds cannot be read', async () => {
        const chain = chainHolding({});
        vi.mocked(chain.runtimeCall).mockRejectedValue(new Error('node away'));
        await expect(assertPureProxyEmpty(chain, PURE)).rejects.toThrow('node away');
    });

    describe('once its owner gave up what they were shown', () => {
        const shown: PureProxyHoldings = {
            address: PURE,
            taoRao: '1000',
            stakes: [{ netuid: 64, amountRao: '5000' }],
            lendingPositions: 1,
        };
        const held = { free: 1000n, stakes: [{ netuid: 64, stake: 5000n }], lending: [1] };

        it('goes on with that, and with the little a stake earns meanwhile', async () => {
            await expect(assertPureProxyEmpty(chainHolding(held), PURE, [shown])).resolves.toBeUndefined();
            const grown = { ...held, stakes: [{ netuid: 64, stake: 5050n }] };
            await expect(assertPureProxyEmpty(chainHolding(grown), PURE, [shown])).resolves.toBeUndefined();
        });

        it.each<[string, Held]>([
            ['TAO arrived', { ...held, free: 2000n }],
            ['the stake grew', { ...held, stakes: [{ netuid: 64, stake: 5100n }] }],
            ['a stake on another subnet was left out', { ...held, stakes: [...held.stakes, { netuid: 8, stake: 1n }] }],
            ['a position opened', { ...held, lending: [1, 2] }],
        ])('is refused again when %s', async (_, now) => {
            await expect(assertPureProxyEmpty(chainHolding(now), PURE, [shown])).rejects.toThrow(HAS_FUNDS);
        });

        it('does not cover another account', async () => {
            const other = { ...shown, address: SPAWNER };
            await expect(assertPureProxyEmpty(chainHolding(held), PURE, [other])).rejects.toThrow(HAS_FUNDS);
        });
    });
});

describe('a call that destroys a pure proxy', () => {
    beforeEach(() => getChainHandle.mockReset());

    it.each<[string, RawDecodedCall]>([
        ['alone', KILL],
        ['through its controller', call('Proxy', 'proxy', [KILL])],
        ['once announced', call('Proxy', 'proxy_announced', [KILL])],
        ['within a batch', call('Utility', 'batch_all', [call('System', 'remark'), call('Proxy', 'proxy', [KILL])])],
        ['by a multisig', call('Multisig', 'as_multi', [call('Proxy', 'proxy', [KILL])])],
    ])('is seen %s, and refused while the account holds something', async (_, wrapped) => {
        getChainHandle.mockResolvedValue(chainHolding({ free: 7n, stakes: [{ netuid: 64, stake: 9n }] }, wrapped));
        const holdings = [
            { address: PURE, taoRao: '7', stakes: [{ netuid: 64, amountRao: '9' }], lendingPositions: 0 },
        ];
        await expect(readDestroyedHoldings('ws://node', '0x00')).resolves.toEqual(holdings);
        await expect(assertNothingLost('ws://node', '0x00')).rejects.toThrow(HAS_FUNDS);
        await expect(assertNothingLost('ws://node', '0x00', holdings)).resolves.toBeUndefined();
    });

    it('goes on when the account is empty', async () => {
        getChainHandle.mockResolvedValue(chainHolding({}, KILL));
        await expect(readDestroyedHoldings('ws://node', '0x00')).resolves.toEqual([]);
        await expect(assertNothingLost('ws://node', '0x00')).resolves.toBeUndefined();
    });

    it('is told from any other call without a read', async () => {
        const chain = chainHolding({ free: 7n }, call('Proxy', 'remove_proxies'));
        getChainHandle.mockResolvedValue(chain);
        await expect(assertNothingLost('ws://node', '0x00')).resolves.toBeUndefined();
        expect(chain.getStorage).not.toHaveBeenCalled();
    });
});
