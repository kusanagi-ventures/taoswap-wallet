/**
 * Handing a pure proxy over to a multisig: the estimate prices and shows the call that will be signed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { KIND, type VaultUnlockedState } from '../../../shared/types';
import type { ControllerContext } from '../context';

const PURE = '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd';
const CONTROLLER = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const MULTISIG = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
// Two entries on the pure proxy, 20 each, for the controller's one type and the multisig's.
const DEPOSIT = 40n;

const { chain, signed } = vi.hoisted(() => {
    const name = (call: Uint8Array) => new TextDecoder().decode(call);
    const call = (text: string) => new TextEncoder().encode(text);
    return {
        signed: vi.fn(),
        chain: {
            free: 0n,
            getConstant: (_pallet: string, constant: string) => (constant === 'ProxyDepositFactor' ? 20n : 1n),
            getStorage: async () => ({ data: { free: chain.free } }),
            buildCall: (_pallet: string, method: string, args: unknown) =>
                call(method === 'transfer_keep_alive' ? `transfer(${(args as unknown[])[1]})` : method),
            buildBatch: (calls: Uint8Array[]) => call(`batch(${calls.map(name)})`),
            buildBatchAll: (calls: Uint8Array[]) => call(`batch_all(${calls.map(name)})`),
            getSignerPayload: async (data: Uint8Array) => ({ payload: { method: name(data), address: '' } }),
            getFeeEstimate: async ({ method }: { method: string }) => BigInt(method.length),
        } as Record<string, unknown> & { free: bigint },
    };
});
vi.mock('../../chain', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../chain')>()),
    getChainHandle: async () => chain,
}));
vi.mock('../../proxy-chain', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../proxy-chain')>()),
    queryChainProxies: async () => [{ delegate: CONTROLLER, proxyType: 'Any', delay: 0 }],
    assertPureProxySetupCompatible: async () => undefined,
}));
vi.mock('../../signing/engine-papi', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../signing/engine-papi')>()),
    signAndSendExtrinsic: async (_endpoint: string, _signer: string, data: Uint8Array) => {
        signed(new TextDecoder().decode(data));
        throw new Error('not sent');
    },
}));

import { attachPureProxyToMultisig, estimateAttachPureProxyFee } from '../multisig';

const state = {
    settings: { network: { rpcEndpoint: 'ws://127.0.0.1:9944', genesisHash: '0x00' } },
    accounts: [
        { address: PURE, label: 'Pure', signer: { kind: KIND.pure_proxy } },
        { address: CONTROLLER, label: 'Alice', signer: { kind: KIND.software } },
        {
            address: MULTISIG,
            label: 'Treasury',
            signer: { kind: KIND.multisig, threshold: 2, signatories: [CONTROLLER] },
        },
    ],
    pureProxyMetas: [{ address: PURE, meta: { spawner: CONTROLLER, proxyType: 'Any' } }],
} as unknown as VaultUnlockedState;
const ctx = {
    requireInitialized: () => undefined,
    vault: { unlockedState: state, requireUnlockedState: () => state, touchActivity: async () => undefined },
    resolveAccount: (_state: unknown, address: string) => state.accounts.find((a) => a.address === address),
    verifyAuthForTransaction: async () => undefined,
    createAdapterFromUnlockedState: () => ({ signerKind: 'software' }),
    createTxOperation: async () => ({ operationId: 'op' }),
    updateTxOperation: async () => undefined,
} as unknown as ControllerContext;
const payload = { controllerAddress: CONTROLLER, pureProxyAddress: PURE, multisigAddress: MULTISIG };

beforeEach(() => signed.mockClear());

describe('attaching a pure proxy to a multisig', () => {
    it.each([
        ['cannot hold the second entry', DEPOSIT - 1n, `batch_all(transfer(${DEPOSIT}),proxy)`, String(DEPOSIT)],
        ['holds enough by itself', DEPOSIT, 'proxy', '0'],
    ])('prices and shows what will be signed when it %s', async (_when, free, call, deposit) => {
        chain.free = free;
        const estimate = await estimateAttachPureProxyFee(ctx, payload);
        expect(estimate).toMatchObject({ transferDepositRao: deposit, estimatedFeeRao: String(call.length) });

        await attachPureProxyToMultisig(ctx, { ...payload, password: 'x' });
        await vi.waitFor(() => expect(signed).toHaveBeenCalledWith(call));
    });
});
