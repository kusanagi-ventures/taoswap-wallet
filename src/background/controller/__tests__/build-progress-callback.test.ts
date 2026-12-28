/**
 * Unit tests for buildProgressCallback.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';

vi.mock('../../../platform/browser', () => ({
    webext: {
        storage: {
            local: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
            session: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
        },
    },
}));

import { buildProgressCallback, ROUTE_STEP_PHASES, type TxProgressRoute } from '../tx-ops';
import { INNER_ERA_PERIOD, TX_INCLUSION_TIMEOUT_MS } from '../../../shared/constants';
import { buildTxMessages, TX_STATUS_KEYS, type TxProgressMessages } from '../../../shared/tx-messages';
import type { ControllerContext, TxOperationPatch } from '../context';

function createMockCtx(): ControllerContext & { patches: Array<{ operationId: string; patch: TxOperationPatch }> } {
    const patches: Array<{ operationId: string; patch: TxOperationPatch }> = [];
    return {
        patches,
        getTxOperationStatus: vi.fn().mockResolvedValue(null),
        updateTxOperation: vi.fn(async (operationId: string, patch: TxOperationPatch) => {
            patches.push({ operationId, patch });
            return null;
        }),
        vault: {} as ControllerContext['vault'],
        lastNetwork: {} as ControllerContext['lastNetwork'],
        deferredAnnouncements: [],
        deferredMultisigCallData: [],
        deferredPureProxies: [],
        enqueueDeferredAnnouncement: vi.fn() as unknown as ControllerContext['enqueueDeferredAnnouncement'],
        enqueueDeferredMultisigCallData: vi.fn() as unknown as ControllerContext['enqueueDeferredMultisigCallData'],
        enqueueDeferredPureProxy: vi.fn() as unknown as ControllerContext['enqueueDeferredPureProxy'],
        blockTimeSeconds: 12,
        requireInitialized: vi.fn(),
        reconcileActivePending: vi.fn() as unknown as ControllerContext['reconcileActivePending'],
        ensurePendingReconcileAlarm: vi.fn(),
        markMultisigOpRemoved: vi.fn(),
        getPopupState: vi.fn() as unknown as ControllerContext['getPopupState'],
        createTxOperation: vi.fn() as unknown as ControllerContext['createTxOperation'],
        verifyAuthForTransaction: vi.fn() as unknown as ControllerContext['verifyAuthForTransaction'],
        resolveAccount: vi.fn() as unknown as ControllerContext['resolveAccount'],
        createAdapterFromUnlockedState: vi.fn() as unknown as ControllerContext['createAdapterFromUnlockedState'],
        createAdapterFromVault: vi.fn() as unknown as ControllerContext['createAdapterFromVault'],
        scheduleChainSyncAfterWalletChange: vi.fn(),
    };
}

describe('buildProgressCallback', () => {
    const OPERATION_ID = 'txop_test123';
    let ctx: ReturnType<typeof createMockCtx>;

    const msgs = buildTxMessages('multisigApprove');

    beforeEach(() => {
        ctx = createMockCtx();
    });

    it('awaits the submission window and network receipt write before transport may continue', async () => {
        const callback = buildProgressCallback(ctx, OPERATION_ID, msgs);
        let release!: () => void;
        vi.mocked(ctx.updateTxOperation).mockImplementationOnce(async (_id, patch) => {
            expect(patch).toMatchObject({
                txHash: 'submitted',
                submissionWindow: { fromBlock: 98, toBlock: 105 },
                verificationContext: { genesisHash: 'original', rpcEndpoint: 'wss://original.invalid' },
            });
            await new Promise<void>((resolve) => {
                release = resolve;
            });
            return null;
        });
        let completed = false;
        const pending = callback({
            phase: 'submitting',
            txHash: 'submitted',
            dispatchOutcome: 'unknown',
            submissionWindow: { fromBlock: 98, toBlock: 105 },
            verificationContext: { genesisHash: 'original', rpcEndpoint: 'wss://original.invalid' },
        }).then(() => {
            completed = true;
        });
        await vi.waitFor(() => expect(release).toBeTypeOf('function'));
        expect(completed).toBe(false);
        release();
        await pending;
        expect(completed).toBe(true);
    });

    it('writes a refusal as the outcome alone', async () => {
        const callback = build(ctx, OPERATION_ID, msgs);
        await callback({ phase: 'refused', txHash: '0xtx', dispatchOutcome: 'failure' });
        expect(ctx.updateTxOperation).toHaveBeenCalledExactlyOnceWith(OPERATION_ID, {
            txHash: '0xtx',
            dispatchOutcome: 'failure',
        });
    });

    /** Creates callback and clears the initial totalSteps call from assertions. */
    function build(
        overrideCtx: ReturnType<typeof createMockCtx>,
        opId: string,
        overrideMsgs: TxProgressMessages,
        wrapperSignerKind?: Parameters<typeof buildProgressCallback>[3],
        wrapperTimeout?: number,
        route?: TxProgressRoute,
    ) {
        const cb = buildProgressCallback(overrideCtx, opId, overrideMsgs, wrapperSignerKind, wrapperTimeout, route);
        (overrideCtx.updateTxOperation as ReturnType<typeof vi.fn>).mockClear();
        overrideCtx.patches.length = 0;
        return cb;
    }

    it.each([
        ['transfer', {}, 'tx:devicePrompt.ledgerSigning', 'tx:devicePrompt.ledgerSigning'],
        ['staking', {}, 'tx:devicePrompt.ledgerSigning', 'tx:devicePrompt.ledgerSigning'],
        ['twoStepSetup', { step: 2 }, { key: 'tx:twoStepSetup.signing', params: { step: '2' } }, undefined],
    ] as const)('asks who holds a Ledger to approve a %s on it', (kind, params, signing, signingInner) => {
        const words = { ...buildTxMessages(kind, params), signingInner: 'tx:staking.signingInner' };
        const callback = buildProgressCallback(ctx, OPERATION_ID, words);
        callback({ phase: 'signing', isLedger: true });
        callback({ phase: 'signing_inner', isLedger: true });
        callback({ phase: 'signing_inner' });
        const said = ctx.patches.map(({ patch }) => patch.message).filter(Boolean);
        expect(said).toEqual([signing, signingInner ?? words.signingInner, words.signingInner]);
    });

    it('updates phase to signing with i18n key', () => {
        const callback = build(ctx, OPERATION_ID, msgs);
        callback({ phase: 'signing' });

        expect(ctx.updateTxOperation).toHaveBeenCalledOnce();
        const [opId, patch] = (ctx.updateTxOperation as ReturnType<typeof vi.fn>).mock.calls[0];
        expect(opId).toBe(OPERATION_ID);
        expect(patch.phase).toBe('signing');
        expect(patch.message).toBe('tx:multisigApprove.signing');
    });

    it('updates phase to submitting with txHash and deadline', () => {
        const now = Date.now();
        const callback = build(ctx, OPERATION_ID, msgs);
        callback({ phase: 'submitting', txHash: '0xabc' });

        expect(ctx.updateTxOperation).toHaveBeenCalledOnce();
        const patch = ctx.patches[0].patch;
        expect(patch.phase).toBe('submitting');
        expect(patch.message).toBe('tx:multisigApprove.submitting');
        expect(patch.txHash).toBe('0xabc');
        expect(patch.finalizationStatus).toBe('submitted');
        expect(patch.deadlineAt).toBeGreaterThanOrEqual(now + TX_INCLUSION_TIMEOUT_MS - 100);
    });

    it('updates phase to in_block with block info and i18n key', () => {
        const callback = build(ctx, OPERATION_ID, msgs);
        callback({
            phase: 'in_block',
            txHash: '0xdef',
            blockHash: '0xblock',
            blockNumber: '42',
        });

        expect(ctx.updateTxOperation).toHaveBeenCalledOnce();
        const patch = ctx.patches[0].patch;
        expect(patch.phase).toBe('in_block');
        expect(patch.message).toBe('tx:multisigApprove.inBlock');
        expect(patch.txHash).toBe('0xdef');
        expect(patch.blockHash).toBe('0xblock');
        expect(patch.blockNumber).toBe('42');
        expect(patch.finalizationStatus).toBe('in_block');
        expect(patch.deadlineAt).toBeUndefined();
    });

    it('handles sequential phases correctly', () => {
        const callback = build(ctx, OPERATION_ID, msgs);

        callback({ phase: 'signing' });
        callback({ phase: 'submitting', txHash: '0xabc' });
        callback({ phase: 'in_block', txHash: '0xabc', blockHash: '0xbh', blockNumber: '10' });

        expect(ctx.updateTxOperation).toHaveBeenCalledTimes(3);
        expect(ctx.patches[0].patch.phase).toBe('signing');
        expect(ctx.patches[1].patch.phase).toBe('submitting');
        expect(ctx.patches[2].patch.phase).toBe('in_block');
    });

    describe('chain status phases (ready, broadcast, in_block_unverified)', () => {
        it('ready writes shared status key', () => {
            const callback = build(ctx, OPERATION_ID, msgs);
            callback({ phase: 'ready' });

            expect(ctx.updateTxOperation).toHaveBeenCalledOnce();
            expect(ctx.patches[0].patch.message).toBe(TX_STATUS_KEYS.ready);
            expect(ctx.patches[0].patch.phase).toBe('submitting');
        });

        it('broadcast writes shared status key', () => {
            const callback = build(ctx, OPERATION_ID, msgs);
            callback({ phase: 'broadcast' });

            expect(ctx.updateTxOperation).toHaveBeenCalledOnce();
            expect(ctx.patches[0].patch.message).toBe(TX_STATUS_KEYS.broadcast);
        });

        it('in_block_unverified writes shared status key', () => {
            const callback = build(ctx, OPERATION_ID, msgs);
            callback({ phase: 'in_block_unverified' });

            expect(ctx.updateTxOperation).toHaveBeenCalledOnce();
            expect(ctx.patches[0].patch.message).toBe(TX_STATUS_KEYS.inBlockUnverified);
        });

        it('enforces monotonic sequence: an out-of-order status never overwrites the message', () => {
            const callback = build(ctx, OPERATION_ID, msgs);

            callback({ phase: 'broadcast' });
            callback({ phase: 'ready' });

            expect(ctx.patches[0].patch.message).toBe(TX_STATUS_KEYS.broadcast);
            // The late `ready` is swallowed for display but still counted as a step.
            expect(ctx.patches[1].patch).toEqual({ stepsDone: 2 });
        });

        it('enforces monotonic sequence: skips re-sent same status', () => {
            const callback = build(ctx, OPERATION_ID, msgs);

            callback({ phase: 'ready' });
            callback({ phase: 'ready' });

            expect(ctx.updateTxOperation).toHaveBeenCalledOnce();
        });
    });

    describe('verifying_inner phase', () => {
        it('writes verifyingInner key for staking messages', () => {
            const stakingMsgs = buildTxMessages('staking');
            const callback = build(ctx, OPERATION_ID, stakingMsgs);
            const now = Date.now();
            callback({ phase: 'verifying_inner' });

            expect(ctx.updateTxOperation).toHaveBeenCalledOnce();
            expect(ctx.patches[0].patch.phase).toBe('submitting');
            expect(ctx.patches[0].patch.message).toBe(TX_STATUS_KEYS.verifyingInner);
            expect(ctx.patches[0].patch.signingTarget).toBe('main');
            expect(ctx.patches[0].patch.deadlineAt).toBeGreaterThanOrEqual(now + INNER_ERA_PERIOD * 12 * 1000 - 150);
            expect(ctx.patches[0].patch.deadlineAt).toBeLessThanOrEqual(now + INNER_ERA_PERIOD * 12 * 1000 + 150);
        });

        it('is ignored when msgs.verifyingInner is undefined', () => {
            const noVerify: TxProgressMessages = {
                signing: 'test',
                submitting: 'test',
                ready: 'test',
                broadcast: 'test',
                inBlockUnverified: 'test',
                inBlock: 'test',
                done: 'test',
            };
            const callback = build(ctx, OPERATION_ID, noVerify);
            callback({ phase: 'verifying_inner' });

            expect(ctx.updateTxOperation).not.toHaveBeenCalled();
        });
    });

    describe('MEV Shield phases', () => {
        const mevMsgs = buildTxMessages('staking');

        it('signing_inner maps to phase=signing with signingInner message', () => {
            const callback = build(ctx, OPERATION_ID, mevMsgs);
            callback({ phase: 'signing_inner' });
            expect(ctx.updateTxOperation).toHaveBeenCalledOnce();
            expect(ctx.patches[0].patch.phase).toBe('signing');
            expect(ctx.patches[0].patch.message).toBe('tx:staking.signingInner');
        });

        it('encrypting maps to phase=signing with encrypting message', () => {
            const callback = build(ctx, OPERATION_ID, mevMsgs);
            callback({ phase: 'encrypting' });
            expect(ctx.updateTxOperation).toHaveBeenCalledOnce();
            expect(ctx.patches[0].patch.phase).toBe('signing');
            expect(ctx.patches[0].patch.message).toBe('tx:staking.encrypting');
        });

        it('signing_wrapper without device relay maps to phase=signing', () => {
            const callback = build(ctx, OPERATION_ID, mevMsgs);
            callback({ phase: 'signing_wrapper' });
            expect(ctx.updateTxOperation).toHaveBeenCalledOnce();
            expect(ctx.patches[0].patch.phase).toBe('signing');
            expect(ctx.patches[0].patch.message).toBe('tx:staking.signingWrapper');
        });

        it('signing_wrapper with ledger relay maps to phase=waiting_user with device message', () => {
            const callback = build(ctx, OPERATION_ID, mevMsgs, 'ledger');
            callback({ phase: 'signing_wrapper' });
            expect(ctx.updateTxOperation).toHaveBeenCalledOnce();
            expect(ctx.patches[0].patch.phase).toBe('waiting_user');
            expect(ctx.patches[0].patch.message).toBe('tx:staking.signingWrapperDevice');
        });

        it('signing_wrapper with ledger and wrapperSigningTimeoutMs sets deadlineAt', () => {
            const now = Date.now();
            const wrapperMs = 90_000;
            const callback = build(ctx, OPERATION_ID, mevMsgs, 'ledger', wrapperMs);
            callback({ phase: 'signing_wrapper' });
            const patch = ctx.patches[0].patch;
            expect(patch.phase).toBe('waiting_user');
            expect(patch.deadlineAt).toBeDefined();
            expect(patch.deadlineAt).toBeGreaterThanOrEqual(now + wrapperMs - 150);
            expect(patch.deadlineAt).toBeLessThanOrEqual(now + wrapperMs + 150);
        });

        it('signing_wrapper with qr_signer relay maps to phase=waiting_user', () => {
            const callback = build(ctx, OPERATION_ID, mevMsgs, 'qr_signer');
            callback({ phase: 'signing_wrapper' });
            expect(ctx.updateTxOperation).toHaveBeenCalledOnce();
            expect(ctx.patches[0].patch.phase).toBe('waiting_user');
        });

        it('submitting_encrypted maps to phase=submitting with encrypted message', () => {
            const now = Date.now();
            const callback = build(ctx, OPERATION_ID, mevMsgs);
            callback({ phase: 'submitting_encrypted', txHash: '0xwrapper' });
            expect(ctx.updateTxOperation).toHaveBeenCalledOnce();
            const patch = ctx.patches[0].patch;
            expect(patch.phase).toBe('submitting');
            expect(patch.message).toBe('tx:staking.submittingEncrypted');
            expect(patch.txHash).toBe('0xwrapper');
            expect(patch.finalizationStatus).toBe('submitted');
            expect(patch.deadlineAt).toBeGreaterThanOrEqual(now + TX_INCLUSION_TIMEOUT_MS - 100);
        });
    });

    describe('route step counting', () => {
        it('initializes totalSteps from the route and resets stepsDone', () => {
            buildProgressCallback(ctx, OPERATION_ID, buildTxMessages('staking'), undefined, undefined, 'mevOnchain');

            expect(ctx.patches[0].patch).toEqual({
                totalSteps: ROUTE_STEP_PHASES.mevOnchain.length,
                stepsDone: 0,
            });
        });

        it('defaults to the standard route', () => {
            buildProgressCallback(ctx, OPERATION_ID, msgs);

            expect(ctx.patches[0].patch).toEqual({
                totalSteps: ROUTE_STEP_PHASES.standard.length,
                stepsDone: 0,
            });
        });

        /**
         * Correspondence tests: emitting exactly the phases each route produces
         * (order verified against engine-papi.ts and mev-utils.ts) must drive
         * stepsDone to totalSteps, so the progress bar reaches 100%.
         */
        const routeCases: Array<{ route: TxProgressRoute; msgs: TxProgressMessages }> = [
            { route: 'standard', msgs: buildTxMessages('transfer') },
            { route: 'mevOnchain', msgs: buildTxMessages('staking') },
            { route: 'mevRelay', msgs: buildTxMessages('staking') },
            { route: 'wrapperRetry', msgs: buildTxMessages('staking') },
        ];

        it.each(routeCases)('$route: emitted phases drive stepsDone to totalSteps', ({ route, msgs: routeMsgs }) => {
            const callback = build(ctx, OPERATION_ID, routeMsgs, undefined, undefined, route);

            for (const phase of ROUTE_STEP_PHASES[route]) {
                callback({ phase });
            }

            const total = ROUTE_STEP_PHASES[route].length;
            const stepPatches = ctx.patches.map((p) => p.patch.stepsDone).filter((s): s is number => s != null);
            expect(stepPatches).toEqual(Array.from({ length: total }, (_, i) => i + 1));
        });

        it('announcementExecute messages cover every mevOnchain phase', () => {
            const callback = build(
                ctx,
                OPERATION_ID,
                buildTxMessages('announcementExecute'),
                undefined,
                undefined,
                'mevOnchain',
            );

            for (const phase of ROUTE_STEP_PHASES.mevOnchain) {
                callback({ phase });
            }

            const last = ctx.patches[ctx.patches.length - 1].patch;
            expect(last.stepsDone).toBe(ROUTE_STEP_PHASES.mevOnchain.length);
        });

        it('announcementExecute uses a neutral signingInner key, not the staking-specific one', () => {
            const announceMsgs = buildTxMessages('announcementExecute');
            const stakingMsgs = buildTxMessages('staking');
            expect(announceMsgs.signingInner).not.toBe(stakingMsgs.signingInner);
            expect(announceMsgs.signingInner).toBe(TX_STATUS_KEYS.signingInnerNeutral);
        });

        it('does not double-count a repeated phase', () => {
            const callback = build(ctx, OPERATION_ID, msgs, undefined, undefined, 'standard');

            callback({ phase: 'ready' });
            callback({ phase: 'ready' });

            const stepPatches = ctx.patches.map((p) => p.patch.stepsDone).filter((s): s is number => s != null);
            expect(stepPatches).toEqual([1]);
        });

        it('ignores phases outside the route', () => {
            const callback = build(ctx, OPERATION_ID, buildTxMessages('staking'), undefined, undefined, 'standard');

            callback({ phase: 'verifying_inner' });

            const stepPatches = ctx.patches.map((p) => p.patch.stepsDone).filter((s): s is number => s != null);
            expect(stepPatches).toEqual([]);
        });

        it('re-invocation for a new leg restarts the counter (two-step, wrapper retry)', () => {
            const first = build(ctx, OPERATION_ID, msgs, undefined, undefined, 'standard');
            first({ phase: 'signing' });
            first({ phase: 'submitting' });

            buildProgressCallback(ctx, OPERATION_ID, msgs, undefined, undefined, 'standard');

            const initPatch = ctx.patches[ctx.patches.length - 1].patch;
            expect(initPatch).toEqual({ totalSteps: ROUTE_STEP_PHASES.standard.length, stepsDone: 0 });
        });

        it('still counts a late out-of-order status swallowed by the sequence guard', () => {
            const callback = build(ctx, OPERATION_ID, msgs, undefined, undefined, 'standard');

            callback({ phase: 'broadcast' });
            callback({ phase: 'ready' });

            const stepPatches = ctx.patches.map((p) => p.patch.stepsDone).filter((s): s is number => s != null);
            expect(stepPatches).toEqual([1, 2]);
        });
    });
});
