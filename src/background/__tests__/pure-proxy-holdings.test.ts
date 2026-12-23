// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { ChainHandle } from '../chain';

vi.mock('../../platform/browser', () => ({ webext: {} }));

const { assertPureProxyEmpty } = await import('../proxy-chain');

const PURE = '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd';

function chainHolding({ free = 0n, reserved = 0n, stake = 0n, lending = [] as unknown[] }): ChainHandle {
    return {
        getPalletIndex: () => 30,
        getStorage: vi.fn(async (pallet: string) =>
            pallet === 'System' ? { data: { free, reserved } } : lending.length ? lending : undefined,
        ),
        runtimeCall: vi.fn(async () => [[PURE, stake > 0n ? [{ netuid: 64, stake }] : []]]),
    } as unknown as ChainHandle;
}

describe('destroying a pure proxy, which drops the only key to what it holds', () => {
    it.each([
        ['TAO', { free: 1n }],
        ['a deposit', { reserved: 1n }],
        ['a stake alone', { stake: 1n }],
        ['a short or a long', { lending: [[{ type: 'Short' }, 1]] }],
    ])('is refused while the account holds %s', async (_, held) => {
        await expect(assertPureProxyEmpty(chainHolding(held), PURE)).rejects.toThrow(
            'accounts:pureProxy.details.destroyHasFundsTitle',
        );
    });

    it('is allowed once the account is empty', async () => {
        await expect(assertPureProxyEmpty(chainHolding({}), PURE)).resolves.toBeUndefined();
    });

    it('is refused when what the account holds cannot be read', async () => {
        const chain = chainHolding({});
        vi.mocked(chain.runtimeCall).mockRejectedValue(new Error('node away'));
        await expect(assertPureProxyEmpty(chain, PURE)).rejects.toThrow('node away');
    });
});
