import { SDK_PQ_MESSAGE_UNSUPPORTED } from '../../shared/constants';
/** Explicit owner approval for message setup; never resolves a dApp signing request. */
import { fromHex, toHex } from '@polkadot-api/utils';
import { CRYPTO_PROFILES, isCryptoProfile } from '../../platform/subtensor-crypto';
import { findAccountByAddress } from '../../shared/identity';
import type {
    MessageAuthorityQuote,
    PrepareMessageAuthorityPayload,
    SubmitMessageAuthorityPayload,
    StartSendTaoResult,
} from '../../shared/messages';
import { debug, errDetail } from '../../shared/logger';
import { PALLETS, CALLS } from '../chain/pallets';
import { getChainHandle } from '../chain';
import { readCryptoAuthority } from '../signing/authority';
import { signAndSendExtrinsic } from '../signing/engine-papi';
import { OrderTime } from '../signing/order-time';
import { buildProgressCallback } from './tx-ops';
import { buildTxMessages } from '../../shared/tx-messages';
import { withFeeAuthorization, type ControllerContext } from './context';

export async function prepareMessageAuthority(
    ctx: ControllerContext,
    payload: PrepareMessageAuthorityPayload,
): Promise<MessageAuthorityQuote> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    const network = state.settings.network;
    const account = findAccountByAddress(state.accounts, payload.address);
    if (!account || !isCryptoProfile(account.cryptoType) || account.signer.kind !== 'software')
        throw new Error('Unsupported message account.');
    if (CRYPTO_PROFILES[account.cryptoType].message === null)
        throw Object.assign(new Error(SDK_PQ_MESSAGE_UNSUPPORTED), {
            i18nKey: 'accounts:messageAuthority.unsupported',
        });
    const session = ctx.vault.requireUnlockSession();
    const revision = ctx.vault.signingSessionRevision;
    const assertActive = () => {
        if (
            ctx.vault.unlockSession !== session ||
            ctx.vault.signingSessionRevision !== revision ||
            ctx.vault.unlockedState?.settings.network.genesisHash !== network.genesisHash ||
            ctx.vault.unlockedState.settings.network.rpcEndpoint !== network.rpcEndpoint
        )
            throw new Error('Signing session changed.');
    };
    const profile = account.cryptoType;
    const snapshot = await readCryptoAuthority(account.address, profile, network);
    assertActive();
    const status = !snapshot.descriptorRecord
        ? 'registration_required'
        : snapshot.generation > 0n
          ? 'ready'
          : 'setup_required';
    const chain = await getChainHandle(network.rpcEndpoint);
    const quote: MessageAuthorityQuote = {
        address: account.address,
        profile,
        genesisHash: network.genesisHash,
        rpcEndpoint: network.rpcEndpoint,
        status,
        generation: snapshot.generation.toString(),
        nonce: snapshot.nonce.toString(),
    };
    assertActive();
    if (!payload.action || status === 'registration_required') return quote;
    const action = payload.action;
    if (action !== 'retire' || status === 'ready') throw new Error('Invalid message setup action.');
    const call = chain.buildCall(PALLETS.System, CALLS.System.remark, { remark: new Uint8Array() });
    const { payload: signerPayload } = await chain.getSignerPayload(call, account.address);
    const fee = await chain.getFeeEstimate(withFeeAuthorization(ctx, signerPayload));
    assertActive();
    return {
        ...quote,
        action,
        callDataHex: toHex(call),
        feeRao: fee.toString(),
    };
}

export async function submitMessageAuthority(
    ctx: ControllerContext,
    payload: SubmitMessageAuthorityPayload,
): Promise<StartSendTaoResult> {
    const time = new OrderTime();
    ctx.requireInitialized();
    await ctx.verifyAuthForTransaction(payload.password, payload.passkeyPrfOutput);
    const expected = payload.quote;
    if (!expected?.action || !expected.callDataHex || !expected.feeRao)
        throw new Error('Review the message setup fee first.');
    const quote = await prepareMessageAuthority(ctx, {
        address: expected.address,
        action: expected.action,
    });
    for (const key of [
        'address',
        'profile',
        'genesisHash',
        'rpcEndpoint',
        'status',
        'action',
        'callDataHex',
        'feeRao',
        'generation',
        'nonce',
    ] as const) {
        if (quote[key] !== expected[key]) throw new Error('Setup terms changed. Review and approve the fee again.');
    }
    const state = ctx.vault.requireUnlockedState();
    const network = state.settings.network;
    const adapter = ctx.createAdapterFromUnlockedState(state, quote.address);
    const messages = buildTxMessages('customExtrinsic');
    const operation = await ctx.createTxOperation({
        kind: 'transfer',
        signerKind: 'software',
        phase: 'signing',
        deadlineAt: time.opened(),
        message: messages.initial,
    });
    void (async () => {
        try {
            const result = await signAndSendExtrinsic(
                network.rpcEndpoint,
                quote.address,
                fromHex(quote.callDataHex!),
                adapter,
                network,
                buildProgressCallback(ctx, operation.operationId, messages),
                {
                    time,
                    preSignCheck: async () => {
                        const current = await prepareMessageAuthority(ctx, {
                            address: quote.address,
                            action: quote.action,
                        });
                        for (const key of [
                            'genesisHash',
                            'rpcEndpoint',
                            'callDataHex',
                            'feeRao',
                            'generation',
                            'nonce',
                        ] as const)
                            if (current[key] !== quote[key])
                                throw new Error('Setup terms changed. Review and approve the fee again.');
                    },
                },
            );
            await ctx.updateTxOperation(operation.operationId, {
                phase: 'done',
                dispatchOutcome: 'success',
                txHash: result.txHash,
                blockHash: result.blockHash,
                blockNumber: result.blockNumber,
                message: messages.done,
                deadlineAt: undefined,
            });
        } catch (error) {
            debug('[message-authority]', 'setup transaction failed', errDetail(error));
            await ctx.updateTxOperation(operation.operationId, {
                phase: 'error',
                deadlineAt: undefined,
                error:
                    error instanceof Error
                        ? ((error as Error & { i18nKey?: string }).i18nKey ?? error.message)
                        : 'Message setup failed.',
            });
        }
    })();
    return { operationId: operation.operationId };
}
