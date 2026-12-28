import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toHex } from '@polkadot-api/utils';
import { encodeAddress } from '@polkadot/util-crypto';
import { parseMetadataHex } from '../chain/metadata';
import { buildBatch, buildBatchAll, buildCall } from '../chain/call';
import { decodeCall, decodeCallRecursive } from '../chain/call-decoder';
import type { RawDecodedCall, SignerPayloadJSON } from '../chain/types';
import { CRYPTO_PROFILES, type CryptoProfile } from '../../domain/subtensor-crypto/types';
import {
    estimateControlTransferFee,
    estimateCreatePureProxyFee,
    assertPureCreationQuote,
    assertPureProxySetupCompatible,
    derivePureProxyAddress,
} from '../proxy-chain';
import type { ChainHandle } from '../chain';
vi.mock('../proxy-filter', () => ({ getProxyTypeIndex: () => 0 }));
const execution = vi.hoisted(() => ({
    submit: vi.fn(
        async (
            ..._args: unknown[]
        ): Promise<{ txHash: string; events: import('../chain').InclusionEvent[]; blockNumber: string }> => ({
            txHash: 'tx',
            events: [],
            blockNumber: '10',
        }),
    ),
}));
vi.mock('../signing/engine-papi', () => ({ signAndSendExtrinsic: execution.submit }));
const mocks = vi.hoisted(() => ({ chain: undefined as unknown as ChainHandle }));
vi.mock('../chain', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../chain')>()),
    getChainHandle: async () => mocks.chain,
}));
const parsed = parseMetadataHex(
    toHex(gunzipSync(readFileSync(new URL('../signing/__fixtures__/runtime-487.scale.gz', import.meta.url)))),
);
const owner = encodeAddress(new Uint8Array(32).fill(1), 42),
    target = encodeAddress(new Uint8Array(32).fill(2), 42);
const block = `0x${'11'.repeat(32)}`;
let records: Record<string, string[]>;
let free: bigint, frozen: bigint;
const storage = vi.fn(async (pallet: string, entry: string, keys: unknown[], hash: string) => {
    expect(hash).toBe(block);
    if (pallet === 'System') return { data: { free, frozen, reserved: 0n }, providers: 1, consumers: 0 };
    return records[String(keys[0])]?.includes(entry) ? { record: true } : undefined;
});
beforeEach(() => {
    execution.submit.mockClear();
    records = {};
    free = 10_000n;
    frozen = 0n;
    storage.mockClear();
    mocks.chain = {
        genesisHash: 'genesis',
        getPalletIndex: () => 60,
        request: async () => block,
        getStorage: storage,
        buildCall: (p: string, m: string, a: unknown) => buildCall(parsed, p, m, a),
        buildBatch: (calls: Uint8Array[]) => buildBatch(parsed, calls),
        buildBatchAll: (calls: Uint8Array[]) => buildBatchAll(parsed, calls),
        getSignerPayload: async (call: Uint8Array) => ({ payload: { method: toHex(call), address: owner } }),
        getFeeEstimate: async () => 10n,
        getConstant: (_p: string, name: string) =>
            ({
                ProxyDepositBase: 100n,
                ProxyDepositFactor: 20n,
                DerivedRegistrationDeposit: 300n,
                ExistentialDeposit: 1n,
            })[name as 'ProxyDepositBase'],
    } as unknown as ChainHandle;
});
describe('protected pure creation policy and costs', () => {
    it.each(Object.keys(CRYPTO_PROFILES) as CryptoProfile[])(
        'uses finalized dispatch origin records, not %s signer proof type',
        async (profile) => {
            const ordinary = await estimateCreatePureProxyFee('rpc', owner, 'Any', 0, false, profile);
            expect(decodeCall(parsed, ordinary.pureCreationQuote.callDataHex).methodName).toBe('create_pure');
            expect(ordinary.pureCreationQuote.permanentDepositRao).toBe('0');
            records[owner] = ['MlDsaAccounts'];
            const protectedQuote = await estimateCreatePureProxyFee('rpc', owner, 'Any', 0, false, profile);
            const protectedCall = decodeCall(parsed, protectedQuote.pureCreationQuote.callDataHex);
            expect(protectedCall.methodName).toBe('create_protected_pure');
            expect(protectedCall.args).toEqual(decodeCall(parsed, ordinary.pureCreationQuote.callDataHex).args);
            expect(protectedQuote.depositRao).toBe('120');
            expect(protectedQuote.pureCreationQuote.permanentDepositRao).toBe('300');
            expect(protectedQuote.partialFeeRao).toBe('10');
            expect(() =>
                assertPureCreationQuote(protectedQuote.pureCreationQuote, ordinary.pureCreationQuote),
            ).toThrow();
            expect(() => assertPureCreationQuote(protectedQuote.pureCreationQuote)).toThrow();
            expect(() =>
                assertPureCreationQuote(protectedQuote.pureCreationQuote, protectedQuote.pureCreationQuote),
            ).not.toThrow();
        },
    );
    it('DerivedAuthorities requires protection and Accounts takes runtime precedence', async () => {
        records[owner] = ['DerivedAuthorities'];
        expect((await estimateCreatePureProxyFee('rpc', owner, 'Any', 3)).pureCreationQuote.protected).toBe(true);
        records[owner] = ['Accounts', 'MlDsaAccounts', 'DerivedAuthorities'];
        expect((await estimateCreatePureProxyFee('rpc', owner, 'Any', 3)).pureCreationQuote.protected).toBe(false);
    });
    it('rejects fee plus both reserves and frozen reserve boundary', async () => {
        records[owner] = ['MlDsaAccounts'];
        free = 429n;
        await expect(estimateCreatePureProxyFee('rpc', owner, 'Any', 0)).rejects.toThrow('send:insufficientFee');
        free = 500n;
        frozen = 71n;
        await expect(estimateCreatePureProxyFee('rpc', owner, 'Any', 0)).rejects.toThrow('send:insufficientFee');
        frozen = 70n;
        await expect(estimateCreatePureProxyFee('rpc', owner, 'Any', 0)).resolves.toBeDefined();
    });
    it('rejects changed fee or deposit and permits unchanged ordinary legacy requests', async () => {
        const { pureCreationQuote: quote } = await estimateCreatePureProxyFee('rpc', owner, 'Any', 0);
        expect(() => assertPureCreationQuote(quote)).not.toThrow();
        expect(quote.feeRao).toBe('10');
        expect(() => assertPureCreationQuote({ ...quote, feeRao: '11' }, quote)).not.toThrow();
        expect(() => assertPureCreationQuote({ ...quote, feeRao: '12' }, quote)).toThrow();
        expect(() => assertPureCreationQuote({ ...quote, depositRao: '121' }, quote)).toThrow();
    });
    it('quotes what its controller signs after the creation one generation later', async () => {
        const quote = vi.fn(async (_payload: SignerPayloadJSON) => 10n);
        mocks.chain.getFeeEstimate = quote;
        await estimateCreatePureProxyFee('rpc', owner, 'Any', 0, true, 'mldsa65-rotating');
        await estimateControlTransferFee('rpc', owner, target, 'Any', 0, target, 'mldsa65-rotating');
        const quoted = quote.mock.calls.map(([{ method, generationOffset = 0 }]) => [
            decodeCall(parsed, method).methodName,
            generationOffset,
        ]);
        expect(quoted).toEqual([
            ['create_pure', 0],
            ['proxy', 1],
            ['batch_all', 1],
        ]);
    });
    it('retains legacy derivation independent of registration policy', async () => {
        const before = derivePureProxyAddress(owner, 'Any', 0, 100, 2);
        records[owner] = ['MlDsaAccounts'];
        await estimateCreatePureProxyFee('rpc', owner, 'Any', 0);
        expect(derivePureProxyAddress(owner, 'Any', 0, 100, 2)).toBe(before);
    });
    it('pins setup policy, selected call and balances to a single finalized snapshot', async () => {
        records[owner] = ['MlDsaAccounts'];
        records[target] = ['DerivedAuthorities'];
        const request = vi.fn().mockResolvedValueOnce(block).mockResolvedValue('later-block');
        mocks.chain.request = request;
        const result = await estimateCreatePureProxyFee('rpc', owner, 'Any', 0, false, 'mldsa65-rotating', target);
        expect(result.pureCreationQuote.protected).toBe(true);
        expect(request).toHaveBeenCalledTimes(1);
        expect(storage.mock.calls.every((call) => call[3] === block)).toBe(true);
    });
    it('never converts RPC failure into ordinary creation', async () => {
        storage.mockRejectedValueOnce(new Error('RPC unavailable'));
        await expect(estimateCreatePureProxyFee('rpc', owner, 'Any', 0)).rejects.toThrow('RPC unavailable');
    });
    it('verified old metadata without HashedAccounts retains legacy call', async () => {
        mocks.chain.getPalletIndex = () => -1;
        expect((await estimateCreatePureProxyFee('rpc', owner, 'Any', 0)).pureCreationQuote.protected).toBe(false);
        expect(storage).not.toHaveBeenCalled();
    });
    it('rejects only incompatible protected setup, permits registered and derived targets', async () => {
        await expect(assertPureProxySetupCompatible(mocks.chain, owner, target)).resolves.toBeUndefined();
        records[owner] = ['MlDsaAccounts'];
        await expect(assertPureProxySetupCompatible(mocks.chain, owner, target)).rejects.toMatchObject({
            i18nKey: 'accounts:pureProxy.create.incompatibleMultisig',
        });
        for (const entry of ['MlDsaAccounts', 'DerivedAuthorities']) {
            records[target] = [entry];
            await expect(assertPureProxySetupCompatible(mocks.chain, owner, target)).resolves.toBeUndefined();
        }
    });
});

describe('pure controller uses reviewed call and rechecks policy', () => {
    it('submits protected bytes and rejects policy changes before signing', async () => {
        records[owner] = ['MlDsaAccounts'];
        const quote = (await estimateCreatePureProxyFee('rpc', owner, 'Any', 0)).pureCreationQuote;
        const { createPureProxyOnChain } = await import('../controller/proxy');
        const updates = vi.fn();
        const state = {
            accounts: [{ id: 'owner', address: owner, signer: { kind: 'dev' }, cryptoType: 'sr25519' }],
            settings: { network: { rpcEndpoint: 'rpc', genesisHash: 'genesis' } },
        };
        const ctx = {
            requireInitialized: vi.fn(),
            verifyAuthForTransaction: vi.fn(),
            vault: { requireUnlockedState: () => state, unlockedState: state, touchActivity: vi.fn() },
            createAdapterFromUnlockedState: () => ({ signerKind: 'dev', signingTimeoutMs: 1000 }),
            createTxOperation: async () => ({ operationId: 'operation' }),
            updateTxOperation: updates,
        } as unknown as import('../controller/context').ControllerContext;
        await createPureProxyOnChain(ctx as import('../controller/proxy').ProxyControllerContext, {
            controllerAddress: owner,
            proxyType: 'Any',
            delay: 0,
            pureCreationQuote: quote,
        });
        await vi.waitFor(() => expect(execution.submit).toHaveBeenCalled());
        const args = execution.submit.mock.calls.at(-1)!;
        expect(toHex(args[2] as Uint8Array)).toBe(quote.callDataHex);
        const progress = args[5] as (event: { phase: string }) => Promise<void>;
        await progress({ phase: 'signing' });
        await progress({ phase: 'submitting' });
        await progress({ phase: 'ready' });
        await progress({ phase: 'broadcast' });
        const beforeLateReady = updates.mock.calls.length;
        await progress({ phase: 'ready' });
        expect(updates.mock.calls.length).toBe(beforeLateReady);
        expect(updates.mock.calls.filter(([, patch]) => patch.stepsDone === 0)).toHaveLength(1);
        expect(updates.mock.calls.some(([, patch]) => patch.stepsDone > 1)).toBe(true);
        const options = args[6] as { preSignCheck: () => Promise<void> };
        await expect(options.preSignCheck()).resolves.toBeUndefined();
        records[owner] = [];
        await expect(options.preSignCheck()).rejects.toThrow('Pure Proxy costs changed');
    });
});

/** A call's names, those it carries inside: `batch_all(transfer_keep_alive, proxy(batch(add_proxy, remove_proxy)))`. */
function shape(call: RawDecodedCall): string {
    const inner = (call.innerCalls ?? []).map(shape).join(', ');
    return inner ? `${call.methodName}(${inner})` : call.methodName;
}
const shapeOf = (callData: Uint8Array) => shape(decodeCallRecursive(parsed, toHex(callData)));

describe('handing a pure proxy over to a multisig', () => {
    const pure = encodeAddress(new Uint8Array(32).fill(3), 42);
    const held = [
        { proxyType: 'Any', delay: 0 },
        { proxyType: 'Staking', delay: 7 },
        { proxyType: 'Any', delay: 100 },
    ];

    it('is one ordered proxy: the multisig in first, the controller out last', async () => {
        const { buildAttachProxyCall } = await import('../controller/multisig');
        const call = buildAttachProxyCall(mocks.chain, held, owner, pure, target);
        expect(shapeOf(call)).toBe(
            'proxy(batch(add_proxy, add_proxy, add_proxy, remove_proxy, remove_proxy, remove_proxy))',
        );
        const steps = decodeCallRecursive(parsed, toHex(call)).innerCalls![0].innerCalls!.map(({ args }) => {
            const { delegate, proxy_type, delay } = args as Record<string, { value?: string; type?: string }>;
            return [delegate.value === target ? 'in' : 'out', proxy_type.type, Number(delay)];
        });
        expect(steps).toEqual([
            ['in', 'Any', 0],
            ['in', 'Staking', 7],
            ['in', 'Any', 100],
            ['out', 'Staking', 7],
            ['out', 'Any', 100],
            ['out', 'Any', 0],
        ]);
    });

    it('needs a controller that can act at once', async () => {
        const { buildAttachProxyCall } = await import('../controller/multisig');
        expect(() => buildAttachProxyCall(mocks.chain, held.slice(1), owner, pure, target)).toThrow('delay = 0');
    });
});

describe('two-step protected setup', () => {
    it.each([false, true])(
        'rejects incompatible target before signing and preserves recovery after step one (compatible=%s)',
        async (compatible) => {
            const { addPureProxyToExistingMultisig } = await import('../controller/multisig');
            records[owner] = ['MlDsaAccounts'];
            if (compatible) records[target] = ['DerivedAuthorities'];
            const quote = (await estimateCreatePureProxyFee('rpc', owner, 'Any', 0)).pureCreationQuote;
            const pure = encodeAddress(new Uint8Array(32).fill(3), 42);
            const updates = vi.fn();
            const state = {
                accounts: [
                    { id: 'owner', address: owner, signer: { kind: 'dev' }, cryptoType: 'sr25519' },
                    { id: 'target', address: target, signer: { kind: 'multisig', signatories: [owner], threshold: 1 } },
                ],
                settings: { network: { rpcEndpoint: 'rpc', genesisHash: 'genesis' } },
            };
            const earlier = { id: 'earlier', kind: 'pure_proxy_setup', data: { pureAddress: '5Earlier' } };
            let vault = {
                settings: state.settings,
                accounts: [],
                networkData: { genesis: { pendingOperations: [earlier], pureProxyMetas: [] } },
            } as unknown as import('../../shared/types').VaultPlaintext;
            const persist = vi.fn(async (patch: (v: typeof vault) => { patched: typeof vault }) => {
                vault = patch(vault).patched;
            });
            const ctx = {
                requireInitialized: vi.fn(),
                verifyAuthForTransaction: vi.fn(),
                vault: { requireUnlockedState: () => state, unlockedState: state, patchAndPersistVault: persist },
                permissionCoordinator: { patchVaultAndRefreshProjection: persist },
                createAdapterFromUnlockedState: () => ({ signerKind: 'dev', signingTimeoutMs: 1000 }),
                createTxOperation: async () => ({ operationId: 'operation' }),
                updateTxOperation: updates,
            } as unknown as import('../controller/context').ControllerContext;
            if (compatible) {
                execution.submit.mockResolvedValueOnce({
                    txHash: 'tx1',
                    blockNumber: '10',
                    events: [
                        {
                            phase: { isApplyExtrinsic: true, asApplyExtrinsic: 2 },
                            event: {
                                section: 'proxy',
                                method: 'PureCreated',
                                data: {
                                    pure,
                                    who: owner,
                                    proxy_type: { type: 'Any' },
                                    disambiguation_index: 0,
                                    length: 4,
                                },
                            },
                        },
                    ],
                });
                execution.submit.mockRejectedValueOnce(new Error('AccountPolicyViolation after step one'));
            }
            await addPureProxyToExistingMultisig(ctx, {
                controllerAddress: owner,
                multisigAddress: target,
                proxyType: 'Any',
                delay: 0,
                pureCreationQuote: quote,
            });
            await vi.waitFor(() =>
                expect(updates).toHaveBeenCalledWith('operation', expect.objectContaining({ phase: 'error' })),
            );
            if (!compatible) {
                expect(execution.submit).not.toHaveBeenCalled();
                expect(persist).not.toHaveBeenCalled();
                expect(updates).toHaveBeenCalledWith(
                    'operation',
                    expect.objectContaining({ error: 'accounts:pureProxy.create.incompatibleMultisig' }),
                );
            } else {
                expect(execution.submit).toHaveBeenCalledTimes(2);
                expect(shapeOf(execution.submit.mock.calls[1][2] as Uint8Array)).toBe(
                    'batch_all(transfer_keep_alive, proxy(batch(add_proxy, remove_proxy)))',
                );
                const [pressed, next] = execution.submit.mock.calls.map((call) => call[6]);
                expect(pressed).not.toHaveProperty('isNextStep');
                expect(next).toMatchObject({ isNextStep: true });
                // Step two failed: the account stays in reach of its controller, and another setup under way keeps its record.
                expect(vault.accounts).toEqual([
                    expect.objectContaining({ address: pure, signer: { kind: 'pure_proxy' } }),
                ]);
                expect(vault.networkData.genesis.pureProxyMetas).toEqual([
                    expect.objectContaining({
                        address: pure,
                        spawner: owner,
                        creationHeight: 10,
                        creationExtrinsicIndex: 2,
                    }),
                ]);
                expect(vault.networkData.genesis.pendingOperations).toEqual([
                    earlier,
                    expect.objectContaining({
                        kind: 'pure_proxy_setup',
                        data: expect.objectContaining({
                            pureAddress: pure,
                            controllerAddress: owner,
                            multisigAddress: target,
                        }),
                    }),
                ]);
            }
        },
    );
});
