import { canAffordFeeAndReserve } from '../balance';
/** Explicit direct sponsorship; recipient lookup never loads recipient signing material. */
import { fromHex, toHex } from '@polkadot-api/utils';
import { CRYPTO_PROFILES, isCryptoProfile } from '../../platform/subtensor-crypto';
import { accountAddressesEqual, findAccountByAddress } from '../../shared/identity';
import type {
    PrepareRecipientRegistrationPayload,
    RecipientRegistrationQuote,
    SubmitRecipientRegistrationPayload,
    StartSendTaoResult,
} from '../../shared/messages';
import { debug, errDetail } from '../../shared/logger';
import { buildTxMessages, SILENT_NETWORK_ERROR } from '../../shared/tx-messages';
import { signerBehaviorByKind } from '../../shared/signer-behavior';
import { withPinnedChainHandle } from '../chain';
import {
    readRecipientRegistration,
    verifyRecipientRegistration,
    buildRecipientRegistrationCall,
} from '../chain/recipient-registration';
import { verifyInnerTransaction } from '../mev-verify';
import { PALLETS, CALLS, STORAGE, CONSTANTS } from '../chain/pallets';
import { readCryptoAuthority } from '../signing/authority';
import { signAndSendExtrinsic } from '../signing/engine-papi';
import { OrderTime } from '../signing/order-time';
import { buildProgressCallback } from './tx-ops';
import { withFeeAuthorization, type ControllerContext } from './context';

const quoteSession = crypto.randomUUID();

function amount(value: unknown): bigint {
    if (
        (typeof value !== 'number' && typeof value !== 'bigint' && typeof value !== 'string') ||
        (typeof value === 'number' && !Number.isSafeInteger(value))
    )
        throw new Error('Invalid chain amount.');
    const result = BigInt(value);
    if (result < 0n) throw new Error('Invalid chain amount.');
    return result;
}

export async function prepareRecipientRegistration(
    ctx: ControllerContext,
    payload: PrepareRecipientRegistrationPayload,
): Promise<RecipientRegistrationQuote> {
    ctx.requireInitialized();
    const state = ctx.vault.requireUnlockedState();
    const network = state.settings.network;
    const session = ctx.vault.requireUnlockSession();
    const encrypted = ctx.vault.requireVault();
    const revision = ctx.vault.signingSessionRevision;
    const assertActive = () => {
        if (
            ctx.vault.unlockSession !== session ||
            ctx.vault.encryptedVault !== encrypted ||
            ctx.vault.signingSessionRevision !== revision ||
            ctx.vault.unlockedState?.settings.network.genesisHash !== network.genesisHash ||
            ctx.vault.unlockedState.settings.network.rpcEndpoint !== network.rpcEndpoint
        )
            throw new Error('Registration session changed.');
    };
    const read = await readRecipientRegistration(payload.recipient, network);
    assertActive();
    const quote: RecipientRegistrationQuote = {
        recipient: read.recipient,
        address: read.address,
        status: read.status,
        genesisHash: network.genesisHash,
        rpcEndpoint: network.rpcEndpoint,
        sessionRevision: revision,
        quoteSession,
        feeRao: '0',
        depositRao: '0',
    };
    if (read.status !== 'registration_required' || !payload.sponsorAddress) return quote;
    const sponsor = findAccountByAddress(state.accounts, payload.sponsorAddress);
    if (
        !sponsor ||
        !['software', 'ledger', 'qr_signer', 'dev'].includes(sponsor.signer.kind) ||
        accountAddressesEqual(sponsor.address, read.address)
    )
        throw new Error('Select a separate direct sponsor.');
    const { chain, receiver, blockHash } = read;
    const authority = isCryptoProfile(sponsor.cryptoType)
        ? await readCryptoAuthority(sponsor.address, sponsor.cryptoType, network)
        : undefined;
    if (
        authority &&
        CRYPTO_PROFILES[sponsor.cryptoType as keyof typeof CRYPTO_PROFILES].mode === 'rotating' &&
        !authority.descriptorRecord
    )
        throw new Error('Sponsor registration is required.');
    const call = buildRecipientRegistrationCall(chain, receiver, CALLS.HashedAccounts.register);
    const { payload: signerPayload } = await chain.getSignerPayload(call, sponsor.address);
    const nonce = amount(signerPayload.nonce);
    if (authority && authority.nonce !== nonce) throw new Error('Sponsor authority changed.');
    if (
        amount(signerPayload.specVersion) !== amount(read.version.specVersion) ||
        amount(signerPayload.transactionVersion) !== amount(read.version.transactionVersion)
    )
        throw new Error('Runtime changed.');
    const fee = await chain.getFeeEstimate(withFeeAuthorization(ctx, signerPayload));
    const deposit = amount(
        chain.getConstant(
            PALLETS.HashedAccounts,
            receiver.registrationDescriptor.type === 'Classical'
                ? CONSTANTS.HashedAccounts.RegistrationDeposit
                : CONSTANTS.HashedAccounts.MlDsaRegistrationDeposit,
        ),
    );
    const balance = (await chain.getStorage(PALLETS.System, STORAGE.System.Account, [sponsor.address], blockHash)) as {
        data: { free: unknown; reserved: unknown; frozen: unknown };
        providers: unknown;
    };
    const free = amount(balance.data.free),
        reserved = amount(balance.data.reserved),
        frozen = amount(balance.data.frozen);
    const ed = amount(chain.getConstant(PALLETS.Balances, CONSTANTS.Balances.ExistentialDeposit));
    if (
        !canAffordFeeAndReserve(
            { data: { free, reserved, frozen }, providers: amount(balance.providers) },
            fee,
            deposit,
            ed,
        )
    )
        throw new Error('Sponsor cannot afford the fee and permanent reserve.');
    assertActive();
    return {
        ...quote,
        sponsorAddress: sponsor.address,
        sponsorId: sponsor.id,
        sponsorKind: sponsor.signer.kind,
        profile: receiver.profile,
        nonce: nonce.toString(),
        authority: authority
            ? `${authority.generation}:${toHex(authority.descriptorRecord ?? new Uint8Array())}`
            : undefined,
        specVersion: signerPayload.specVersion,
        transactionVersion: signerPayload.transactionVersion,
        feeRao: fee.toString(),
        depositRao: deposit.toString(),
        callDataHex: toHex(call),
    };
}

function compareQuote(actual: RecipientRegistrationQuote, expected: RecipientRegistrationQuote) {
    for (const key of Object.keys(actual) as (keyof RecipientRegistrationQuote)[])
        if (actual[key] !== expected[key]) throw new Error('Registration terms changed. Review and approve again.');
    for (const key of Object.keys(expected) as (keyof RecipientRegistrationQuote)[])
        if (actual[key] !== expected[key]) throw new Error('Registration terms changed. Review and approve again.');
}

export async function submitRecipientRegistration(
    ctx: ControllerContext,
    payload: SubmitRecipientRegistrationPayload,
): Promise<StartSendTaoResult> {
    const time = new OrderTime();
    ctx.requireInitialized();
    const expected = payload.quote;
    if (!expected?.sponsorAddress || !expected.callDataHex || expected.status !== 'registration_required')
        throw new Error('Review registration costs first.');
    await ctx.verifyAuthForTransaction(payload.password, payload.passkeyPrfOutput);
    const recheck = async () => {
        const current = await prepareRecipientRegistration(ctx, {
            recipient: expected.recipient,
            sponsorAddress: expected.sponsorAddress,
        });
        compareQuote(current, expected);
        return current;
    };
    const quote = await recheck();
    const state = ctx.vault.requireUnlockedState();
    const network = state.settings.network;
    const adapter = ctx.createAdapterFromUnlockedState(state, quote.sponsorAddress!);
    const messages = buildTxMessages('customExtrinsic');
    const behavior = signerBehaviorByKind(adapter.signerKind);
    const operation = await ctx.createTxOperation({
        kind: 'transfer',
        signerKind: adapter.signerKind,
        phase: behavior.initialPhase,
        deadlineAt: time.opened(),
        message: behavior.initialMessage(messages.initialDevice) ?? messages.initial,
    });
    if (adapter.signerKind === 'qr_signer') ctx.registerQrSigningSession?.(operation.operationId, adapter);
    const registration = {
        recipient: quote.recipient,
        sponsorAddress: quote.sponsorAddress!,
        depositRao: quote.depositRao,
    };
    await ctx.updateTxOperation(operation.operationId, { registration });
    const progress = buildProgressCallback(ctx, operation.operationId, messages);
    void (async () => {
        let verifyingRegistration = false;
        try {
            const result = await signAndSendExtrinsic(
                network.rpcEndpoint,
                quote.sponsorAddress!,
                fromHex(quote.callDataHex!),
                adapter,
                network,
                async (event) => {
                    if (event.phase === 'submitting') await recheck();
                    await progress(event);
                },
                {
                    time,
                    preSignCheck: async ({ payload: signingPayload }) => {
                        await recheck();
                        if (amount(signingPayload.nonce).toString() !== quote.nonce)
                            throw new Error('Sponsor nonce changed.');
                    },
                },
            );
            verifyingRegistration = true;
            const message = await withPinnedChainHandle(
                network.rpcEndpoint,
                network.genesisHash,
                result.blockHash,
                async (chain) => {
                    if (!result.blockHash) throw new Error('Registration inclusion is unavailable.');
                    const receipt = await verifyInnerTransaction(chain, result.blockHash, result.txHash, true);
                    if (receipt.dispatchOutcome !== 'success') throw new Error('Registration dispatch is unverified.');
                    return verifyRecipientRegistration(chain, network, registration, receipt);
                },
            );
            await ctx.updateTxOperation(operation.operationId, {
                phase: 'done',
                dispatchOutcome: 'success',
                txHash: result.txHash,
                blockHash: result.blockHash,
                blockNumber: result.blockNumber,
                finalizationStatus: 'finalized',
                message,
                deadlineAt: undefined,
            });
            ctx.scheduleChainSyncAfterWalletChange();
        } catch (error) {
            debug('[recipient-registration]', 'registration failed', errDetail(error));
            await ctx.updateTxOperation(operation.operationId, {
                phase: 'error',
                ...(verifyingRegistration ? { dispatchOutcome: 'unknown' as const } : {}),
                deadlineAt: undefined,
                error:
                    (error as { i18nKey?: string }).i18nKey === SILENT_NETWORK_ERROR
                        ? SILENT_NETWORK_ERROR
                        : 'accounts:recipientRegistration.error',
            });
        }
    })();
    return { operationId: operation.operationId };
}
