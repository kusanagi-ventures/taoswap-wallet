import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeAddress } from '@polkadot/util-crypto';
import { fromHex, toHex } from '@polkadot-api/utils';
import { blake2b } from '@noble/hashes/blake2b';
import { getExtrinsicDecoder } from '@polkadot-api/tx-utils';
import { decodeExtrinsicSigner } from '../../chain/authorization';
import { parseMetadataHex } from '../../chain/metadata';
import { initChainUtilsFromMetadata } from '../../chain-utils';
import { buildAsMultiExtrinsic } from '../../multisig-service';
import { buildCall, buildBatchAll } from '../../chain/call';
import { decodeCallRecursive } from '../../chain/call-decoder';
import {
    CRYPTO_PROFILES,
    loadCryptoSdk,
    withCryptoKey,
    decodeReceivingAddress,
    type CryptoProfile,
} from '../../../platform/subtensor-crypto';
import {
    prepareTransferQuote,
    prepareRecoveredTransferQuote,
    assertTransferQuote,
    estimateFee,
    startSendTao,
    decodeAnnouncementDescription,
} from '../extrinsic';
import {
    estimateMultisigFee,
    estimateMultisigActionFee,
    approveMultisigOperation,
    startMultisigOperation,
    assertMultisigCallReady,
    assertCallDataMatchesHash,
    getCachedCallData,
} from '../multisig';
import { assertAnnouncedCallReady, estimateExecuteAnnouncementFee, executeAnnouncement } from '../announcements';
import { estimateProxyFee } from '../proxy';
import type { PendingAnnouncement } from '../../../shared/types';
import type { ControllerContext } from '../context';
import type { EstimateFeePayload } from '../../../shared/messages';
import { TRANSFER_ANNOUNCED_MESSAGE, WALLET_LOCKED_ERROR } from '../../../shared/tx-messages';
import { inTao } from '../../../shared/order-summary';
import { expectOwnClock } from '../../../test-helpers/order-clock';
const mocks = vi.hoisted(() => ({
    chain: undefined as any,
    submit: vi.fn(),
    authority: vi.fn(),
    receiving: vi.fn(),
    balances: vi.fn(),
}));
vi.mock('../../chain', async (original) => ({
    ...(await original<typeof import('../../chain')>()),
    getChainHandle: vi.fn(async () => mocks.chain),
}));
vi.mock('../../signing/engine-papi', () => ({ signAndSendExtrinsic: mocks.submit }));
vi.mock('../../signing/authority', () => ({ readCryptoAuthority: mocks.authority }));
vi.mock('../accounts', () => ({ getReceivingAddress: mocks.receiving }));
vi.mock('../../balance', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../balance')>()),
    fetchBalances: mocks.balances,
}));
vi.mock('../tx-ops', () => ({ buildProgressCallback: () => vi.fn() }));
vi.mock('../../proxy-filter', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../proxy-filter')>()),
    getProxyFilterData: vi.fn(async () => ({
        specVersion: 487,
        types: [],
        filters: [
            { proxyType: 'Transfer', mode: 'Allow', calls: [{ palletName: 'balances', callName: '*' }] },
            {
                proxyType: 'NonTransfer',
                mode: 'Allow',
                calls: ['utility', 'hashedAccounts'].map((palletName) => ({ palletName, callName: '*' })),
            },
        ],
    })),
}));
vi.mock('../../../platform/storage', () => ({
    getLocalStorageValue: vi.fn(async () => undefined),
    setLocalStorageValue: vi.fn(async () => {}),
    removeLocalStorageValue: vi.fn(),
    setSessionStorageValue: vi.fn(async () => {}),
}));
const network = {
    name: 'test',
    chainId: 'test',
    genesisHash: `0x${'12'.repeat(32)}`,
    rpcEndpoint: 'ws://test.invalid',
};
const sender = encodeAddress(new Uint8Array(32).fill(9), 42);
const real = encodeAddress(new Uint8Array(32).fill(8), 42);
const multi = encodeAddress(new Uint8Array(32).fill(7), 42);
const other = encodeAddress(new Uint8Array(32).fill(6), 42);
const profiles = Object.keys(CRYPTO_PROFILES) as CryptoProfile[];
const receivers = new Map<CryptoProfile, { address: string; input: string; record: string }>();
const metadataHex = toHex(
    gunzipSync(readFileSync(new URL('../../signing/__fixtures__/runtime-487.scale.gz', import.meta.url))),
);
const parsed = parseMetadataHex(metadataHex);
let ctx: ControllerContext,
    state: any,
    registered: boolean,
    enabled: boolean,
    fee: bigint,
    nonce: number,
    consent: boolean,
    free: bigint,
    frozen: bigint,
    reserved: bigint,
    providers: number,
    consumers: number;
const raw = new Map<string, string>();
beforeAll(async () => {
    vi.stubGlobal(
        'fetch',
        async (input: URL) =>
            new Response(readFileSync(fileURLToPath(input)), { headers: { 'Content-Type': 'application/wasm' } }),
    );
    await loadCryptoSdk();
    for (const profile of profiles)
        receivers.set(
            profile,
            await withCryptoKey(profile, { kind: 'seed', bytes: new Uint8Array(32).fill(41) }, 0n, (key) => ({
                address: encodeAddress(key.accountId, 42),
                input: key.receivingAddress,
                record: toHex(new Uint8Array([...key.descriptor, ...new Uint8Array(8), ...key.currentCommitment])),
            })),
        );
});
beforeEach(() => {
    vi.clearAllMocks();
    registered = true;
    enabled = true;
    fee = 100n;
    nonce = 4;
    consent = false;
    free = 100000n;
    frozen = 0n;
    reserved = 0n;
    providers = 1;
    consumers = 0;
    raw.clear();
    for (const value of receivers.values()) raw.set(value.address, value.record);
    const session = {},
        encrypted = {};
    state = {
        accounts: [
            { id: 'sender', address: sender, cryptoType: 'sr25519', signer: { kind: 'software' }, label: 'sender' },
            {
                id: 'multi',
                address: multi,
                cryptoType: 'sr25519',
                signer: { kind: 'multisig', threshold: 2, signatories: [sender, other] },
                label: 'multi',
            },
        ],
        settings: { network: { ...network } },
        networkData: {},
        proxyRelationships: [],
        pendingAnnouncements: [],
        multisigCallDataCache: {},
        announcementCallDataCache: {},
    };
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
            touchActivity: vi.fn(),
            patchAndPersistVault: vi.fn(async (fn) => fn(state)),
        },
        resolveAccount: (_s: any, a: string) => state.accounts.find((a2: any) => a2.address === a),
        verifyAuthForTransaction: vi.fn(),
        createAdapterFromUnlockedState: vi.fn(() => ({ signerKind: 'software', signingTimeoutMs: 30000 })),
        createTxOperation: vi.fn(async () => ({ operationId: 'transfer' })),
        updateTxOperation: vi.fn(async () => null),
        ensurePendingReconcileAlarm: vi.fn(),
        reconcileActivePending: vi.fn(),
    } as unknown as ControllerContext;
    mocks.chain = {
        genesisHash: network.genesisHash,
        specVersion: 487,
        transactionVersion: 1,
        getMetadataHex: () => metadataHex,
        decodeCall: (hex: string) => decodeCallRecursive(parsed, hex),
        runtimeCall: vi.fn(async () => ({ weight: { ref_time: 1n, proof_size: 1n }, class: { type: 'Normal' } })),
        decodeRuntimeCallResult: vi.fn(() => ({ weight: { ref_time: 1n, proof_size: 1n }, class: { type: 'Normal' } })),
        assembleSignedExtrinsic: vi.fn(async () => ({ signedTxBytes: new Uint8Array([8, 132]) })),
        buildCall: (p: string, c: string, a: any) => buildCall(parsed, p, c, a),
        buildBatchAll: (calls: Uint8Array[]) => buildBatchAll(parsed, calls),
        decodeCallRecursive: (hex: string) => decodeCallRecursive(parsed, hex),
        buildStorageKey: (_p: string, n: string, a: string[]) => `${n}:${a.join(':')}`,
        getMetadataAtBlock: vi.fn(async () => metadataHex),
        request: vi.fn(async (method: string, args: any[]) => {
            if (method === 'chain_getBlockHash') return network.genesisHash;
            if (method === 'chain_getFinalizedHead') return 'finalized';
            if (method === 'chain_getHeader') return { number: '0x0a' };
            if (method === 'state_getRuntimeVersion') return { specVersion: 487, transactionVersion: 1 };
            if (method === 'state_call') return '0x0102';
            if (method === 'state_getStorage')
                return args[0].startsWith('RealPaysFee')
                    ? consent
                        ? '0x'
                        : null
                    : registered
                      ? (raw.get(args[0].split(':')[1]) ?? null)
                      : null;
            throw Error(method);
        }),
        getStorage: vi.fn(async (_p: string, n: string) =>
            n === 'HashedAccountsEnabled'
                ? enabled
                : n === 'AnnouncementValidFrom'
                  ? undefined
                  : n === 'Announcements'
                    ? [[], 0n]
                    : { data: { free, reserved, frozen }, providers, consumers },
        ),
        getConstant: (_p: string, n: string) => {
            if (n === 'BlockWeights')
                return { per_class: { normal: { max_extrinsic: { ref_time: 100n, proof_size: 100n } } } };
            if (n === 'BlockLength') return { normal: 100_000 };
            return n === 'ExistentialDeposit' ? 1n : 500n;
        },
        getSignerPayload: vi.fn(async (call: Uint8Array, address: string) => ({
            payload: {
                address,
                genesisHash: network.genesisHash,
                blockHash: network.genesisHash,
                blockNumber: '1',
                era: '0x00',
                tip: '0',
                method: toHex(call),
                nonce: String(nonce),
                specVersion: '487',
                transactionVersion: '1',
            },
        })),
        getFeeEstimate: vi.fn(async () => fee),
    };
    mocks.balances.mockImplementation(async (addresses: string[]) =>
        Object.fromEntries(addresses.map((a) => [a, free])),
    );
    mocks.authority.mockResolvedValue({ nonce: 4n, generation: 2n, descriptorRecord: new Uint8Array([3]) });
    mocks.receiving.mockImplementation(
        async (_ctx: any, { address }: { address: string }) =>
            [...receivers.values()].find((r) => r.address === address)!.input,
    );
    mocks.submit.mockImplementation(async (_rpc, _from, bytes, _adapter, _network, progress, options) => {
        const { payload } = await mocks.chain.getSignerPayload(bytes, sender);
        await options?.preSignCheck?.({ chain: mocks.chain, payload });
        await progress?.({ phase: 'submitting' });
        return { txHash: '0x01', blockHash: '0x02' };
    });
});
function input(profile: CryptoProfile): EstimateFeePayload {
    return { fromAddress: sender, toAddress: receivers.get(profile)!.input, amountRao: '1000' };
}
function proxy(delayed = false, multisig = false) {
    state.proxyRelationships.push({
        kind: 'proxy',
        realAddress: real,
        delegateAddress: multisig ? multi : sender,
        proxyType: 'Any',
        delay: delayed ? 5 : 0,
    });
    return { pureAddress: real, proxyType: 'Any' };
}
describe('prepared transfer runtime487 contract', () => {
    it.each(profiles)(
        'builds exact guarded or legacy bytes for %s across direct/proxy/delayed/multisig/threshold1',
        async (profile) => {
            for (const route of [
                'direct',
                'proxy',
                'delayed',
                'multisig',
                'threshold1',
                'multisig-proxy',
                'multisig-delayed',
            ]) {
                state.proxyRelationships = [];
                const multisig = route.includes('multisig') || route === 'threshold1';
                state.accounts[1].signer.threshold = route === 'threshold1' ? 1 : 2;
                const viaPureProxy =
                    route.includes('proxy') || route.includes('delayed')
                        ? proxy(route.includes('delayed'), multisig)
                        : undefined;
                const quote = await prepareTransferQuote(
                    ctx,
                    { ...input(profile), viaPureProxy },
                    multisig ? multi : undefined,
                );
                expect(quote.innerCallHash).toBe(toHex(blake2b(fromHex(quote.innerCallHex), { dkLen: 32 })));
                const decoded = decodeCallRecursive(parsed, quote.innerCallHex);
                const rotating = CRYPTO_PROFILES[profile].mode === 'rotating';
                expect(decoded.palletName).toBe(rotating ? 'Utility' : 'Balances');
                if (rotating) {
                    expect(decoded.innerCalls?.map((c) => c.methodName)).toEqual([
                        'check_registered',
                        'transfer_keep_alive',
                    ]);
                    const sdk = await decodeReceivingAddress(receivers.get(profile)!.input);
                    expect((decoded.innerCalls![0].args.descriptor as any).value.initial_commitment).toBe(
                        toHex(sdk.registrationDescriptor.value.initial_commitment),
                    );
                }
                const outer = decodeCallRecursive(parsed, quote.callDataHex);
                expect(outer.palletName).toBe(
                    multisig ? 'Multisig' : viaPureProxy ? 'Proxy' : rotating ? 'Utility' : 'Balances',
                );
                if (multisig)
                    expect(outer.methodName).toBe(route === 'threshold1' ? 'as_multi_threshold_1' : 'as_multi');
                if (viaPureProxy)
                    expect(decodeCallRecursive(parsed, quote.wrappedCallHex).methodName).toBe(
                        route.includes('delayed') ? 'announce' : 'proxy',
                    );
                expect(mocks.chain.getSignerPayload).toHaveBeenLastCalledWith(fromHex(quote.callDataHex), sender);
                expect(quote.feePayer).toBe(sender);
            }
        },
    );
    it.each(profiles.filter((p) => CRYPTO_PROFILES[p].mode === 'rotating'))(
        'atomically registers %s once and requires separate registration for indirect routes',
        async (profile) => {
            registered = false;
            const direct = await prepareTransferQuote(ctx, input(profile));
            expect(decodeCallRecursive(parsed, direct.innerCallHex).innerCalls?.map((c) => c.methodName)).toEqual([
                'register',
                'transfer_keep_alive',
            ]);
            const sdk = await decodeReceivingAddress(receivers.get(profile)!.input);
            expect(
                (decodeCallRecursive(parsed, direct.innerCallHex).innerCalls![0].args.descriptor as any).value
                    .initial_commitment,
            ).toBe(toHex(sdk.registrationDescriptor.value.initial_commitment));
            expect(direct.registrationDepositRao).toBe('500');
            expect(direct.registrationSponsor).toBe(sender);
            const indirect = await prepareTransferQuote(ctx, { ...input(profile), viaPureProxy: proxy() });
            expect(indirect.requiredRegistration).toBe(input(profile).toAddress);
            expect(indirect.callDataHex).toBe('');
            for (const threshold of [1, 2]) {
                state.accounts[1].signer.threshold = threshold;
                const q = await prepareTransferQuote(ctx, input(profile), multi);
                expect(q.requiredRegistration).toBe(input(profile).toAddress);
            }
        },
    );
    it('preserves transfer_all inside both registered and registration batches', async () => {
        for (const status of [true, false]) {
            registered = status;
            const q = await prepareTransferQuote(ctx, { ...input('ed25519-hashed'), isMaxSend: true });
            expect(decodeCallRecursive(parsed, q.innerCallHex).innerCalls?.[1].methodName).toBe('transfer_all');
        }
    });
    it('quotes a transfer only through a proxy type that may send it', async () => {
        const through = async (proxyType: string, toAddress: string) => {
            state.proxyRelationships = [
                { kind: 'proxy', realAddress: real, delegateAddress: sender, proxyType, delay: 0 },
            ];
            const viaPureProxy = { pureAddress: real, proxyType };
            return prepareTransferQuote(ctx, { fromAddress: sender, toAddress, amountRao: '1000', viaPureProxy });
        };
        const refused = (proxyType: string) => `Proxy type "${proxyType}" is not allowed for this call.`;
        expect((await through('Transfer', other)).proxyType).toBe('Transfer');
        await expect(through('NonTransfer', other)).rejects.toThrow(refused('NonTransfer'));
        // Checked and paid in one batch, which this `Transfer` may not send.
        const batched = receivers.get('ed25519-hashed')!.input;
        await expect(through('Transfer', batched)).rejects.toThrow(refused('Transfer'));
        expect((await through('Any', batched)).proxyType).toBe('Any');
    });
    it('redirects fees only for an ordinary top-level proxy', async () => {
        consent = true;
        const direct = await prepareTransferQuote(ctx, { ...input('ed25519-hashed'), viaPureProxy: proxy() });
        expect(direct.feePayer).toBe(real);
        state.proxyRelationships = [];
        const delayed = await prepareTransferQuote(ctx, { ...input('ed25519-hashed'), viaPureProxy: proxy(true) });
        expect(delayed.feePayer).toBe(sender);
        state.proxyRelationships = [];
        const ms = await prepareTransferQuote(
            ctx,
            { ...input('ed25519-hashed'), viaPureProxy: proxy(false, true) },
            multi,
        );
        expect(ms.feePayer).toBe(sender);
    });
    it('fails closed on malformed fee consent evidence', async () => {
        const request = mocks.chain.request.getMockImplementation();
        mocks.chain.request.mockImplementation((method: string, args: string[]) =>
            method === 'state_getStorage' && args[0].startsWith('RealPaysFee') ? undefined : request(method, args),
        );
        await expect(prepareTransferQuote(ctx, { ...input('ed25519-hashed'), viaPureProxy: proxy() })).rejects.toThrow(
            'accounts:messageAuthority.changed',
        );
    });
    it.each(profiles)('quotes actual %s signer proof on legacy recipient transfer', async (profile) => {
        state.accounts[0].address = receivers.get(profile)!.address;
        state.accounts[0].cryptoType = profile;
        const q = await prepareTransferQuote(ctx, {
            fromAddress: state.accounts[0].address,
            toAddress: other,
            amountRao: '1000',
        });
        expect(mocks.chain.getFeeEstimate.mock.lastCall?.[0].authorizationProfile).toBe(profile);
        expect(q.fromAddress).toBe(state.accounts[0].address);
    });
    it('rejects disabled, mismatched and unfinalized receiving state', async () => {
        enabled = false;
        await expect(prepareTransferQuote(ctx, input('ed25519-hashed'))).rejects.toThrow('not enabled');
        enabled = true;
        raw.set(receivers.get('ed25519-hashed')!.address, '0x00');
        await expect(prepareTransferQuote(ctx, input('ed25519-hashed'))).rejects.toThrow('mismatch');
        mocks.chain.request.mockImplementation(async (m: string) =>
            m === 'chain_getBlockHash' ? network.genesisHash : null,
        );
        await expect(prepareTransferQuote(ctx, input('ed25519-hashed'))).rejects.toThrow('Finalized');
    });
    it('requires an explicit prerequisite for a known rotating sender without inferring a foreign real profile', async () => {
        const account = receivers.get('ed25519-hashed')!;
        state.accounts[0].address = account.address;
        state.accounts[0].cryptoType = 'ed25519-hashed';
        registered = false;
        const q = await prepareTransferQuote(ctx, {
            fromAddress: account.address,
            toAddress: other,
            amountRao: '1000',
        });
        expect(q.requiredRegistration).toBe(account.input);
    });
    it('checks fee/reserve floors and fixed amount affordability', async () => {
        registered = false;
        free = 1600n; // amount + fee + reserve leaves no ED
        await expect(prepareTransferQuote(ctx, input('ed25519-hashed'))).rejects.toThrow('insufficientBalance');
        free = 10000n;
        frozen = 9600n;
        reserved = 9000n;
        await expect(prepareTransferQuote(ctx, input('ed25519-hashed'))).rejects.toThrow('insufficientFee');
    });
    it.each(profiles)(
        'quotes MAX for %s from final fee and reserve with no duplicate registration charge',
        async (profile) => {
            const request = { ...input(profile), isMaxSend: true };
            for (const status of [false, true]) {
                registered = status;
                const q = await prepareTransferQuote(ctx, request);
                const deposit = BigInt(q.registrationDepositRao);
                const retained = deposit > 0n ? 1n : 0n;
                expect(q.estimatedAmountRao).toBe(String(free - fee - deposit - retained));
                expect(q.retainedBalanceRao).toBe(String(retained));
                expect(q.transfersNow).toBe(true);
                const decoded = decodeCallRecursive(parsed, q.innerCallHex);
                const transfer = decoded.innerCalls?.[1] ?? decoded;
                expect(transfer.methodName).toBe('transfer_all');
                expect(transfer.args.keep_alive).toBe(false);
            }
        },
    );
    it.each([
        [0n, 0n, 0, 1, 0n],
        [0n, 0n, 1, 1, 1n],
        [0n, 0n, 1, 2, 0n],
        [500n, 0n, 1, 1, 500n],
        [500n, 400n, 1, 1, 100n],
        [500n, 600n, 1, 1, 1n],
        [500n, 600n, 1, 2, 0n],
    ])('uses frozen=%s reserved=%s consumers=%s providers=%s for MAX', async (lock, reserve, refs, prov, retained) => {
        frozen = lock;
        reserved = reserve;
        consumers = refs;
        providers = prov;
        const q = await prepareTransferQuote(ctx, { ...input('ed25519-hashed'), isMaxSend: true });
        expect(q.retainedBalanceRao).toBe(String(retained));
        expect(q.estimatedAmountRao).toBe(String(free - fee - retained));
    });
    it('applies registration reserve before recomputing frozen-minus-reserved availability', async () => {
        registered = false;
        frozen = 500n;
        const q = await prepareTransferQuote(ctx, { ...input('ed25519-hashed'), isMaxSend: true });
        expect(q.retainedBalanceRao).toBe('1');
        expect(q.estimatedAmountRao).toBe(String(free - fee - 500n - 1n));
    });
    it('never subtracts a distinct delegate fee from the owner MAX estimate', async () => {
        const request = { ...input('ed25519-hashed'), viaPureProxy: proxy(), isMaxSend: true };
        expect((await prepareTransferQuote(ctx, request)).estimatedAmountRao).toBe(String(free));
        consent = true;
        expect((await prepareTransferQuote(ctx, request)).estimatedAmountRao).toBe(String(free - fee));
    });
    it('keeps future funds deferred and labels the MAX estimate as not executing now', async () => {
        const q = await prepareTransferQuote(ctx, { ...input('ed25519-hashed'), isMaxSend: true }, multi);
        expect(q.transfersNow).toBe(false);
        expect(q.estimatedAmountRao).toBe(String(free));
        expect(q.multisigDepositRao).toBe('1500');
    });
    it.each(profiles)('enforces the fixed amount Preserve boundary for %s', async (profile) => {
        free = 1100n;
        await expect(prepareTransferQuote(ctx, input(profile))).rejects.toThrow('insufficientBalance');
        free = 1101n;
        expect((await prepareTransferQuote(ctx, input(profile))).estimatedAmountRao).toBe('1000');
    });
    it('rejects insufficient prepaid fee, new reserve, and zero transferable MAX', async () => {
        const request = { ...input('ed25519-hashed'), isMaxSend: true };
        free = 100n;
        await expect(prepareTransferQuote(ctx, request)).rejects.toThrow('insufficientFee');
        registered = false;
        free = 600n;
        await expect(prepareTransferQuote(ctx, request)).rejects.toThrow('insufficientFee');
        free = 601n;
        await expect(prepareTransferQuote(ctx, request)).rejects.toThrow('insufficientBalance');
        free = 602n;
        expect((await prepareTransferQuote(ctx, request)).estimatedAmountRao).toBe('1');
    });
    it('accounts for losing a balance provider when a reserve takes free below ED', async () => {
        registered = false;
        providers = 2;
        free = 650n;
        const constant = mocks.chain.getConstant;
        mocks.chain.getConstant = (p: string, n: string) => (n === 'ExistentialDeposit' ? 100n : constant(p, n));
        await expect(prepareTransferQuote(ctx, { ...input('ed25519-hashed'), isMaxSend: true })).rejects.toThrow(
            'insufficientBalance',
        );
    });
    it.each([
        [true, 0n, 1, 10400n, 0n, true, 10000n],
        [false, 0n, 1, 9899n, 1n, true, 10000n],
        [true, 400n, 1, 10000n, 400n, true, 10000n],
        [true, 0n, 2, 10399n, 1n, true, 10000n],
        [true, 0n, 1, 1000n, 1n, false, 601n],
    ])(
        'applies only the owner multisig refund, owner=%s frozen=%s consumers=%s',
        async (sameOwner, lock, refs, expected, retained, isMaxSend, currentFree) => {
            const original = await prepareTransferQuote(ctx, { ...input('ed25519-hashed'), isMaxSend });
            const descriptor = (
                decodeCallRecursive(parsed, original.innerCallHex).innerCalls![0].args.descriptor as any
            ).value;
            const agreed = toHex(
                buildCall(parsed, 'Proxy', 'proxy', {
                    real: { Id: sender },
                    force_proxy_type: 'Any',
                    call: fromHex(original.innerCallHex),
                }),
            );
            const final = toHex(
                buildAsMultiExtrinsic(mocks.chain, 2, [sender, other], sender, fromHex(agreed), {
                    timepoint: { height: 10, index: 2 },
                    maxWeight: { refTime: 1n, proofSize: 1n },
                }),
            );
            free = currentFree;
            reserved = 500n;
            frozen = lock;
            consumers = refs;
            const ordinary = mocks.chain.getStorage.getMockImplementation()!;
            mocks.chain.getStorage.mockImplementation((p: string, n: string, ...args: any[]) => {
                if (p === 'HashedAccounts') return { descriptor };
                if (n === 'Multisigs')
                    return { when: { height: 10, index: 2 }, depositor: sameOwner ? sender : other, deposit: 500n };
                return ordinary(p, n, ...args);
            });
            const quote = await prepareRecoveredTransferQuote(ctx, sender, multi, agreed, final);
            expect(quote?.estimatedAmountRao).toBe(String(expected));
            expect(quote?.retainedBalanceRao).toBe(String(retained));
            expect(quote?.callDataHex).toBe(final);
            // A later unreserve cannot pay the fee withdrawn before as_multi dispatches.
            free = 100n;
            await expect(prepareRecoveredTransferQuote(ctx, sender, multi, agreed, final)).rejects.toThrow(
                'insufficientFee',
            );
        },
    );
    it('does not credit a delegate announcement refund to the real MAX owner', async () => {
        const original = await prepareTransferQuote(ctx, { ...input('ed25519-hashed'), isMaxSend: true });
        const descriptor = (decodeCallRecursive(parsed, original.innerCallHex).innerCalls![0].args.descriptor as any)
            .value;
        const final = toHex(
            buildCall(parsed, 'Proxy', 'proxy_announced', {
                delegate: { Id: sender },
                real: { Id: real },
                force_proxy_type: 'Any',
                call: fromHex(original.innerCallHex),
            }),
        );
        const ordinary = mocks.chain.getStorage.getMockImplementation()!;
        mocks.chain.getStorage.mockImplementation((p: string, n: string, ...args: any[]) => {
            if (p === 'HashedAccounts') return { descriptor };
            if (n === 'Announcements') return [[{ real, call_hash: original.innerCallHash, height: 10 }], 1000n];
            return ordinary(p, n, ...args);
        });
        expect(
            (await prepareRecoveredTransferQuote(ctx, sender, real, original.innerCallHex, final))?.estimatedAmountRao,
        ).toBe(String(free));
        free = 100n;
        await expect(prepareRecoveredTransferQuote(ctx, sender, real, original.innerCallHex, final)).rejects.toThrow(
            'insufficientFee',
        );
    });
    it.each([...profiles.filter((profile) => CRYPTO_PROFILES[profile].mode === 'fixed'), 'legacy' as const])(
        'recovers plain %s MAX and fixed transfers without inventing a registration guard',
        async (profile) => {
            for (const isMaxSend of [false, true]) {
                const toAddress = profile === 'legacy' ? other : receivers.get(profile)!.address;
                const inner = toHex(
                    buildCall(
                        parsed,
                        'Balances',
                        isMaxSend ? 'transfer_all' : 'transfer_keep_alive',
                        isMaxSend
                            ? { dest: { Id: toAddress }, keep_alive: false }
                            : { dest: { Id: toAddress }, value: 1000n },
                    ),
                );
                const final = toHex(
                    buildAsMultiExtrinsic(mocks.chain, 2, [sender, other], sender, fromHex(inner), {
                        timepoint: { height: 10, index: 2 },
                        maxWeight: { refTime: 1n, proofSize: 1n },
                    }),
                );
                let ownerFree = 10000n;
                const ordinary = mocks.chain.getStorage.getMockImplementation()!;
                mocks.chain.getStorage.mockImplementation((p: string, n: string, args: any[], hash: string) => {
                    if (n === 'Multisigs') return { when: { height: 10, index: 2 }, depositor: other, deposit: 500n };
                    if (n === 'Account' && args[0] === multi)
                        return { data: { free: ownerFree, reserved: 200n, frozen: 500n }, providers: 1, consumers: 1 };
                    return ordinary(p, n, args, hash);
                });
                const quote = await prepareRecoveredTransferQuote(ctx, sender, multi, inner, final);
                expect(quote).toMatchObject({
                    recipientStatus: 'not_required',
                    registrationDepositRao: '0',
                    innerCallHex: inner,
                    callDataHex: final,
                    estimatedAmountRao: isMaxSend ? '9700' : '1000',
                    retainedBalanceRao: '300',
                });
                expect(decodeCallRecursive(parsed, quote!.innerCallHex).palletName).toBe('Balances');
                if (isMaxSend) {
                    ownerFree++;
                    expect(() => assertTransferQuote({ ...quote!, estimatedAmountRao: '9701' }, quote)).toThrow(
                        'changed',
                    );
                } else {
                    ownerFree = 1299n;
                    await expect(prepareRecoveredTransferQuote(ctx, sender, multi, inner, final)).rejects.toThrow(
                        'insufficientBalance',
                    );
                    ownerFree = 1300n;
                    await expect(
                        prepareRecoveredTransferQuote(ctx, sender, multi, inner, final),
                    ).resolves.toBeDefined();
                }
                mocks.chain.getStorage.mockImplementation(ordinary);
            }
        },
    );
    it('preserves a recovered transfer_all keep_alive true and its retained ED', async () => {
        const inner = toHex(buildCall(parsed, 'Balances', 'transfer_all', { dest: { Id: other }, keep_alive: true }));
        const final = toHex(
            buildCall(parsed, 'Proxy', 'proxy_announced', {
                delegate: { Id: sender },
                real: { Id: real },
                force_proxy_type: 'Any',
                call: fromHex(inner),
            }),
        );
        const quote = await prepareRecoveredTransferQuote(ctx, sender, real, inner, final);
        expect(quote?.estimatedAmountRao).toBe(String(free - 1n));
        expect(quote?.innerCallHex).toBe(inner);
    });
    it('requires renewed confirmation when MAX balance or retained constraints change', async () => {
        const request = { ...input('ed25519-hashed'), isMaxSend: true };
        const reviewed = await prepareTransferQuote(ctx, request);
        free += 1n;
        expect(() => assertTransferQuote({ ...reviewed, estimatedAmountRao: String(free - fee) }, reviewed)).toThrow(
            'changed',
        );
        await expect(startSendTao(ctx, { ...request, transferQuote: reviewed, password: 'x' })).rejects.toThrow(
            'changed',
        );
        expect(mocks.submit).not.toHaveBeenCalled();
    });
    it('reads recipient, fee consent and balances at one finalized block even when head advances', async () => {
        const request = mocks.chain.request.getMockImplementation()!;
        let headReads = 0;
        mocks.chain.request.mockImplementation(async (method: string, args: any[]) =>
            method === 'chain_getFinalizedHead' ? `finalized-${++headReads}` : request(method, args),
        );
        await prepareTransferQuote(ctx, { ...input('ed25519-hashed'), viaPureProxy: proxy(), isMaxSend: true });
        expect(headReads).toBe(1);
        for (const call of mocks.chain.getStorage.mock.calls) expect(call[3]).toBe('finalized-1');
        for (const [method, args] of mocks.chain.request.mock.calls)
            if (method === 'state_getStorage') expect(args[1]).toBe('finalized-1');
    });
    it('accepts finalized head advancement but rejects any changed reviewed term', async () => {
        const q = await prepareTransferQuote(ctx, input('ed25519-hashed'));
        expect(() => assertTransferQuote({ ...q }, q)).not.toThrow();
        for (const [field, value] of Object.entries({
            recipient: other,
            innerCallHex: '0x00',
            innerCallHash: '0x00',
            feeRao: '111',
            registrationDepositRao: '1',
            nonce: '5',
            proxyType: 'NonTransfer',
            quoteSession: 'restart',
            rpcEndpoint: 'ws://other',
            authority: '3',
        }))
            expect(() => assertTransferQuote({ ...q, [field]: value }, q)).toThrow('changed');
    });
    it.each([
        ['a fixed amount', false, false, 0n],
        ['all that is held, less the fee of now', true, false, 1n],
        ['all that another account holds, whose delegate pays', true, true, 0n],
    ] as const)('sends %s at a fee up to a tenth over the one reviewed', async (_, isMaxSend, isDelegated, share) => {
        const request = {
            ...input('ed25519-hashed'),
            isMaxSend,
            viaPureProxy: isDelegated ? proxy() : undefined,
        };
        const reviewed = await prepareTransferQuote(ctx, request);
        const send = () => startSendTao(ctx, { ...request, transferQuote: reviewed, password: 'x' });
        expect([reviewed.feeRao, reviewed.isMaxSend]).toEqual(['100', isMaxSend]);
        for (const feeNow of [110n, 100n, 1n]) {
            fee = feeNow;
            const now = await prepareTransferQuote(ctx, request);
            const rise = (feeNow - 100n) * share;
            expect(BigInt(now.estimatedAmountRao!)).toBe(BigInt(reviewed.estimatedAmountRao!) - rise);
            await expect(send()).resolves.toBeDefined();
            const other = { ...now, estimatedAmountRao: String(BigInt(now.estimatedAmountRao!) - 1n) };
            expect(() => assertTransferQuote(other, reviewed)).toThrow('changed');
        }
        await vi.waitFor(() => expect(mocks.submit).toHaveBeenCalledTimes(3));
        fee = 111n;
        await expect(send()).rejects.toThrow('changed');
    });
    it('signs the exact backend quote and rejects a registration race before signing/submission', async () => {
        const request = input('ed25519-hashed');
        const quote = (await estimateFee(ctx, request)).transferQuote!;
        await startSendTao(ctx, { ...request, transferQuote: quote, password: 'x' });
        await vi.waitFor(() =>
            expect(ctx.updateTxOperation).toHaveBeenCalledWith('transfer', expect.objectContaining({ phase: 'done' })),
        );
        expect(toHex(mocks.submit.mock.calls[0][2])).toBe(quote.callDataHex);
        vi.clearAllMocks();
        registered = false;
        const unregistered = await prepareTransferQuote(ctx, request);
        registered = true;
        await expect(startSendTao(ctx, { ...request, transferQuote: unregistered, password: 'x' })).rejects.toThrow(
            'changed',
        );
        expect(mocks.submit).not.toHaveBeenCalled();
    });
    const OPERATION = 'Multisig operation · Transfer';
    const ofMultisig = () => ({
        multisigAddress: multi,
        signatoryAddress: sender,
        operationType: 'transfer',
        params: { toAddress: receivers.get('ed25519-hashed')!.input, amountRao: '1000' },
    });
    it.each([
        ['an account', () => [input('ed25519-hashed'), estimateFee, startSendTao] as const, 'Send'],
        [
            'all that an account holds',
            () => [{ ...input('ed25519-hashed'), isMaxSend: true }, estimateFee, startSendTao] as const,
            'Send · ≈',
        ],
        [
            'an account that a proxy with a delay acts for',
            () => [{ ...input('ed25519-hashed'), viaPureProxy: proxy(true) }, estimateFee, startSendTao] as const,
            'Announcement · Send',
        ],
        ['a multisig', () => [ofMultisig(), estimateMultisigFee, startMultisigOperation] as const, OPERATION],
        [
            'an account that a multisig acts for with a delay',
            () => {
                const viaPureProxy = proxy(true, true).pureAddress;
                return [{ ...ofMultisig(), viaPureProxy }, estimateMultisigFee, startMultisigOperation] as const;
            },
            `Announcement · ${OPERATION}`,
        ],
    ])('awaits the transfer of %s no longer than another order', async (_, order, action) => {
        const [request, estimate, start] = order() as [object, typeof estimateFee, typeof startSendTao];
        const { transferQuote } = await estimate(ctx, request as never);
        const press = () => start(ctx, { ...request, transferQuote, password: 'x' } as never);
        const recipient = receivers.get('ed25519-hashed')!.input;
        const amount = inTao(transferQuote!.estimatedAmountRao!);
        const named = `${action}${action.endsWith('≈') ? ' ' : ' · '}${amount} · ${recipient}`;
        await expectOwnClock(ctx, mocks.submit, press, named);
    });
    it('rechecks asynchronous signing and does not report success if terms change', async () => {
        const request = input('ed25519-hashed'),
            quote = await prepareTransferQuote(ctx, request);
        mocks.submit.mockImplementation(async (_rpc, _from, bytes, _adapter, _network, progress, options) => {
            await options.preSignCheck({ payload: (await mocks.chain.getSignerPayload(bytes, sender)).payload });
            fee *= 2n;
            await progress({ phase: 'submitting' });
            return { txHash: 'bad' };
        });
        await startSendTao(ctx, { ...request, transferQuote: quote, password: 'x' });
        await vi.waitFor(() =>
            expect(ctx.updateTxOperation).toHaveBeenCalledWith('transfer', expect.objectContaining({ phase: 'error' })),
        );
        expect(ctx.updateTxOperation).not.toHaveBeenCalledWith('transfer', expect.objectContaining({ phase: 'done' }));
    });
    it('ends as announced when the wallet locks before its block, with its announcement kept', async () => {
        const request = { ...input('ed25519-hashed'), viaPureProxy: proxy(true) };
        const transferQuote = await prepareTransferQuote(ctx, request);
        const inBlock = mocks.submit.getMockImplementation()!;
        mocks.submit.mockImplementationOnce(async (...order) => {
            const result = await inBlock(...order);
            const requireUnlockedState = () => {
                throw new Error(WALLET_LOCKED_ERROR);
            };
            Object.assign(ctx.vault, { unlockedState: null, requireUnlockedState });
            return result;
        });
        const keeps = (ctx.enqueueDeferredAnnouncement = vi.fn());
        await startSendTao(ctx, { ...request, transferQuote, password: 'x' });
        const end = { phase: 'done', message: TRANSFER_ANNOUNCED_MESSAGE };
        await vi.waitFor(() =>
            expect(ctx.updateTxOperation).toHaveBeenLastCalledWith('transfer', expect.objectContaining(end)),
        );
        const meta = { callHash: transferQuote.innerCallHash, realAddress: real, delegateAddress: sender, delay: 5 };
        expect(keeps).toHaveBeenCalledExactlyOnceWith({
            rpcEndpoint: network.rpcEndpoint,
            meta: expect.objectContaining(meta),
        });
    });
    it('routes separate multisig fee and initiation through the same guarded quote', async () => {
        const request = {
            multisigAddress: multi,
            signatoryAddress: sender,
            operationType: 'transfer' as const,
            params: { toAddress: receivers.get('ed25519-hashed')!.input, amountRao: '1000' },
        };
        const quote = (await estimateMultisigFee(ctx, request)).transferQuote!;
        expect(decodeCallRecursive(parsed, quote.callDataHex).palletName).toBe('Multisig');
        await expect(
            startMultisigOperation(ctx, { ...request, transferQuote: { ...quote, innerCallHex: '0x00' } }),
        ).rejects.toThrow('changed');
        expect(mocks.submit).not.toHaveBeenCalled();
    });
    it.each([
        ['add_proxy_type', 0, { depositRao: '1000' }],
        ['add_proxy_type', 1, { depositRao: '500' }],
        ['revoke_proxy_type', 2, { depositRefundRao: '500' }],
        ['revoke_proxy_type', 1, { depositRefundRao: '1000' }],
    ] as const)(
        'counts the base with the first proxy of a multisig alone: %s beside %s',
        async (operationType, held, expected) => {
            const ordinary = mocks.chain.getStorage.getMockImplementation();
            const entry = { delegate: other, proxy_type: { type: 'Staking' }, delay: 0 };
            mocks.chain.getStorage.mockImplementation(async (p: string, n: string, ...args: any[]) =>
                n === 'Proxies' ? [Array(held).fill(entry), 0n] : ordinary(p, n, ...args),
            );
            const definition = { delegate: other, proxyType: 'Staking', delay: 0 };
            const estimate = await estimateMultisigFee(ctx, {
                multisigAddress: multi,
                signatoryAddress: sender,
                operationType,
                params: { delegateAddress: other, proxyType: 'Staking', delay: 0, definitions: [definition] },
            });
            expect(estimate).toMatchObject(expected);
        },
    );
    it.each([
        [0, undefined],
        [5, '1000'],
    ])('tells the announcement deposit of a controller that waits %s blocks', async (delay, deposit) => {
        state.proxyRelationships.push({
            kind: 'pure_proxy',
            realAddress: real,
            delegateAddress: sender,
            proxyType: 'Any',
            delay,
        });
        const change = { realAddress: real, delegateAddress: sender, proxyType: 'Staking', spawner: sender };
        const definitions = [{ delegate: other, proxyType: 'Staking', delay: 0 }];
        for (const kind of ['add-pure-type', 'revoke-pure-types', 'kill-pure'] as const) {
            const estimate = await estimateProxyFee(ctx as never, { ...change, kind, definitions });
            expect(estimate.announcementDepositRao).toBe(deposit);
        }
    });
    it('acts through a type that may send the very call a recipient asks for', async () => {
        proxy(true, true);
        state.proxyRelationships.push({
            kind: 'proxy',
            realAddress: real,
            delegateAddress: multi,
            proxyType: 'Transfer',
            delay: 0,
        });
        const wrapped = async (toAddress: string) => {
            const { transferQuote } = await estimateMultisigFee(ctx, {
                multisigAddress: multi,
                signatoryAddress: sender,
                operationType: 'transfer',
                params: { toAddress, amountRao: '1000' },
                viaPureProxy: real,
            });
            return decodeCallRecursive(parsed, transferQuote!.wrappedCallHex).methodName;
        };
        expect(await wrapped(other)).toBe('proxy');
        // Checked and paid in one batch, which only the delayed `Any` may send.
        const batched = receivers.get('ed25519-hashed')!.input;
        expect(await wrapped(batched)).toBe('announce');

        const [delayed] = state.proxyRelationships;
        const nonTransfer = { ...delayed, proxyType: 'NonTransfer', delay: 0 };
        state.proxyRelationships = [nonTransfer, delayed];
        expect(await wrapped(batched)).toBe('announce');
        state.proxyRelationships = [nonTransfer];
        await expect(wrapped(batched)).rejects.toThrow('Proxy type "NonTransfer" is not allowed for this call.');
    });
    it.each(profiles.filter((p) => CRYPTO_PROFILES[p].mode === 'rotating'))(
        'recovers exact %s guarded bytes with finalized descriptor equality after generation advances',
        async (profile) => {
            const original = await prepareTransferQuote(ctx, input(profile));
            const descriptor = decodeCallRecursive(parsed, original.innerCallHex).innerCalls![0].args.descriptor as {
                type: string;
                value: any;
            };
            const ordinary = mocks.chain.getStorage.getMockImplementation();
            let stored: any = { descriptor: descriptor.value, generation: 999n, commitment: '0x' + 'ee'.repeat(32) };
            mocks.chain.getStorage.mockImplementation(async (p: string, n: string, ...args: any[]) =>
                p === 'HashedAccounts' ? stored : ordinary(p, n, ...args),
            );
            const final = toHex(
                buildCall(parsed, 'Proxy', 'proxy_announced', {
                    delegate: { Id: sender },
                    real: { Id: real },
                    force_proxy_type: 'Any',
                    call: fromHex(original.innerCallHex),
                }),
            );
            const quote = await prepareRecoveredTransferQuote(ctx, sender, real, original.innerCallHex, final);
            expect(quote?.innerCallHex).toBe(original.innerCallHex);
            expect(quote?.callDataHex).toBe(final);
            expect(quote?.feePayer).toBe(sender);
            stored.generation = 1000n;
            assertTransferQuote(
                (await prepareRecoveredTransferQuote(ctx, sender, real, original.innerCallHex, final))!,
                quote,
            );
            stored = {
                descriptor: {
                    ...descriptor.value,
                    initial_commitment: '0x' + '00'.repeat(profile.includes('hashed') ? 32 : 64),
                },
            };
            await expect(
                prepareRecoveredTransferQuote(ctx, sender, real, original.innerCallHex, final),
            ).rejects.toThrow('mismatch');
            stored = undefined;
            await expect(
                prepareRecoveredTransferQuote(ctx, sender, real, original.innerCallHex, final),
            ).rejects.toThrow('registration is required');
        },
    );
    it('recovers final multisig announcement after restart and enforces current reserve, recipient and quote', async () => {
        let multiFree = 0n;
        const ordinary = mocks.chain.getStorage.getMockImplementation();
        let descriptor: any;
        mocks.chain.getStorage.mockImplementation((p: string, n: string, args: string[]) => {
            if (n === 'Account' && [multi, real].includes(args[0]))
                return { data: { free: args[0] === multi ? multiFree : 0n, reserved: 0n, frozen: 0n }, providers: 1 };
            if (n === 'Multisigs') return { when: { height: 10, index: 2 } };
            if (p === 'HashedAccounts') return descriptor ? { descriptor, generation: 9n } : undefined;
            return ordinary(p, n, args);
        });
        const initial = await prepareTransferQuote(
            ctx,
            { ...input('ed25519-hashed'), viaPureProxy: proxy(true, true) },
            multi,
        );
        descriptor = (decodeCallRecursive(parsed, initial.innerCallHex).innerCalls![0].args.descriptor as any).value;
        expect(initial.announcementDepositRao).toBe('1000');
        // Existing persistence keeps both the agreed announce and its hash-bound preimage across restart.
        state.multisigCallDataCache = JSON.parse(
            JSON.stringify({
                [`${multi}:${initial.innerCallHash}`]: initial.innerCallHex,
                [`${multi}:${toHex(blake2b(fromHex(initial.wrappedCallHex), { dkLen: 32 }))}`]: initial.wrappedCallHex,
            }),
        );
        const request = {
            multisigAddress: multi,
            signatoryAddress: sender,
            kind: 'execute' as const,
            callHash: toHex(blake2b(fromHex(initial.wrappedCallHex), { dkLen: 32 })),
            innerCallHex: initial.wrappedCallHex,
            timepoint: { height: 10, index: 2 },
        };
        await expect(estimateMultisigActionFee(ctx, request)).rejects.toThrow('insufficientFee');
        multiFree = 1001n;
        const estimated = await estimateMultisigActionFee(ctx, request);
        const quote = estimated.transferQuote!;
        expect(quote.innerCallHex).toBe(initial.innerCallHex);
        expect(quote.wrappedCallHex).toBe(initial.wrappedCallHex);
        expect(quote.fundsOwner).toBe(real);
        expect(quote.multisigAddress).toBe(multi);
        expect(quote.announcementDepositRao).toBe('1000');
        expect(quote.multisigDepositRao).toBe('0');
        expect(decodeCallRecursive(parsed, quote.callDataHex).innerCalls![0].methodName).toBe('announce');
        const approval = { ...request, isFinalApproval: true, transferQuote: quote, password: 'x' };
        fee *= 2n;
        await expect(approveMultisigOperation(ctx, approval)).rejects.toThrow('changed');
        expect(mocks.submit).not.toHaveBeenCalled();
        fee /= 2n;
        delete state.multisigCallDataCache[`${multi}:${initial.innerCallHash}`];
        await expect(approveMultisigOperation(ctx, approval)).rejects.toThrow('changed');
        state.multisigCallDataCache[`${multi}:${initial.innerCallHash}`] = initial.wrappedCallHex;
        await expect(estimateMultisigActionFee(ctx, request)).rejects.toThrow('hash');
        state.multisigCallDataCache[`${multi}:${initial.innerCallHash}`] = initial.innerCallHex;
        state.announcementCallDataCache[initial.innerCallHash] = '';
        await expect(estimateMultisigActionFee(ctx, request)).rejects.toThrow('hash');
        delete state.announcementCallDataCache[initial.innerCallHash];
        descriptor = undefined;
        await expect(approveMultisigOperation(ctx, approval)).rejects.toThrow('registration is required');
        descriptor = (decodeCallRecursive(parsed, initial.innerCallHex).innerCalls![0].args.descriptor as any).value;
        const vault = { updatedAt: '', settings: { network }, networkData: {} };
        const announced: PendingAnnouncement[] = [];
        vi.mocked(ctx.vault.patchAndPersistVault).mockImplementation(async (patch) => {
            const { patched, result } = await patch(vault as never);
            announced.push(...(patched.networkData?.[network.genesisHash]?.pendingAnnouncements ?? []));
            return result;
        });
        for (const proxyType of ['Transfer', 'NonTransfer'])
            state.proxyRelationships.unshift({ ...state.proxyRelationships[0], proxyType, delay: 0 });
        initChainUtilsFromMetadata({
            getPalletIndex: (name: string) => parsed.unified.pallets.find((pallet) => pallet.name === name)!.index,
        } as never);
        mocks.chain.getFeeEstimate.mockImplementationOnce(async () => {
            ctx.vault.unlockSession = { ...ctx.vault.unlockSession! };
            return fee;
        });
        await approveMultisigOperation(ctx, approval);
        await vi.waitFor(() => expect(mocks.submit).toHaveBeenCalled());
        expect(toHex(mocks.submit.mock.lastCall![2])).toBe(quote.callDataHex);
        await vi.waitFor(() => expect(announced).toHaveLength(1));
        // The batch a rotating recipient takes runs through `Any` alone, whatever was granted beside it.
        expect(announced[0]).toMatchObject({ callHash: initial.innerCallHash, proxyType: 'Any', delay: 5 });
        await vi.waitFor(() =>
            expect(ctx.updateTxOperation).toHaveBeenCalledWith('transfer', expect.objectContaining({ phase: 'done' })),
        );
    });
    it('keeps a legacy announcement without preimage unclassified while enforcing its known current reserve', async () => {
        let multiFree = 0n;
        const ordinary = mocks.chain.getStorage.getMockImplementation();
        mocks.chain.getStorage.mockImplementation((p: string, n: string, args: string[]) => {
            if (n === 'Multisigs') return { when: { height: 10, index: 2 } };
            if (n === 'Account' && args[0] === multi)
                return { data: { free: multiFree, reserved: 0n, frozen: 0n }, providers: 1 };
            return ordinary(p, n, args);
        });
        const agreed = toHex(buildCall(parsed, 'Proxy', 'announce', [real, `0x${'ab'.repeat(32)}`]));
        const request = {
            multisigAddress: multi,
            signatoryAddress: sender,
            kind: 'execute' as const,
            callHash: toHex(blake2b(fromHex(agreed), { dkLen: 32 })),
            innerCallHex: agreed,
            timepoint: { height: 10, index: 2 },
        };
        await expect(estimateMultisigActionFee(ctx, request)).rejects.toThrow('insufficientFee');
        await expect(approveMultisigOperation(ctx, { ...request, isFinalApproval: true })).rejects.toThrow(
            'insufficientFee',
        );
        multiFree = 1001n;
        const result = await estimateMultisigActionFee(ctx, request);
        expect(result.transferQuote).toBeUndefined();
        expect(result.estimatedFeeRao).toBe('100');
        vi.mocked(ctx.vault.patchAndPersistVault).mockResolvedValue(undefined);
        await approveMultisigOperation(ctx, { ...request, isFinalApproval: true });
        await vi.waitFor(() =>
            expect(ctx.updateTxOperation).toHaveBeenCalledWith('transfer', expect.objectContaining({ phase: 'done' })),
        );
        expect(decodeCallRecursive(parsed, toHex(mocks.submit.mock.lastCall![2])).innerCalls![0].methodName).toBe(
            'announce',
        );
    });
    it.each(['multisig', 'announcement'] as const)(
        'displays the single prepared fee for recovered %s execution',
        async (route) => {
            const original = await prepareTransferQuote(ctx, input('ed25519-hashed'));
            const descriptor = (
                decodeCallRecursive(parsed, original.innerCallHex).innerCalls![0].args.descriptor as any
            ).value;
            const ordinary = mocks.chain.getStorage.getMockImplementation();
            mocks.chain.getStorage.mockImplementation((p: string, n: string, args: string[]) => {
                if (p === 'HashedAccounts') return { descriptor, generation: 9n };
                if (n === 'Multisigs') return { when: { height: 10, index: 2 } };
                if (n === 'Announcements') return [[{ real, call_hash: original.innerCallHash, height: 10 }], 0n];
                return ordinary(p, n, args);
            });
            state.pendingAnnouncements = [
                {
                    id: 'ann',
                    realAddress: real,
                    delegateAddress: sender,
                    callDataHex: original.innerCallHex,
                    callHash: original.innerCallHash,
                    ...decodeAnnouncementDescription(mocks.chain, original.innerCallHex),
                    proxyType: 'Any',
                },
            ];
            mocks.chain.getFeeEstimate.mockReset().mockResolvedValueOnce(100n).mockResolvedValueOnce(200n);
            const estimate = () =>
                route === 'multisig'
                    ? estimateMultisigActionFee(ctx, {
                          multisigAddress: multi,
                          signatoryAddress: sender,
                          kind: 'execute',
                          innerCallHex: original.innerCallHex,
                          callHash: original.innerCallHash,
                          timepoint: { height: 10, index: 2 },
                      })
                    : estimateExecuteAnnouncementFee(ctx, {
                          accountAddress: real,
                          announcementId: 'ann',
                          executorAddress: sender,
                          kind: 'execute',
                      });
            const first = await estimate();
            expect(first.estimatedFeeRao).toBe('100');
            expect(first.estimatedFeeRao).toBe(first.transferQuote!.feeRao);
            expect(mocks.chain.getFeeEstimate).toHaveBeenCalledTimes(1);
            const second = await estimate();
            expect(second.estimatedFeeRao).toBe('200');
            expect(second.estimatedFeeRao).toBe(second.transferQuote!.feeRao);
            expect(() => assertTransferQuote(second.transferQuote!, first.transferQuote)).toThrow('changed');
        },
    );
    it.each([
        ['signs', 110n, 'done'],
        ['does not sign', 111n, 'error'],
    ])(
        '%s an announced transfer once its fee is %s for 100 reviewed, whatever it was at the press',
        async (_, at, phase) => {
            const { innerCallHex, innerCallHash } = await prepareTransferQuote(ctx, input('ed25519-hashed'));
            const { value: descriptor } = decodeCallRecursive(parsed, innerCallHex).innerCalls![0].args
                .descriptor as any;
            const ordinary = mocks.chain.getStorage.getMockImplementation();
            mocks.chain.getStorage.mockImplementation((p: string, n: string, args: string[]) => {
                if (p === 'HashedAccounts') return { descriptor, generation: 9n };
                if (n === 'Announcements') return [[{ real, call_hash: innerCallHash, height: 10 }], 0n];
                return ordinary(p, n, args);
            });
            state.pendingAnnouncements = [
                {
                    id: 'ann',
                    realAddress: real,
                    delegateAddress: sender,
                    callDataHex: innerCallHex,
                    callHash: innerCallHash,
                    ...decodeAnnouncementDescription(mocks.chain, innerCallHex),
                    proxyType: 'Any',
                },
            ];
            const request = { accountAddress: sender, announcementId: 'ann', executorAddress: sender };
            mocks.chain.getFeeEstimate.mockReset().mockResolvedValue(100n);
            const { transferQuote } = await estimateExecuteAnnouncementFee(ctx, { ...request, kind: 'execute' });
            mocks.chain.getFeeEstimate.mockResolvedValue(108n);
            const send = vi.fn();
            mocks.submit.mockImplementation(async (_rpc, _from, _bytes, _adapter, _network, progress) => {
                mocks.chain.getFeeEstimate.mockResolvedValue(at);
                await progress({ phase: 'submitting' });
                send();
                return { txHash: 'sent', events: [] };
            });
            await executeAnnouncement(ctx, { ...request, transferQuote, password: 'x' });
            await vi.waitFor(() =>
                expect(ctx.updateTxOperation).toHaveBeenLastCalledWith('transfer', expect.objectContaining({ phase })),
            );
            expect(send).toHaveBeenCalledTimes(phase === 'done' ? 1 : 0);
        },
    );
    it.each(profiles)('checks multisig preview limits against the full %s authorization', async (profile) => {
        const signer = receivers.get(profile)!;
        state.accounts[0] = { ...state.accounts[0], address: signer.address, cryptoType: profile };
        state.accounts[1].signer.signatories = [signer.address, other];
        const inner = toHex(buildCall(parsed, 'Balances', 'transfer_keep_alive', [other, 1000n]));
        const ordinary = mocks.chain.getStorage.getMockImplementation();
        mocks.chain.getStorage.mockImplementation((p: string, n: string, args: string[]) =>
            n === 'Multisigs' ? { when: { height: 10, index: 2 } } : ordinary(p, n, args),
        );
        const request = {
            multisigAddress: multi,
            signatoryAddress: signer.address,
            kind: 'execute' as const,
            innerCallHex: inner,
            callHash: toHex(blake2b(fromHex(inner), { dkLen: 32 })),
            timepoint: { height: 10, index: 2 },
        };
        const result = await estimateMultisigActionFee(ctx, request);
        const query = mocks.chain.request.mock.calls.find(
            ([method, args]: [string, string[]]) =>
                method === 'state_call' && args[0] === 'TransactionPaymentApi_query_info',
        );
        const encoded = fromHex(query[1][1]);
        // query_info takes the full extrinsic followed by its u32 byte length.
        const extrinsic = encoded.subarray(0, -4);
        expect(new DataView(encoded.buffer, encoded.byteOffset + encoded.length - 4, 4).getUint32(0, true)).toBe(
            extrinsic.length,
        );
        const decoded = getExtrinsicDecoder(fromHex(metadataHex))(extrinsic);
        expect(await decodeExtrinsicSigner(decoded)).toMatchObject({ address: signer.address, profile });
        expect(result.transferQuote).toBeDefined();
        expect(mocks.chain.assembleSignedExtrinsic).not.toHaveBeenCalled();
        expect(mocks.submit).not.toHaveBeenCalled();

        const constant = mocks.chain.getConstant;
        mocks.chain.getConstant = (p: string, n: string) =>
            n === 'BlockLength' ? { normal: extrinsic.length - 1 } : constant(p, n);
        await expect(estimateMultisigActionFee(ctx, request)).rejects.toThrow('tx:weight.exceedsLimit');
        expect(mocks.submit).not.toHaveBeenCalled();
    });
    it('rejects removed guards and tampered cache bytes against the agreed hash after restart', async () => {
        const q = await prepareTransferQuote(ctx, input('ed25519-hashed'));
        const rawTransfer = toHex(
            buildCall(parsed, 'Balances', 'transfer_keep_alive', [receivers.get('ed25519-hashed')!.address, 1000n]),
        );
        expect(() => assertCallDataMatchesHash(rawTransfer, q.innerCallHash)).toThrow('hash');
        state.multisigCallDataCache = { [`${multi}:${q.innerCallHash}`]: q.innerCallHex };
        expect(getCachedCallData(ctx, multi, q.innerCallHash)).toBe(q.innerCallHex);
        state.multisigCallDataCache[`${multi}:${q.innerCallHash}`] = rawTransfer;
        expect(getCachedCallData(ctx, multi, q.innerCallHash)).toBeNull();
    });
    it('requires finalized chain announcement membership and exact multisig timepoint', async () => {
        const q = await prepareTransferQuote(ctx, input('ed25519-hashed'));
        const ann = {
            callHash: q.innerCallHash,
            callDataHex: q.innerCallHex,
            ...decodeAnnouncementDescription(mocks.chain, q.innerCallHex),
            realAddress: real,
            delegateAddress: sender,
        } as PendingAnnouncement;
        let announcementPresent = true;
        let boundary = 10;
        mocks.chain.getStorage.mockImplementation(async (p: string, n: string) => {
            if (p === 'Proxy' && n === 'AnnouncementValidFrom') return boundary;
            if (p === 'Proxy' && n === 'Announcements')
                return [announcementPresent ? [{ real, call_hash: q.innerCallHash, height: 10 }] : [], 0n];
            if (p === 'Multisig' && n === 'Multisigs') return { when: { height: 10, index: 2 } };
            throw new Error(`Unexpected storage read: ${p}.${n}`);
        });
        await expect(assertAnnouncedCallReady(mocks.chain, ann, network)).resolves.toBeUndefined();
        expect(mocks.chain.getMetadataAtBlock).toHaveBeenCalledWith('finalized');
        expect(mocks.chain.getStorage).toHaveBeenCalledWith('Proxy', 'AnnouncementValidFrom', [], 'finalized');
        boundary = 11;
        await expect(assertAnnouncedCallReady(mocks.chain, ann, network)).rejects.toThrow(
            'common:announcement.invalidated',
        );
        boundary = 10;
        announcementPresent = false;
        await expect(assertAnnouncedCallReady(mocks.chain, ann, network)).rejects.toThrow('finalized');
        await expect(
            assertMultisigCallReady(mocks.chain, network, multi, q.innerCallHex, q.innerCallHash, {
                height: 10,
                index: 2,
            }),
        ).resolves.toMatchObject({ when: { height: 10, index: 2 } });
        await expect(
            assertMultisigCallReady(mocks.chain, network, multi, q.innerCallHex, q.innerCallHash, {
                height: 10,
                index: 3,
            }),
        ).rejects.toThrow('finalized');
    });
    it('preserves deferred owner funding at first approval but enforces it at threshold one and execution', async () => {
        free = 2000n; // enough fee + first approval deposit, insufficient transfer
        const request = { ...input('ed25519-hashed'), amountRao: '10000' };
        await expect(prepareTransferQuote(ctx, request, multi)).resolves.toMatchObject({ multisigDepositRao: '1500' });
        state.accounts[1].signer.threshold = 1;
        await expect(prepareTransferQuote(ctx, request, multi)).rejects.toThrow('insufficientBalance');
        state.proxyRelationships = [];
        await expect(prepareTransferQuote(ctx, { ...request, viaPureProxy: proxy(true) })).resolves.toMatchObject({
            announcementDepositRao: '1000',
        });
        free = 50n;
        await expect(prepareTransferQuote(ctx, request, multi)).rejects.toThrow('insufficientFee');
    });
    it('rejects a changed session, runtime, route or cost without signing', async () => {
        const request = input('ed25519-hashed'),
            quote = await prepareTransferQuote(ctx, request);
        ctx.vault.signingSessionRevision++;
        await expect(startSendTao(ctx, { ...request, transferQuote: quote, password: 'x' })).rejects.toThrow('changed');
        expect(mocks.submit).not.toHaveBeenCalled();
    });
    it('lets an unlock and a background write go on while preparing a transfer', async () => {
        mocks.chain.getFeeEstimate.mockImplementationOnce(async () => {
            ctx.vault.encryptedVault = { ...ctx.vault.encryptedVault! };
            ctx.vault.unlockSession = { ...ctx.vault.unlockSession! };
            ctx.vault.unlockedState = { ...state, pendingAnnouncements: [] };
            return fee;
        });
        await expect(prepareTransferQuote(ctx, input('ed25519-hashed'))).resolves.toMatchObject({ feeRao: '100' });
    });
    it.each(['lock', 'replacement', 'genesis', 'endpoint', 'removed', 'id', 'address', 'profile', 'kind'])(
        'rejects %s changes during preparation despite accepting unrelated vault writes',
        async (change) => {
            mocks.chain.getFeeEstimate.mockImplementationOnce(async () => {
                if (change === 'lock') ctx.vault.unlockedState = null;
                if (change === 'replacement') ctx.vault.signingSessionRevision++;
                if (change === 'genesis') state.settings.network.genesisHash = 'changed';
                if (change === 'endpoint') state.settings.network.rpcEndpoint = 'changed';
                if (change === 'removed') state.accounts.shift();
                if (change === 'id') state.accounts[0].id = 'changed';
                if (change === 'address') state.accounts[0].address = other;
                if (change === 'profile') state.accounts[0].cryptoType = 'ed25519';
                if (change === 'kind') state.accounts[0].signer.kind = 'ledger';
                return fee;
            });
            await expect(prepareTransferQuote(ctx, input('ed25519-hashed'))).rejects.toThrow(
                'accounts:messageAuthority.changed',
            );
            expect(mocks.submit).not.toHaveBeenCalled();
        },
    );
    it.each([
        [1000n, 'send:insufficientFee'],
        [999n, 'send:insufficientBalance'],
        [1100n, 'send:insufficientBalance'],
    ])('classifies a 1000 rao transfer with 100 rao fee and %s free balance', async (balance, error) => {
        free = balance;
        await expect(prepareTransferQuote(ctx, input('ed25519-hashed'))).rejects.toThrow(error);
    });
    it.each([1, 2])(
        'quotes unfunded threshold-%s multisig costs but rejects submission before signing',
        async (threshold) => {
            free = 0n;
            state.accounts[1].signer.threshold = threshold;
            const request = {
                multisigAddress: multi,
                signatoryAddress: sender,
                operationType: 'transfer' as const,
                params: { toAddress: other, amountRao: '1000' },
            };
            const preview = await estimateMultisigFee(ctx, request);
            expect(preview).toMatchObject({
                estimatedFeeRao: '100',
                signatoryFreeBalanceRao: '0',
                operationalFreeBalanceRao: '0',
                transferQuote: { multisigDepositRao: threshold === 1 ? '0' : '1500' },
            });
            expect(preview.multisigDepositRao).toBe(threshold === 1 ? undefined : '1500');
            await expect(
                startMultisigOperation(ctx, { ...request, transferQuote: preview.transferQuote, password: 'x' }),
            ).rejects.toThrow('send:insufficientFee');
            expect(mocks.submit).not.toHaveBeenCalled();
            expect(ctx.createAdapterFromUnlockedState).not.toHaveBeenCalled();
        },
    );
});
