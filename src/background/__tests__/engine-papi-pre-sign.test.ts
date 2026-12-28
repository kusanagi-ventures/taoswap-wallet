import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NetworkConfig } from '../../shared/types';
import { ORDER_TIME_MS, RPC_TIMEOUT_MS } from '../../shared/constants';
import { REVIEW_CHANGED_ERROR, SILENT_NETWORK_ERROR, TX_WEIGHT_ERROR_MESSAGES } from '../../shared/tx-messages';
import type { SignAndSendPreSignContext } from '../signing/engine-papi';
import { TransactionRefusedError } from '../chain/submit';
import { sessionChanged } from '../signing/session';
import { orderTime } from '../../test-helpers/order-clock';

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
        submitAndWatch: vi.fn(async (_bytes: Uint8Array, _onStatus: unknown, onSending: () => void) => {
            onSending();
            return { blockHash: '0xblock', blockNumber: '11', extrinsicIndex: 0 };
        }),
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
                    time: orderTime(),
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
                time: orderTime(),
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
                { time: orderTime(), preSignCheck: async () => Promise.reject(fundingError) },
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
        await signAndSendExtrinsic(
            NETWORK.rpcEndpoint,
            payload.address,
            new Uint8Array([5, 0]),
            adapter,
            NETWORK,
            undefined,
            { time: orderTime() },
        );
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
            signAndSendExtrinsic(
                NETWORK.rpcEndpoint,
                payload.address,
                new Uint8Array([5, 0]),
                adapter,
                NETWORK,
                undefined,
                { time: orderTime() },
            ),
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
            { time: orderTime(), preSubmitCheck: check },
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
                    time: orderTime(),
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

describe('the time of an order', () => {
    const passes = (ms = ORDER_TIME_MS + 1) => void vi.setSystemTime(Date.now() + ms);
    const unawaited = { i18nKey: SILENT_NETWORK_ERROR };

    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers();
    });
    afterEach(() => vi.useRealTimers());

    async function send(adapter: object, preSignCheck?: () => Promise<void>, progress = vi.fn()) {
        const { signAndSendExtrinsic } = await import('../signing/engine-papi');
        const call = new Uint8Array([5, 0]);
        const options = { time: orderTime(), preSignCheck };
        await signAndSendExtrinsic(NETWORK.rpcEndpoint, '0x', call, adapter as never, NETWORK, progress, options);
    }

    const letGo = { i18nKey: REVIEW_CHANGED_ERROR };
    const lets = (signer: { assertActive?: () => void }) =>
        void (signer.assertActive = () => {
            throw sessionChanged();
        });

    const ends: [string, (signer: object) => void, object][] = [
        ['its time', () => passes(), unawaited],
        ['its signer', lets, letGo],
    ];

    describe.each(ends)('and %s', (_, end, said) => {
        it('are read before a check of its terms, and after it before a signature', async () => {
            const { adapter } = makeHarness();
            const check = vi.fn(async () => end(adapter));
            await expect(send(adapter, check)).rejects.toMatchObject(said);
            await expect(send(adapter, check)).rejects.toMatchObject(said);
            expect([check.mock.calls.length, adapter.signPayload.mock.calls.length]).toEqual([end === lets ? 1 : 2, 0]);
        });

        it('are read once signed, before the record leaves its outcome open', async () => {
            const { adapter, chain } = makeHarness();
            const signer = { ...adapter, recheck: async () => end(signer) };
            const progress = vi.fn();
            await expect(send(signer, undefined, progress)).rejects.toMatchObject(said);
            expect([progress.mock.calls, chain.submitAndWatch.mock.calls]).toEqual([[[{ phase: 'signing' }]], []]);
        });

        it.each([
            ['with the last checks', 0],
            ['once the line is ready', 1],
        ])('are read again %s, which closes the outcome that the record left open', async (_when, handed) => {
            const { adapter, chain } = makeHarness();
            const signer = { ...adapter, recheck: vi.fn(async () => {}) };
            if (handed)
                chain.submitAndWatch.mockImplementationOnce(async (_bytes, _onStatus, onSending) => {
                    end(signer);
                    onSending();
                    throw new Error('sent');
                });
            else signer.recheck.mockResolvedValueOnce().mockImplementationOnce(async () => end(signer));
            const progress = vi.fn();
            await expect(send(signer, undefined, progress)).rejects.toMatchObject(said);
            expect(chain.submitAndWatch).toHaveBeenCalledTimes(handed);
            expect(progress.mock.calls.flatMap(([{ dispatchOutcome }]) => dispatchOutcome ?? [])).toEqual([
                'unknown',
                'failure',
            ]);
        });
    });

    it.each(['ledger', 'qr_signer'])('leaves whoever holds a %s the time of the device', async (signerKind) => {
        const { adapter, chain } = makeHarness();
        const device = { ...adapter, signerKind, signingTimeoutMs: 300_000 };
        device.signPayload = vi.fn(async () => {
            passes(290_000);
            return { signature: '0xsig' };
        });
        const progress = vi.fn();
        const askedAt = Date.now() + ORDER_TIME_MS;
        await send(device, async () => passes(ORDER_TIME_MS), progress);
        const asked = { phase: 'signing', deadlineAt: askedAt + 300_000 };
        expect(progress).toHaveBeenCalledWith(signerKind === 'ledger' ? { ...asked, isLedger: true } : asked);
        expect(chain.submitAndWatch).toHaveBeenCalledOnce();
        await expect(send(device, async () => passes())).rejects.toMatchObject(unawaited);
        expect(device.signPayload).toHaveBeenCalledOnce();
    });

    it.each([
        ['software', SILENT_NETWORK_ERROR],
        ['ledger', undefined],
    ])('blames the network for a %s signature that does not come: %s', async (signerKind, i18nKey) => {
        const { adapter } = makeHarness();
        const silent = { ...adapter, signerKind, signingTimeoutMs: 1, signPayload: () => new Promise(() => {}) };
        const ended = send(silent).catch((reason) => reason);
        await vi.advanceTimersByTimeAsync(1);
        const error = await ended;
        expect([error.message, error.i18nKey]).toEqual([expect.stringContaining('timed out'), i18nKey]);
    });

    it('goes on while the wallet itself signs', async () => {
        const { adapter, chain } = makeHarness();
        adapter.signPayload.mockImplementation(async () => {
            passes();
            return { signature: '0xsig' };
        });
        const progress = vi.fn();
        await expect(send(adapter, undefined, progress)).rejects.toMatchObject(unawaited);
        expect([progress.mock.calls, chain.submitAndWatch.mock.calls]).toEqual([[[{ phase: 'signing' }]], []]);
    });
});

describe('versioned delivery and verified inclusion', () => {
    beforeEach(() => vi.clearAllMocks());
    it('has nothing signed for a node that serves another network', async () => {
        const { signAndSendExtrinsic } = await import('../signing/engine-papi');
        const { adapter, chain, payload } = makeHarness();
        chain.getSignerPayload.mockResolvedValue({ payload: { ...payload, genesisHash: `0x${'44'.repeat(32)}` } });
        await expect(
            signAndSendExtrinsic(
                NETWORK.rpcEndpoint,
                payload.address,
                new Uint8Array([5, 0]),
                adapter,
                NETWORK,
                undefined,
                { time: orderTime() },
            ),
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
            { time: orderTime() },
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
        await signAndSendExtrinsic(
            NETWORK.rpcEndpoint,
            payload.address,
            new Uint8Array([5, 0]),
            versioned,
            NETWORK,
            undefined,
            { time: orderTime() },
        );
        expect(chain.submitAndWatch).toHaveBeenCalledWith(full, expect.any(Function), expect.any(Function));
        expect(parseMultiSignatureMock).not.toHaveBeenCalled();
        expect(chain.assembleSignedExtrinsic).not.toHaveBeenCalled();
    });
    it.each([
        ['a refusal of the node', new TransactionRefusedError('Invalid Transaction'), true, ['unknown']],
        ['a lost connection', new Error('socket closed'), true, ['unknown']],
        ['a line closed before it leaves', new Error('socket closed'), false, ['unknown', 'failure']],
    ])('closes the outcome of what never left, and leaves the others open: %s', async (_, error, leaves, outcomes) => {
        const { signAndSendExtrinsic } = await import('../signing/engine-papi');
        const { adapter, chain, payload } = makeHarness();
        chain.submitAndWatch.mockImplementation(async (_bytes, _onStatus, onSending) => {
            if (leaves) onSending();
            throw error;
        });
        const progress = vi.fn(async (_event: { dispatchOutcome?: string }) => {});
        const call = new Uint8Array([5, 0]);
        await expect(
            signAndSendExtrinsic(NETWORK.rpcEndpoint, payload.address, call, adapter, NETWORK, progress, {
                time: orderTime(),
            }),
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
                { time: orderTime() },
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
