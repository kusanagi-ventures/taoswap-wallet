import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NetworkConfig } from '../../shared/types';
import { RPC_TIMEOUT_MS } from '../../shared/constants';
import { TX_WEIGHT_ERROR_MESSAGES } from '../../shared/tx-messages';
import type { SignAndSendPreSignContext } from '../signing/engine-papi';
import { TransactionRefusedError } from '../chain/submit';

const getChainHandleMock = vi.fn();
const trackCallStartMock = vi.fn();
const trackCallEndMock = vi.fn();
const parseMultiSignatureMock = vi.fn(() => ({
    bytes: new Uint8Array([1, 2, 3]),
    signingType: 'sr25519' as const,
}));

vi.mock('../chain', () => ({
    getChainHandle: getChainHandleMock,
    invalidateChainHandle: vi.fn(),
}));

vi.mock('../chain/transport', () => ({
    trackCallStart: trackCallStartMock,
    trackCallEnd: trackCallEndMock,
}));

vi.mock('../../shared/codec', () => ({
    parseMultiSignature: parseMultiSignatureMock,
    toBytes: vi.fn(),
}));

const NETWORK: NetworkConfig = {
    name: 'Local',
    rpcEndpoint: 'ws://127.0.0.1:9944',
    genesisHash: `0x${'11'.repeat(32)}`,
    chainId: 'local',
};

function makeHarness() {
    const payload = {
        address: `0x${'22'.repeat(32)}`,
        blockHash: `0x${'33'.repeat(32)}`,
        blockNumber: '10',
        era: '0xa500',
        genesisHash: NETWORK.genesisHash,
        method: '0x0500',
        nonce: '7',
        specVersion: '1',
        tip: '0',
        transactionVersion: '1',
        version: 4,
    };
    const chain = {
        getMetadataHex: vi.fn(() => '0xmetadata'),
        getSignerPayload: vi.fn(async () => ({ payload })),
        assembleSignedExtrinsic: vi.fn(async () => ({
            signedTxBytes: new Uint8Array([9]),
            txHash: '0xtx',
        })),
        submitAndWatch: vi.fn(async () => ({ blockHash: '0xblock', blockNumber: '11', extrinsicIndex: 0 })),
        getBlockEvents: vi.fn(async () => [
            {
                phase: { isApplyExtrinsic: true, asApplyExtrinsic: 0 },
                event: { section: 'system', method: 'ExtrinsicSuccess', data: { length: 0 } },
            },
        ]),
        decodeCallRecursive: vi.fn(() => ({ palletName: 'System', methodName: 'remark', args: {} })),
        decodeModuleError: vi.fn(),
    };
    const adapter = {
        isHardware: false,
        signerKind: 'software' as const,
        signingTimeoutMs: 1_000,
        signPayload: vi.fn(async (_request: unknown) => ({ signature: '0xsig' })),
        signRaw: vi.fn(),
    };
    getChainHandleMock.mockResolvedValue(chain);
    return { adapter, chain, payload };
}

describe('signAndSendExtrinsic pre-sign check', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    afterEach(() => vi.useRealTimers());

    it.each(['preSignCheck', 'preSubmitCheck'] as const)(
        'times out the production weight RPC in %s and never resumes signing or sending after a late response',
        async (checkPhase) => {
            const { signAndSendExtrinsic } = await import('../signing/engine-papi');
            const { withWeightCheck, getWeightQueryBlock } = await import('../chain/dispatch-info');
            vi.useFakeTimers();
            const { adapter, chain, payload } = makeHarness();
            let release!: (hash: string) => void;
            let entered!: () => void;
            const pendingRpc = new Promise<string>((resolve) => {
                release = resolve;
            });
            const checkEntered = new Promise<void>((resolve) => {
                entered = resolve;
            });
            Object.assign(chain, {
                genesisHash: payload.genesisHash,
                specVersion: 1,
                transactionVersion: 1,
                request: vi.fn(async (method: string) => {
                    if (method === 'chain_getBlockHash') {
                        entered();
                        return pendingRpc;
                    }
                    return { specVersion: 1, transactionVersion: 1 };
                }),
            });
            const phases = vi.fn();
            const sending = signAndSendExtrinsic(
                NETWORK.rpcEndpoint,
                payload.address,
                new Uint8Array([5, 0]),
                adapter,
                NETWORK,
                phases,
                {
                    [checkPhase]: async (context: SignAndSendPreSignContext) => {
                        await withWeightCheck(() => getWeightQueryBlock(context.chain, context.payload));
                    },
                },
            );
            const rejected = expect(sending).rejects.toThrow(TX_WEIGHT_ERROR_MESSAGES.unavailable);
            await checkEntered;
            await vi.advanceTimersByTimeAsync(RPC_TIMEOUT_MS);
            await rejected;
            expect(chain.submitAndWatch).not.toHaveBeenCalled();
            expect(trackCallStartMock).toHaveBeenCalledOnce();
            expect(trackCallEndMock).toHaveBeenCalledOnce();
            if (checkPhase === 'preSignCheck') {
                expect(adapter.signPayload).not.toHaveBeenCalled();
                expect(chain.assembleSignedExtrinsic).not.toHaveBeenCalled();
                expect(phases).not.toHaveBeenCalled();
            } else {
                expect(adapter.signPayload).toHaveBeenCalledOnce();
            }
            release(payload.blockHash);
            await vi.advanceTimersByTimeAsync(RPC_TIMEOUT_MS);
            expect(chain.submitAndWatch).not.toHaveBeenCalled();
            expect(phases).not.toHaveBeenCalledWith(expect.objectContaining({ phase: 'submitting' }));
            expect(trackCallEndMock).toHaveBeenCalledOnce();
            expect(adapter.signPayload).toHaveBeenCalledTimes(checkPhase === 'preSignCheck' ? 0 : 1);
        },
    );

    it('runs on the exact final payload and request before signing', async () => {
        const { signAndSendExtrinsic } = await import('../signing/engine-papi');
        const { adapter, chain, payload } = makeHarness();
        const order: string[] = [];
        let checkedRequest: unknown;
        adapter.signPayload.mockImplementation(async (request: unknown) => {
            order.push('adapter');
            expect(request).toBe(checkedRequest);
            return { signature: '0xsig' };
        });

        await signAndSendExtrinsic(
            NETWORK.rpcEndpoint,
            payload.address,
            new Uint8Array([5, 0]),
            adapter,
            NETWORK,
            (event) => {
                order.push(event.phase);
            },
            {
                preSignCheck: async (context) => {
                    order.push('pre-sign');
                    expect(context.chain).toBe(chain);
                    expect(context.payload).toBe(payload);
                    expect(context.payload.nonce).toBe('7');
                    checkedRequest = context.request;
                },
            },
        );

        expect(order.slice(0, 3)).toEqual(['pre-sign', 'signing', 'adapter']);
    });

    it('does not emit signing or reach adapter, assembly, or submission when rejected', async () => {
        const { signAndSendExtrinsic } = await import('../signing/engine-papi');
        const { adapter, chain, payload } = makeHarness();
        const fundingError = new Error('Insufficient multisig funding.');
        const onPhaseChange = vi.fn();

        await expect(
            signAndSendExtrinsic(
                NETWORK.rpcEndpoint,
                payload.address,
                new Uint8Array([5, 0]),
                adapter,
                NETWORK,
                onPhaseChange,
                { preSignCheck: async () => Promise.reject(fundingError) },
            ),
        ).rejects.toBe(fundingError);

        expect(onPhaseChange).not.toHaveBeenCalled();
        expect(adapter.signPayload).not.toHaveBeenCalled();
        expect(chain.assembleSignedExtrinsic).not.toHaveBeenCalled();
        expect(chain.submitAndWatch).not.toHaveBeenCalled();
        expect(trackCallEndMock).toHaveBeenCalledTimes(1);
    });

    it('puts the signature on the metadata mode the device signed', async () => {
        const { signAndSendExtrinsic } = await import('../signing/engine-papi');
        const { adapter, chain, payload } = makeHarness();
        const signedMode = { mode: 0, metadataHash: undefined };
        adapter.signPayload.mockResolvedValue({ signature: '0xsig', signedMode } as never);
        Object.assign(payload, { mode: 1, metadataHash: '0xhash' });
        await signAndSendExtrinsic(NETWORK.rpcEndpoint, payload.address, new Uint8Array([5, 0]), adapter, NETWORK);
        expect(chain.assembleSignedExtrinsic).toHaveBeenCalledExactlyOnceWith(
            { ...payload, ...signedMode },
            expect.anything(),
            undefined,
            'sr25519',
        );
    });

    it('keeps existing callers unchanged when no pre-sign option is provided', async () => {
        const { signAndSendExtrinsic } = await import('../signing/engine-papi');
        const { adapter, payload } = makeHarness();

        await expect(
            signAndSendExtrinsic(NETWORK.rpcEndpoint, payload.address, new Uint8Array([5, 0]), adapter, NETWORK),
        ).resolves.toMatchObject({ txHash: '0xtx' });
        expect(adapter.signPayload).toHaveBeenCalledTimes(1);
    });

    it('checks the actual signed bytes after signing and before submission', async () => {
        const { signAndSendExtrinsic } = await import('../signing/engine-papi');
        const { adapter, chain, payload } = makeHarness();
        const check = vi.fn(async (context) => {
            expect(adapter.signPayload).toHaveBeenCalledOnce();
            expect(context.signedTxBytes).toEqual(new Uint8Array([9]));
            expect(context.payload).toBe(payload);
            expect(chain.submitAndWatch).not.toHaveBeenCalled();
        });
        await signAndSendExtrinsic(
            NETWORK.rpcEndpoint,
            payload.address,
            new Uint8Array([5, 0]),
            adapter,
            NETWORK,
            undefined,
            { preSubmitCheck: check },
        );
        expect(check).toHaveBeenCalledOnce();
        expect(chain.submitAndWatch).toHaveBeenCalledOnce();
    });

    it('does not broadcast or emit submitting if the post-device check fails', async () => {
        const { signAndSendExtrinsic } = await import('../signing/engine-papi');
        const { adapter, chain, payload } = makeHarness();
        const phases = vi.fn();
        await expect(
            signAndSendExtrinsic(
                NETWORK.rpcEndpoint,
                payload.address,
                new Uint8Array([5, 0]),
                adapter,
                NETWORK,
                phases,
                {
                    preSubmitCheck: async () => {
                        throw new Error('runtime changed during device signing');
                    },
                },
            ),
        ).rejects.toThrow('runtime changed during device signing');
        expect(chain.submitAndWatch).not.toHaveBeenCalled();
        expect(phases).not.toHaveBeenCalledWith(expect.objectContaining({ phase: 'submitting' }));
        expect(trackCallEndMock).toHaveBeenCalledOnce();
    });
});

describe('versioned delivery and verified inclusion', () => {
    beforeEach(() => vi.clearAllMocks());
    it('has nothing signed for a node that serves another network', async () => {
        const { signAndSendExtrinsic } = await import('../signing/engine-papi');
        const { adapter, chain, payload } = makeHarness();
        chain.getSignerPayload.mockResolvedValue({ payload: { ...payload, genesisHash: `0x${'44'.repeat(32)}` } });
        await expect(
            signAndSendExtrinsic(NETWORK.rpcEndpoint, payload.address, new Uint8Array([5, 0]), adapter, NETWORK),
        ).rejects.toThrow('Network mismatch');
        expect(adapter.signPayload).not.toHaveBeenCalled();
        expect(chain.submitAndWatch).not.toHaveBeenCalled();
    });
    it('waits for durable verification context before submission and rechecks after the wait', async () => {
        const { signAndSendExtrinsic } = await import('../signing/engine-papi');
        const { adapter, chain, payload } = makeHarness();
        let release!: () => void;
        const persisted = new Promise<void>((resolve) => {
            release = resolve;
        });
        let active = true;
        const guarded = {
            ...adapter,
            recheck: vi.fn(async () => {
                if (!active) throw new Error('session changed');
            }),
        };
        const progress = vi.fn(
            async (event: { phase: string; verificationContext?: unknown; submissionWindow?: unknown }) => {
                if (event.phase === 'submitting') {
                    expect(event.submissionWindow).toEqual({ fromBlock: 10, toBlock: 73 });
                    expect(event.verificationContext).toEqual({
                        genesisHash: NETWORK.genesisHash,
                        rpcEndpoint: NETWORK.rpcEndpoint,
                    });
                    await persisted;
                }
            },
        );
        const pending = signAndSendExtrinsic(
            NETWORK.rpcEndpoint,
            payload.address,
            new Uint8Array([5, 0]),
            guarded,
            NETWORK,
            progress,
        );
        await vi.waitFor(() => expect(progress).toHaveBeenCalledWith(expect.objectContaining({ phase: 'submitting' })));
        expect(chain.submitAndWatch).not.toHaveBeenCalled();
        active = false;
        release();
        await expect(pending).rejects.toThrow('session changed');
        expect(chain.submitAndWatch).not.toHaveBeenCalled();
    });
    it.each([
        'sr25519-hashed',
        'ed25519-hashed',
        'mldsa65-rotating',
        'mldsa65-fixed',
        'falcon512-rotating',
        'falcon512-fixed',
        'falcon1024-rotating',
        'falcon1024-fixed',
    ] as const)('%s submits the complete SDK extrinsic without the legacy signature parser', async (profile) => {
        const { signAndSendExtrinsic } = await import('../signing/engine-papi');
        const { adapter, chain, payload } = makeHarness();
        const full = new Uint8Array([1, 7, 9, 31]);
        const versioned = {
            ...adapter,
            authorizationProfile: profile,
            signPayload: vi.fn(async () => ({
                signature: '0x00' as const,
                signatureFormat: 'subtensor-authorization-v1' as const,
                signedTransaction: '0x0107091f' as const,
            })),
        };
        await signAndSendExtrinsic(NETWORK.rpcEndpoint, payload.address, new Uint8Array([5, 0]), versioned, NETWORK);
        expect(chain.submitAndWatch).toHaveBeenCalledWith(full, expect.any(Function));
        expect(parseMultiSignatureMock).not.toHaveBeenCalled();
        expect(chain.assembleSignedExtrinsic).not.toHaveBeenCalled();
    });
    it.each([
        ['a refusal of the node', new TransactionRefusedError('Invalid Transaction'), ['unknown', 'failure']],
        ['a lost connection', new Error('socket closed'), ['unknown']],
    ])('closes the outcome of what never left, and leaves the others open: %s', async (_, error, outcomes) => {
        const { signAndSendExtrinsic } = await import('../signing/engine-papi');
        const { adapter, chain, payload } = makeHarness();
        chain.submitAndWatch.mockRejectedValue(error);
        const progress = vi.fn(async (_event: { dispatchOutcome?: string }) => {});
        const call = new Uint8Array([5, 0]);
        await expect(
            signAndSendExtrinsic(NETWORK.rpcEndpoint, payload.address, call, adapter, NETWORK, progress),
        ).rejects.toBe(error);
        expect(progress.mock.calls.flatMap(([event]) => event.dispatchOutcome ?? [])).toEqual(outcomes);
    });
    it.each(['failure', 'unknown'] as const)('persists the included receipt before returning %s', async (outcome) => {
        const { signAndSendExtrinsic } = await import('../signing/engine-papi');
        const { adapter, chain, payload } = makeHarness();
        chain.decodeCallRecursive.mockReturnValue({ palletName: 'Proxy', methodName: 'proxy', args: {} });
        if (outcome === 'failure')
            chain.getBlockEvents.mockResolvedValue([
                {
                    phase: { isApplyExtrinsic: true, asApplyExtrinsic: 0 },
                    event: { section: 'system', method: 'ExtrinsicFailed', data: { length: 0 } },
                },
            ]);
        const progress = vi.fn(async () => {});
        await expect(
            signAndSendExtrinsic(
                NETWORK.rpcEndpoint,
                payload.address,
                new Uint8Array([5, 0]),
                adapter,
                NETWORK,
                progress,
            ),
        ).rejects.toMatchObject({ dispatchOutcome: outcome, txHash: '0xtx', blockHash: '0xblock' });
        expect(progress).toHaveBeenLastCalledWith(
            expect.objectContaining({
                phase: 'in_block',
                dispatchOutcome: outcome,
                txHash: '0xtx',
                blockHash: '0xblock',
            }),
        );
    });
});
