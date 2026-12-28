import { getTxOperationStatus, type TxOpsControllerContext } from '../tx-ops';
import { readRecipientRegistration, buildRecipientRegistrationCall } from '../../chain/recipient-registration';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeAddress } from '@polkadot/util-crypto';
import { toHex } from '@polkadot-api/utils';
import { prepareRecipientRegistration, submitRecipientRegistration } from '../recipient-registration';
import {
    CRYPTO_PROFILES,
    decodeReceivingAddress,
    loadCryptoSdk,
    readCryptoIdentity,
    withCryptoKey,
    type CryptoProfile,
} from '../../../platform/subtensor-crypto';
import { gunzipSync } from 'node:zlib';
import type { ControllerContext } from '../context';
import { REVIEW_CHANGED_ERROR } from '../../../shared/tx-messages';
import { expectOwnClock } from '../../../test-helpers/order-clock';
const metadataHex = toHex(
    gunzipSync(readFileSync(new URL('../../signing/__fixtures__/runtime-487.scale.gz', import.meta.url))),
);
const mocks = vi.hoisted(() => ({ chain: undefined as any, submit: vi.fn(), authority: vi.fn(), verify: vi.fn() }));
vi.mock('../../../platform/storage', () => ({
    setSessionStorageValue: vi.fn(async () => {}),
    getLocalStorageValue: async () => null,
    setLocalStorageValue: async () => {},
    removeLocalStorageValue: async () => {},
}));
vi.mock('../../chain', async (original) => ({
    ...(await original<typeof import('../../chain')>()),
    getChainHandle: vi.fn(async () => mocks.chain),
    withPinnedChainHandle: vi.fn(async (_endpoint, _genesis, _block, read) => read(mocks.chain)),
}));
vi.mock('../../signing/engine-papi', () => ({ signAndSendExtrinsic: mocks.submit }));
vi.mock('../../mev-verify', () => ({ verifyInnerTransaction: mocks.verify }));
vi.mock('../../signing/authority', () => ({ readCryptoAuthority: mocks.authority }));
const network = {
    name: 'test',
    chainId: 'test',
    genesisHash: `0x${'12'.repeat(32)}`,
    rpcEndpoint: 'ws://test.invalid',
};
const sponsorAddress = encodeAddress(new Uint8Array(32).fill(9), 42);
let raw: string | null,
    enabled: boolean,
    fee: bigint,
    deposit: bigint,
    nonce: number,
    free: bigint,
    frozen: bigint,
    reserved: bigint,
    providers: number;
let ctx: ControllerContext;
const profiles = (Object.keys(CRYPTO_PROFILES) as CryptoProfile[]).filter(
    (profile) => CRYPTO_PROFILES[profile].mode === 'rotating',
);
const identities = new Map<
    CryptoProfile,
    Awaited<ReturnType<typeof readCryptoIdentity>> & { receivingAddress: string }
>();
beforeAll(async () => {
    vi.stubGlobal(
        'fetch',
        async (input: URL) =>
            new Response(readFileSync(fileURLToPath(input)), { headers: { 'Content-Type': 'application/wasm' } }),
    );
    await loadCryptoSdk();
    for (const profile of profiles)
        identities.set(
            profile,
            await withCryptoKey(profile, { kind: 'seed', bytes: new Uint8Array(32).fill(41) }, 0n, (key) => ({
                ...readCryptoIdentity(key),
                receivingAddress: key.receivingAddress,
            })),
        );
});
beforeEach(() => {
    vi.clearAllMocks();
    mocks.verify.mockImplementation(async () => ({
        found: true,
        callDataHex: await callHex(),
        signer: { type: 'signed', address: sponsorAddress },
        dispatchOutcome: 'success',
        events: [
            { event: { section: 'system', method: 'ExtrinsicSuccess', data: { length: 0 } } },
            {
                event: {
                    section: 'hashedAccounts',
                    method: 'Registered',
                    data: {
                        account: encodeAddress(identities.get('ed25519-hashed')!.accountId, 42),
                        sponsor: sponsorAddress,
                        deposit,
                        length: 3,
                    },
                },
            },
        ],
    }));
    raw = null;
    enabled = true;
    fee = 100n;
    deposit = 500n;
    nonce = 4;
    free = 10000n;
    frozen = 0n;
    reserved = 0n;
    providers = 1;
    mocks.chain = {
        getMetadataAtBlock: vi.fn(async () => metadataHex),
        buildStorageKey: vi.fn((_pallet, entry) => entry),
        getConstant: vi.fn((_pallet, name) => (name === 'ExistentialDeposit' ? 1n : deposit)),
        request: vi.fn(async (method: string) => {
            if (method === 'chain_getBlockHash') return network.genesisHash;
            if (method === 'chain_getFinalizedHead') return 'finalized';
            if (method === 'state_getRuntimeVersion') return { specVersion: 1, transactionVersion: 1 };
            if (method === 'state_getStorage') return raw;
            throw new Error(`Unexpected RPC ${method}`);
        }),
        getStorage: vi.fn(async (_pallet, name) =>
            name === 'HashedAccountsEnabled' ? enabled : { data: { free, frozen, reserved }, providers },
        ),
        buildCall: vi.fn((_pallet, _method, args) => new TextEncoder().encode(JSON.stringify(args))),
        getSignerPayload: vi.fn(async (_call, address) => ({
            payload: { address, nonce: String(nonce), specVersion: '1', transactionVersion: '1' },
        })),
        getFeeEstimate: vi.fn(async () => fee),
    };
    const sponsor = {
        id: 'sponsor',
        address: sponsorAddress,
        label: 'Sponsor',
        cryptoType: 'sr25519',
        signer: { kind: 'software' },
    };
    const state = { accounts: [sponsor], settings: { network: { ...network } } };
    const session = {},
        encrypted = {};
    ctx = {
        requireInitialized: vi.fn(),
        vault: {
            requireUnlockedState: () => state,
            unlockedState: state,
            requireUnlockSession: () => session,
            unlockSession: session,
            requireVault: () => encrypted,
            encryptedVault: encrypted,
            signingSessionRevision: 0,
        },
        verifyAuthForTransaction: vi.fn(async () => {}),
        createAdapterFromUnlockedState: vi.fn(() => ({ signerKind: 'software', signingTimeoutMs: 30000 })),
        createTxOperation: vi.fn(async () => ({ operationId: 'registration' })),
        updateTxOperation: vi.fn(async () => null),
        scheduleChainSyncAfterWalletChange: vi.fn(),
    } as unknown as ControllerContext;
    mocks.submit.mockImplementation(async (_rpc, _address, _call, _adapter, _network, progress, options) => {
        await options.preSignCheck({ payload: { nonce: String(nonce) } });
        await progress({
            phase: 'submitting',
            txHash: 'tx',
            dispatchOutcome: 'unknown',
            verificationContext: { genesisHash: network.genesisHash, rpcEndpoint: network.rpcEndpoint },
            submissionWindow: { fromBlock: '1', toBlock: '64' },
        });
        raw = registeredRaw();
        await progress({
            phase: 'in_block',
            txHash: 'tx',
            blockHash: 'included',
            blockNumber: '12',
            dispatchOutcome: 'success',
        });
        return { txHash: 'tx', blockHash: 'included', blockNumber: '12' };
    });
});
async function callHex() {
    const receiver = await decodeReceivingAddress(recipient());
    return toHex(buildRecipientRegistrationCall(mocks.chain, receiver, 'register'));
}
function registeredRaw() {
    const identity = identities.get('ed25519-hashed')!;
    return toHex(new Uint8Array([...identity.descriptor, ...new Uint8Array(8), ...identity.currentCommitment]));
}
function recipient(profile: CryptoProfile = 'ed25519-hashed') {
    return identities.get(profile)!.receivingAddress!;
}
function prepare(profile: CryptoProfile = 'ed25519-hashed') {
    return prepareRecipientRegistration(ctx, { recipient: recipient(profile), sponsorAddress });
}
describe('explicit recipient registration', () => {
    it.each(profiles)(
        'quotes canonical %s descriptor without recipient secrets or signer-readiness',
        async (profile) => {
            const quote = await prepare(profile);
            expect(quote).toMatchObject({
                profile,
                status: 'registration_required',
                sponsorAddress,
                feeRao: '100',
                depositRao: '500',
                nonce: '4',
            });
            expect(mocks.chain.buildCall.mock.calls[0][1]).toBe('register');
            expect(mocks.chain.getConstant).toHaveBeenCalledWith(
                'HashedAccounts',
                profile.endsWith('-hashed') ? 'RegistrationDeposit' : 'MlDsaRegistrationDeposit',
            );
            expect(mocks.authority).not.toHaveBeenCalled();
            expect(mocks.submit).not.toHaveBeenCalled();
            expect(mocks.chain.request).toHaveBeenCalledWith('state_getStorage', [
                profile.endsWith('-hashed') ? 'Accounts' : 'MlDsaAccounts',
                'finalized',
            ]);
        },
    );
    it('does not infer profiles or register any SS58 account', async () => {
        expect(await readRecipientRegistration(sponsorAddress, network)).toMatchObject({ status: 'not_required' });
        expect(mocks.chain.request).not.toHaveBeenCalled();
    });
    it.each(profiles)(
        'accepts identical registered %s descriptor at later generation without another reserve',
        async (profile) => {
            raw = toHex(
                new Uint8Array([
                    ...identities.get(profile)!.descriptor,
                    9,
                    ...new Uint8Array(7),
                    ...identities.get(profile)!.currentCommitment,
                ]),
            );
            expect(await prepare(profile)).toMatchObject({ status: 'registered', depositRao: '0', feeRao: '0' });
            expect(mocks.chain.buildCall).not.toHaveBeenCalled();
        },
    );
    it('rejects disabled, mismatched and missing finalized state', async () => {
        enabled = false;
        await expect(prepare()).rejects.toThrow('not enabled');
        enabled = true;
        raw = '0x1234';
        await expect(prepare()).rejects.toThrow('descriptor mismatch');
        mocks.chain.request.mockImplementation(async (method: string) =>
            method === 'chain_getBlockHash' ? network.genesisHash : null,
        );
        await expect(prepare()).rejects.toThrow('Finalized');
    });
    it('requires a different direct signer and rejects unknown or unsigned sponsors', async () => {
        for (const kind of ['watch_only', 'multisig', 'pure_proxy']) {
            (ctx.vault.unlockedState!.accounts[0].signer as any).kind = kind;
            await expect(prepare()).rejects.toThrow('separate direct sponsor');
        }
        const account = ctx.vault.unlockedState!.accounts[0];
        (account.signer as any).kind = 'software';
        account.address = encodeAddress(identities.get('ed25519-hashed')!.accountId, 0);
        await expect(
            prepareRecipientRegistration(ctx, { recipient: recipient(), sponsorAddress: account.address }),
        ).rejects.toThrow('separate direct sponsor');
    });
    it('uses reserve frozen floor independently of existing reserved funds and fee Preserve floor', async () => {
        free = 1000n;
        frozen = 500n;
        reserved = 10000n;
        await expect(prepare()).rejects.toThrow('cannot afford');
        free = 1100n;
        await expect(prepare()).resolves.toMatchObject({ depositRao: '500' });
        frozen = 0n;
        free = 600n;
        await expect(prepare()).rejects.toThrow('cannot afford');
        providers = 2;
        await expect(prepare()).resolves.toMatchObject({ depositRao: '500' });
        deposit = 0n;
        free = 100n;
        await expect(prepare()).rejects.toThrow('cannot afford');
    });
    it('registers at a fee a tenth over the one reviewed', async () => {
        const quote = await prepare();
        fee += fee / 10n;
        await expect(submitRecipientRegistration(ctx, { quote })).resolves.toBeDefined();
        await vi.waitFor(() =>
            expect(ctx.updateTxOperation).toHaveBeenCalledWith(
                'registration',
                expect.objectContaining({ phase: 'done' }),
            ),
        );
    });
    it.each(['fee', 'deposit', 'nonce', 'registered', 'network', 'revision', 'call'] as const)(
        'rejects stale %s terms before dispatch',
        async (change) => {
            const quote = await prepare();
            if (change === 'fee') fee *= 2n;
            if (change === 'deposit') deposit++;
            if (change === 'nonce') nonce++;
            if (change === 'registered') raw = registeredRaw();
            if (change === 'network') ctx.vault.unlockedState!.settings.network.rpcEndpoint = 'ws://other.invalid';
            if (change === 'revision') ctx.vault.signingSessionRevision++;
            if (change === 'call') quote.callDataHex = '0x1234';
            await expect(submitRecipientRegistration(ctx, { quote })).rejects.toThrow('terms changed');
            expect(mocks.submit).not.toHaveBeenCalled();
        },
    );
    it('drops a quote once the wallet is locked under it, not for an unlock or a background write', async () => {
        const during = (change: object) =>
            mocks.chain.getFeeEstimate.mockImplementationOnce(async () => {
                Object.assign(ctx.vault, change);
                return fee;
            });
        during({ unlockSession: {}, encryptedVault: {} });
        await expect(prepare()).resolves.toMatchObject({ status: 'registration_required' });
        during({ signingSessionRevision: 9 });
        await expect(prepare()).rejects.toMatchObject({ i18nKey: REVIEW_CHANGED_ERROR });
    });
    it('is awaited no longer than another order', async () => {
        const quote = await prepare();
        const press = () => submitRecipientRegistration(ctx, { quote });
        await expectOwnClock(ctx, mocks.submit, press, `Register receiving account · ${quote.address}`);
    });
    it.each([
        ['the wallet was locked', { signingSessionRevision: 9 }, REVIEW_CHANGED_ERROR],
        ['its terms changed', {}, 'accounts:recipientRegistration.error'],
    ])('leaves in its record that %s before it was sent', async (_, change, error) => {
        const quote = await prepare();
        mocks.submit.mockImplementation(async (_rpc, _address, _call, _adapter, _network, progress) => {
            nonce++;
            Object.assign(ctx.vault, change);
            await progress({ phase: 'submitting' });
        });
        await submitRecipientRegistration(ctx, { quote });
        await vi.waitFor(() =>
            expect(ctx.updateTxOperation).toHaveBeenLastCalledWith(
                'registration',
                expect.objectContaining({ phase: 'error', error }),
            ),
        );
    });
    it('authenticates, selects the explicit sponsor and persists finalized success', async () => {
        const quote = await prepare();
        await expect(submitRecipientRegistration(ctx, { quote, password: 'password' })).resolves.toEqual({
            operationId: 'registration',
        });
        await vi.waitFor(() =>
            expect(ctx.updateTxOperation).toHaveBeenCalledWith(
                'registration',
                expect.objectContaining({ phase: 'done', dispatchOutcome: 'success', finalizationStatus: 'finalized' }),
            ),
        );
        expect(ctx.verifyAuthForTransaction).toHaveBeenCalledWith('password', undefined);
        expect(ctx.createAdapterFromUnlockedState).toHaveBeenCalledWith(ctx.vault.unlockedState, sponsorAddress);
        expect(ctx.updateTxOperation).toHaveBeenCalledWith(
            'registration',
            expect.objectContaining({ dispatchOutcome: 'unknown', verificationContext: expect.anything() }),
        );
    });
    it('rejects concurrent registration during asynchronous signing before submission', async () => {
        const quote = await prepare();
        mocks.submit.mockImplementation(async (_rpc, _address, _call, _adapter, _network, progress) => {
            raw = registeredRaw();
            await progress({ phase: 'submitting' });
            throw new Error('must not submit');
        });
        await submitRecipientRegistration(ctx, { quote });
        await vi.waitFor(() =>
            expect(ctx.updateTxOperation).toHaveBeenCalledWith(
                'registration',
                expect.objectContaining({ phase: 'error' }),
            ),
        );
        expect(ctx.updateTxOperation).not.toHaveBeenCalledWith(
            'registration',
            expect.objectContaining({ phase: 'done' }),
        );
    });
    it.each(['failure', 'unknown'])('keeps %s dispatch evidence and never reports success', async (outcome) => {
        const quote = await prepare();
        mocks.submit.mockImplementation(async (_rpc, _address, _call, _adapter, _network, progress) => {
            await progress({ phase: 'in_block', txHash: 'failed', blockHash: 'block', dispatchOutcome: outcome });
            throw new Error(outcome);
        });
        await submitRecipientRegistration(ctx, { quote });
        await vi.waitFor(() =>
            expect(ctx.updateTxOperation).toHaveBeenCalledWith(
                'registration',
                expect.objectContaining({ phase: 'error' }),
            ),
        );
        expect(ctx.updateTxOperation).toHaveBeenCalledWith(
            'registration',
            expect.objectContaining({ dispatchOutcome: outcome }),
        );
        expect(ctx.updateTxOperation).not.toHaveBeenCalledWith(
            'registration',
            expect.objectContaining({ phase: 'done' }),
        );
    });
    it('rejects an unregistered rotating sponsor and rechecks its authority generation', async () => {
        ctx.vault.unlockedState!.accounts[0].cryptoType = 'ed25519-hashed';
        const snapshot = { nonce: 4n, generation: 0n, descriptorRecord: undefined as Uint8Array | undefined };
        mocks.authority.mockResolvedValue(snapshot);
        await expect(prepare()).rejects.toThrow('Sponsor registration');
        snapshot.descriptorRecord = new Uint8Array([1, 2]);
        const quote = await prepare();
        snapshot.generation++;
        await expect(submitRecipientRegistration(ctx, { quote })).rejects.toThrow('terms changed');
    });
    it('does not submit when authentication fails', async () => {
        const quote = await prepare();
        vi.mocked(ctx.verifyAuthForTransaction).mockRejectedValue(new Error('Authentication failed'));
        await expect(submitRecipientRegistration(ctx, { quote })).rejects.toThrow('Authentication failed');
        expect(mocks.submit).not.toHaveBeenCalled();
    });
    it('reports idempotent success with zero new reserve when another sponsor wins after submission', async () => {
        mocks.verify.mockResolvedValue({
            callDataHex: await callHex(),
            signer: { type: 'signed', address: sponsorAddress },
            found: true,
            dispatchOutcome: 'success',
            events: [{ event: { section: 'system', method: 'ExtrinsicSuccess', data: { length: 0 } } }],
        });
        const quote = await prepare();
        await submitRecipientRegistration(ctx, { quote });
        await vi.waitFor(() =>
            expect(ctx.updateTxOperation).toHaveBeenCalledWith(
                'registration',
                expect.objectContaining({
                    phase: 'done',
                    message: { key: 'accounts:recipientRegistration.alreadyRegistered' },
                }),
            ),
        );
    });
    it.each([
        undefined,
        [],
        [
            { event: { section: 'system', method: 'ExtrinsicSuccess', data: { length: 0 } } },
            { event: { section: 'hashedAccounts', method: 'Registered', data: { length: 0 } } },
        ],
    ])('keeps missing or malformed registration evidence unknown', async (events) => {
        mocks.verify.mockResolvedValue({ dispatchOutcome: 'success', events });
        await submitRecipientRegistration(ctx, { quote: await prepare() });
        await vi.waitFor(() =>
            expect(ctx.updateTxOperation).toHaveBeenCalledWith(
                'registration',
                expect.objectContaining({ phase: 'error', dispatchOutcome: 'unknown' }),
            ),
        );
    });
    it.each(['normal', 'idempotent', 'malformed', 'missing'] as const)(
        'recovers %s registration evidence through existing verification-only refresh after restart',
        async (mode) => {
            raw = registeredRaw();
            const registration = { recipient: recipient(), sponsorAddress, depositRao: '500' };
            if (mode === 'malformed') registration.depositRao = 'invalid';
            if (mode === 'idempotent')
                mocks.verify.mockResolvedValue({
                    callDataHex: await callHex(),
                    signer: { type: 'signed', address: sponsorAddress },
                    found: true,
                    dispatchOutcome: 'success',
                    events: [{ event: { section: 'system', method: 'ExtrinsicSuccess', data: { length: 0 } } }],
                });
            if (mode === 'missing') mocks.verify.mockResolvedValue({ found: true, dispatchOutcome: 'success' });
            const operation = {
                operationId: 'saved',
                kind: 'transfer',
                signerKind: 'software',
                phase: 'error',
                txHash: 'tx',
                blockHash: 'included',
                dispatchOutcome: 'unknown',
                verificationContext: { genesisHash: network.genesisHash, rpcEndpoint: network.rpcEndpoint },
                registration,
                createdAt: Date.now(),
                updatedAt: Date.now(),
            };
            const restarted = {
                requireInitialized: vi.fn(),
                lastTxOperationCleanupAt: Date.now(),
                txOperations: { saved: operation },
                txOperationByRequestId: {},
                txOperationByTxHash: {},
                runTxOperationExclusive: async (run: () => Promise<unknown>) => run(),
            } as unknown as TxOpsControllerContext;
            const result = await getTxOperationStatus(restarted, { operationId: 'saved', refresh: true });
            if (mode === 'malformed' || mode === 'missing')
                expect(result).toMatchObject({ phase: 'error', dispatchOutcome: 'unknown' });
            else
                expect(result).toMatchObject({
                    phase: 'done',
                    dispatchOutcome: 'success',
                    message: {
                        key:
                            mode === 'normal'
                                ? 'accounts:recipientRegistration.finality'
                                : 'accounts:recipientRegistration.alreadyRegistered',
                    },
                });
            expect(mocks.submit).not.toHaveBeenCalled();
            expect(mocks.verify).toHaveBeenCalledWith(mocks.chain, 'included', 'tx', true);
        },
    );
    it('rejects a restored receipt for another call even when the recipient is registered', async () => {
        mocks.verify.mockResolvedValue({
            found: true,
            dispatchOutcome: 'success',
            callDataHex: '0xdeadbeef',
            events: [{ event: { section: 'system', method: 'ExtrinsicSuccess', data: { length: 0 } } }],
        });
        await submitRecipientRegistration(ctx, { quote: await prepare() });
        await vi.waitFor(() =>
            expect(ctx.updateTxOperation).toHaveBeenCalledWith(
                'registration',
                expect.objectContaining({ phase: 'error', dispatchOutcome: 'unknown' }),
            ),
        );
    });
    it('rejects the wrong included sponsor even for an idempotent register call', async () => {
        mocks.verify.mockResolvedValue({
            found: true,
            dispatchOutcome: 'success',
            callDataHex: await callHex(),
            signer: { type: 'signed', address: encodeAddress(new Uint8Array(32).fill(7), 42) },
            events: [{ event: { section: 'system', method: 'ExtrinsicSuccess', data: { length: 0 } } }],
        });
        await submitRecipientRegistration(ctx, { quote: await prepare() });
        await vi.waitFor(() =>
            expect(ctx.updateTxOperation).toHaveBeenCalledWith(
                'registration',
                expect.objectContaining({ phase: 'error', dispatchOutcome: 'unknown' }),
            ),
        );
    });
    it('does not accept dispatch success without finalized registration readback', async () => {
        const quote = await prepare();
        mocks.submit.mockResolvedValue({ txHash: 'tx', blockHash: 'included' });
        await submitRecipientRegistration(ctx, { quote });
        await vi.waitFor(() =>
            expect(ctx.updateTxOperation).toHaveBeenCalledWith(
                'registration',
                expect.objectContaining({ phase: 'error' }),
            ),
        );
    });
});
