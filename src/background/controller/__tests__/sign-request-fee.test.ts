// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ControllerContext } from '../context';

const CONSTANTS: Record<string, bigint> = {
    'Proxy.AnnouncementDepositBase': 36_000_000n,
    'Proxy.AnnouncementDepositFactor': 68_000_000n,
};
const chain = {
    getSignerPayload: vi.fn(async () => ({ payload: { address: '5A' } })),
    getFeeEstimate: vi.fn(async () => 100_000n),
    getConstant: vi.fn((pallet: string, name: string) => CONSTANTS[`${pallet}.${name}`]),
    getStorage: vi.fn(),
    request: vi.fn(async () => '0xhead'),
    decodeCallRecursive: vi.fn((_: string): object => ({
        palletName: 'Balances',
        methodName: 'transfer_all',
        args: {},
    })),
};
vi.mock('../../../platform/browser', () => ({ webext: {} }));
vi.mock('../../chain', () => ({ getChainHandle: vi.fn(async () => chain) }));
vi.mock('../../rpc', () => ({ wsRpcCall: vi.fn(), closeConnection: vi.fn() }));
vi.mock('../../signing/engine-papi', () => ({ signAndSendExtrinsic: vi.fn() }));
vi.mock('../../proxy-chain', () => ({ wrapCallForProxyOrAnnounce: vi.fn(async () => ({ wrappedHex: '0x1006' })) }));
vi.mock('../../multisig-service', async (original) => ({
    ...(await original<typeof import('../../multisig-service')>()),
    buildAsMultiExtrinsic: vi.fn(() => new Uint8Array([13, 1])),
    getMultisigDepositInfo: vi.fn(async () => ({ depositBase: 132_000_000n, depositFactor: 32_000_000n })),
}));

const { estimateSignRequestFee } = await import('../extrinsic');
const { getMultisigDepositInfo } = await import('../../multisig-service');
const ctx = {
    requireInitialized: vi.fn(),
    vault: {
        unlockedState: { settings: { network: { rpcEndpoint: 'wss://test' } }, accounts: [] },
        accountsPublicCache: [],
    },
    lastNetwork: { rpcEndpoint: 'wss://test' },
} as unknown as ControllerContext;
const multisigFor = (threshold: number) => ({
    multisigAddress: '5Multisig',
    threshold,
    allSignatories: ['5A', '5B'],
    signatoryAddress: '5A',
});
const proxyFor = (delay: number) => ({ realAddress: '5Real', proxyType: 'Any', delay });
const estimate = (more: object) =>
    estimateSignRequestFee(ctx, { fromAddress: '5A', callDataHex: '0x0500', ...more } as never);

describe('what a request of a site sets aside', () => {
    beforeEach(() => {
        chain.getStorage.mockReset().mockResolvedValue(null);
    });

    it('counts the deposit of a multisig that waits for others, none when one signature is enough', async () => {
        expect((await estimate({ multisigFor: multisigFor(2) })).multisigDepositRao).toBe('196000000');
        expect((await estimate({ multisigFor: multisigFor(1) })).multisigDepositRao).toBeUndefined();
    });

    describe('for the operation of a multisig that the site built', () => {
        const operation = (methodName: string, args: object) => ({ palletName: 'Multisig', methodName, args });
        const opens = { threshold: 3, other_signatories: ['5B', '5C'], maybe_timepoint: undefined };
        const asks = (call: object, more: object = {}) => {
            chain.decodeCallRecursive.mockReturnValue(call);
            return estimate(more).then(({ multisigDepositRao }) => multisigDepositRao);
        };

        it.each(['as_multi', 'as_multi_safe', 'approve_as_multi', 'approve_as_multi_safe'])(
            'counts the deposit of the one it opens: %s',
            async (method) => {
                const call = operation(method, opens);
                expect(await asks(call)).toBe('228000000');
                expect(
                    await asks({ palletName: 'Utility', methodName: 'batch_all', args: {}, innerCalls: [call, call] }),
                ).toBe('456000000');
            },
        );

        it('counts none for an operation already open, a cancellation, or one opened for another account', async () => {
            const timepoint = { height: 1, index: 2 };
            expect(await asks(operation('as_multi', { ...opens, maybe_timepoint: timepoint }))).toBeUndefined();
            expect(await asks(operation('cancel_as_multi', { ...opens, timepoint }))).toBeUndefined();
            expect(await asks(operation('as_multi_threshold_1', { other_signatories: ['5B'] }))).toBeUndefined();
            for (const delay of [0, 10])
                expect(await asks(operation('as_multi', opens), { proxyFor: proxyFor(delay) })).toBeUndefined();
            const real = { type: 'Id', value: '5Real' };
            const innerCalls = [operation('as_multi', opens)];
            expect(
                await asks({ palletName: 'Proxy', methodName: 'proxy', args: { real }, innerCalls }),
            ).toBeUndefined();
            expect(await asks({ palletName: 'Balances', methodName: 'transfer_all', args: {} })).toBeUndefined();
        });
    });

    it.each([
        ['the first announcement', null, '104000000'],
        ['one more', [[{}], 104_000_000n], '68000000'],
        ['the third', [[{}, {}], 172_000_000n], '68000000'],
    ])('counts what %s adds to the deposit of the delegate', async (_, held, added) => {
        chain.getStorage.mockResolvedValue(held);
        expect((await estimate({ proxyFor: proxyFor(10) })).announcementDepositRao).toBe(added);
        expect(chain.getStorage.mock.calls[0][2]).toEqual(['5A']);
    });

    it('reads the announcements of the multisig when it is the delegate', async () => {
        const { announcementDepositRao } = await estimate({ proxyFor: proxyFor(10), multisigFor: multisigFor(1) });
        expect(announcementDepositRao).toBe('104000000');
        expect(chain.getStorage.mock.calls[0][2]).toEqual(['5Multisig']);
        expect((await estimate({ proxyFor: proxyFor(0) })).announcementDepositRao).toBeUndefined();
    });

    it('reads the announcements of the delegate, not of the account that pays the fee', async () => {
        await estimate({ proxyFor: proxyFor(10), delegateAddress: '5Controller' });
        expect(chain.getStorage.mock.calls[0][2]).toEqual(['5Controller']);
    });

    it('gives no cost at all when a deposit cannot be read, rather than one without it', async () => {
        chain.getStorage.mockRejectedValue(new Error('node away'));
        await expect(estimate({ proxyFor: proxyFor(10) })).rejects.toThrow('Failed to estimate fee');
        vi.mocked(getMultisigDepositInfo).mockRejectedValueOnce(new Error('node away'));
        await expect(estimate({ multisigFor: multisigFor(2) })).rejects.toThrow('Failed to estimate fee');
    });

    it('leaves the announcement of a multisig that waits for others to its last signature', async () => {
        const cost = await estimate({ proxyFor: proxyFor(10), multisigFor: multisigFor(2) });
        expect(cost).toMatchObject({ multisigDepositRao: '196000000', announcementDepositRao: undefined });
    });
});
