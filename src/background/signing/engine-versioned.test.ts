import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { blake2AsHex, encodeAddress, decodeAddress } from '@polkadot/util-crypto';
import { fromHex, toHex } from '@polkadot-api/utils';
import { getExtrinsicDecoder } from '@polkadot-api/tx-utils';
import { createMlKem768 } from 'mlkem';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import {
    CRYPTO_PROFILES,
    loadCryptoSdk,
    withCryptoKey,
    readCryptoIdentity,
    type CryptoProfile,
} from '../../platform/subtensor-crypto';
const metadata = {
    hex: toHex(gunzipSync(readFileSync(new URL('./__fixtures__/runtime-487.scale.gz', import.meta.url)))),
};
import { parseMetadataHex } from '../chain/metadata';
import { buildCall, flattenBatch } from '../chain/call';
import { decodeCallRecursive } from '../chain/call-decoder';
import { decodeExtrinsicSigner } from '../chain/authorization';
import { buildFeeEstimateExtrinsic, getFeeEstimate } from '../chain/fee-estimate';
import { feeTwin } from '../chain/fee-twin';
import type { ChainHandle, SignerPayloadJSON } from '../chain/types';
import type { NetworkConfig, VaultAccount } from '../../shared/types';
import { ORDER_TIME_MS, SOFTWARE_SIGNING_TIMEOUT_MS } from '../../shared/constants';
import {
    EARLIER_MAY_BE_DONE_ERROR,
    EARLIER_SETTLING_ERROR,
    REVIEW_CHANGED_ERROR,
    SILENT_NETWORK_ERROR,
} from '../../shared/tx-messages';
import { forgetOrders, nextNonce, ordersEnded } from '../chain/open-orders';
import { estimateStakeFee, estimateSwapStakeFee, estimateTransferStakeFee } from '../controller/staking';
import { estimateProxyFee } from '../controller/proxy';
import { deriveDevKeyPair, signPayloadWithKey } from '../../domain/accounts';
import { assembleSignedExtrinsic } from '../chain/signed-extrinsic';
import { sessionChanged } from './session';
import type { SignerAdapter } from './types';
import {
    computeFeeReserveAllocation,
    buildStakingFeeLineDescriptors,
    type StakingFeeContext,
} from '../../domain/staking-fee-lines';
const { TEST_RELAY } = vi.hoisted(() => ({
    TEST_RELAY: {
        submitUrl: 'https://relay.example.invalid/submit',
        feeRecipient: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
        feeRao: '210000',
    },
}));
vi.mock('../../shared/constants', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../shared/constants')>()),
    EXTERNAL_RELAY: TEST_RELAY,
}));
import { estimateExecuteAnnouncementFee } from '../controller/announcements';
import { decodeAnnouncementDescription } from '../controller/extrinsic';
import type { ControllerContext } from '../controller/context';
import { SoftwareSignerAdapter } from './software';
import {
    prepareEncryptedFeeQuote,
    signAndSubmitEncrypted,
    signAndSubmitWrapperOnly,
    signEncryptAndSubmitViaRelay,
    signExtrinsicOnly,
} from './engine-papi';
import { orderTime } from '../../test-helpers/order-clock';

const mocks = vi.hoisted(() => ({
    chain: undefined as unknown as ChainHandle,
    relay: vi.fn(async (_address: string, _ciphertext: string) => ({ success: true })),
}));
vi.mock('../relay-client', () => ({ submitViaRelay: mocks.relay }));
vi.mock('../chain', async (original) => ({
    ...(await original<typeof import('../chain')>()),
    getChainHandle: vi.fn(async () => mocks.chain),
}));
vi.mock('../chain/transport', () => ({ trackCallStart: vi.fn(), trackCallEnd: vi.fn() }));
const parsed = parseMetadataHex(metadata.hex);
// Built once: it reads the whole metadata each time.
const decodeExtrinsic = getExtrinsicDecoder(fromHex(metadata.hex));
const network: NetworkConfig = {
    name: 'fixture',
    chainId: 'fixture',
    rpcEndpoint: 'ws://fixture.invalid',
    genesisHash: `0x${'16'.repeat(32)}`,
};
const profiles = Object.keys(CRYPTO_PROFILES) as CryptoProfile[];
let receiver: Awaited<ReturnType<typeof createMlKem768>>;
let publicKey: Uint8Array;
let secretKey: Uint8Array;
beforeAll(async () => {
    vi.stubGlobal(
        'fetch',
        async (input: URL) =>
            new Response(readFileSync(fileURLToPath(input)), { headers: { 'Content-Type': 'application/wasm' } }),
    );
    await loadCryptoSdk();
    receiver = await createMlKem768();
    [publicKey, secretKey] = receiver.generateKeyPair();
});
beforeEach(() => vi.clearAllMocks());

const REGISTRATION_RAO = 833_954n;
/** What the runtime charges for signed bytes: their length, and a registration in all that is signed at generation 0. */
async function feeOf(bytes: Uint8Array): Promise<bigint> {
    const { profile, generation } = (await decodeExtrinsicSigner(decodeExtrinsic(bytes)))!;
    const isFirst = profile && CRYPTO_PROFILES[profile].mode === 'rotating' && generation === 0n;
    return BigInt(bytes.length) * 100n + (isFirst ? REGISTRATION_RAO : 0n);
}
/** What the chain holds of the rotating accounts, by storage key. */
const authorities = new Map<string, string>();
function holdAt(generation: bigint, profile: CryptoProfile, address: string) {
    const isClassical = CRYPTO_PROFILES[profile].authorization === 'subtensor-authorization-v1';
    const { keys, value } = parsed.builder.buildStorage('HashedAccounts', isClassical ? 'Accounts' : 'MlDsaAccounts');
    authorities.set(keys.enc(address), toHex(value.enc({ ...value.dec(new Uint8Array(512).fill(1)), generation })));
}

const readIdentity = (profile: CryptoProfile, seed: number, generation: bigint) =>
    withCryptoKey(profile, { kind: 'seed', bytes: new Uint8Array(32).fill(seed) }, generation, readCryptoIdentity);
/** What a fixture's seed derives, worked out once since a post-quantum key takes tenths of a second: each asks for a copy. */
const identities = new Map<string, ReturnType<typeof readIdentity>>();
async function identityOf(profile: CryptoProfile, seed: number, generation: bigint) {
    const name = `${profile} ${seed} ${generation}`;
    const known = identities.get(name) ?? readIdentity(profile, seed, generation);
    identities.set(name, known);
    return structuredClone(await known);
}

async function signer(profile: CryptoProfile, seed = 41, nonce = 7, held = 1n) {
    const fixed = CRYPTO_PROFILES[profile].mode === 'fixed';
    const identity = await identityOf(profile, seed, fixed ? 0n : held);
    const account: VaultAccount = {
        id: `${seed}`,
        label: 'Fixture',
        createdAt: '',
        address: encodeAddress(identity.accountId, 42),
        cryptoType: profile,
        signer: { kind: 'software', recovery: { kind: 'seed', seedHex: `0x${seed.toString(16).repeat(32)}` } },
    };
    if (!fixed) holdAt(held, profile, account.address);
    const contexts: { offset: bigint; generation: bigint }[] = [];
    const resolve = vi.fn(async (_network, _mode, offset: bigint) => {
        const generation = fixed ? 0n : held + offset;
        const identity = await identityOf(profile, seed, generation);
        contexts.push({ offset, generation });
        return {
            profile,
            ...identity,
            generation,
            nonce: BigInt(nonce) + offset,
            genesisHash: network.genesisHash as `0x${string}`,
            loadSecret: () => ({ kind: 'seed' as const, bytes: new Uint8Array(32).fill(seed) }),
            assertActive: () => {},
            recheck: async () => {},
        };
    });
    return { account, contexts, resolve, adapter: new SoftwareSignerAdapter(account, undefined, undefined, resolve) };
}
function harness(innerAddress: string, outerAddress = innerAddress, nonce = 7) {
    const signed: Uint8Array[] = [];
    const estimated: { payload: SignerPayloadJSON; bytes: Uint8Array }[] = [];
    const blockHash = `0x${'21'.repeat(32)}`;
    let asked!: Uint8Array;
    const node = {
        request: async (method: string, [value, at]: [string, string?]) => {
            if (method === 'state_getStorage') {
                expect(at).toBe(blockHash);
                return authorities.get(value) ?? null;
            }
            asked = fromHex(value);
            return { partialFee: String(await feeOf(asked)) };
        },
    };
    const chain = {
        getMetadataHex: () => metadata.hex,
        getMetadataAtBlock: vi.fn(async () => metadata.hex),
        getNonce: vi.fn(async (address: string) => (address === innerAddress ? nonce : 13)),
        getSignerPayload: vi.fn(async (call: Uint8Array, address: string, opts?: { nonce?: number; era?: number }) => ({
            payload: {
                address,
                method: toHex(call),
                nonce: String(opts?.nonce ?? (address === innerAddress ? nonce : 13)),
                era: opts?.era === 16 ? '0xa300' : opts?.era === 8 ? '0x2200' : '0xa500',
                blockHash,
                blockNumber: '10',
                genesisHash: network.genesisHash,
                specVersion: '487',
                transactionVersion: '1',
                tip: '0',
                version: 4,
            },
        })),
        buildCall: (pallet: string, method: string, args: unknown) => buildCall(parsed, pallet, method, args),
        buildBatchAll: (calls: Uint8Array[]) => buildCall(parsed, 'Utility', 'batch_all', { calls }),
        flattenBatch: (call: Uint8Array, extra: Uint8Array, prepend: boolean) =>
            flattenBatch(parsed, call, extra, prepend),
        getStorage: vi.fn(async (..._args: unknown[]): Promise<unknown> => publicKey),
        request: async (method: string) => (method === 'chain_getBlockHash' ? network.genesisHash : 'finalized'),
        getConstant: () => 100n,
        decodeCall: (hex: string) => decodeCallRecursive(parsed, hex),
        ensureAlive: async () => {},
        getFeeEstimate: vi.fn(async (payload: SignerPayloadJSON) => {
            const fee = await getFeeEstimate(node as never, parsed, payload);
            estimated.push({ payload, bytes: asked });
            return fee;
        }),
        assembleSignedExtrinsic: vi.fn((...args: Parameters<ChainHandle['assembleSignedExtrinsic']>) =>
            assembleSignedExtrinsic(parsed, ...args),
        ),
        submitAndWatch: vi.fn(async (bytes: Uint8Array, _onStatus: unknown, onSending: () => void) => {
            onSending();
            signed.push(bytes);
            return { blockHash: 'included', blockNumber: '11', extrinsicIndex: 0 };
        }),
        getBlockEvents: async () => [
            {
                phase: { isApplyExtrinsic: true, asApplyExtrinsic: 0 },
                event: { section: 'system', method: 'ExtrinsicSuccess', data: { length: 0 } },
            },
        ],
        decodeCallRecursive: (hex: string) => decodeCallRecursive(parsed, hex),
        decodeModuleError: vi.fn(),
    };
    mocks.chain = chain as unknown as ChainHandle;
    return { chain, signed, estimated };
}
/** The order that an envelope hides, as it is kept for a second attempt. */
const innerOrder = (address: string, nonce = 8) => ({
    genesisHash: network.genesisHash,
    address,
    hash: '0xinner',
    nonce,
    era: 16,
    lastBlock: 25,
});
function decrypt(ciphertext: Uint8Array) {
    const kemLength = ciphertext[16] | (ciphertext[17] << 8);
    const nonceStart = 18 + kemLength;
    const shared = receiver.decap(ciphertext.slice(18, nonceStart), secretKey);
    return xchacha20poly1305(shared, ciphertext.slice(nonceStart, nonceStart + 24)).decrypt(
        ciphertext.slice(nonceStart + 24),
    );
}
describe('versioned MEV engine with real WASM and pinned metadata', () => {
    it.each(['onchain', 'relay', 'wrapperRetry'] as const)(
        '%s persists its own mortality window before submission',
        async (route) => {
            const owner = await signer('sr25519-hashed');
            const { chain } = harness(owner.account.address);
            let release!: () => void;
            const progress = vi.fn(async (event: import('./types').TxLifecycleEvent) => {
                if (event.phase !== 'submitting_encrypted') return;
                expect(event.submissionWindow).toEqual({ fromBlock: 10, toBlock: route === 'relay' ? 25 : 17 });
                expect(event.verificationContext).toEqual({
                    genesisHash: network.genesisHash,
                    rpcEndpoint: network.rpcEndpoint,
                });
                expect(event.txHash).toMatch(/^0x[0-9a-f]{64}$/);
                await new Promise<void>((resolve) => {
                    release = resolve;
                });
            });
            const call = chain.buildCall('System', 'remark', { remark: new Uint8Array() });
            const pending =
                route === 'relay'
                    ? signEncryptAndSubmitViaRelay(
                          network.rpcEndpoint,
                          owner.account.address,
                          call,
                          owner.adapter,
                          network,
                          orderTime(),
                          progress,
                      )
                    : route === 'wrapperRetry'
                      ? signAndSubmitWrapperOnly(
                            network.rpcEndpoint,
                            '0x0102',
                            owner.adapter,
                            owner.account.address,
                            7,
                            network,
                            {
                                time: orderTime(),
                                innerOrder: innerOrder(owner.account.address),
                                innerSigner: owner.adapter,
                            },
                            progress,
                        )
                      : signAndSubmitEncrypted(
                            network.rpcEndpoint,
                            owner.account.address,
                            call,
                            owner.adapter,
                            network,
                            { time: orderTime() },
                            progress,
                        );
            await vi.waitFor(() => expect(release).toBeTypeOf('function'));
            expect(chain.submitAndWatch).not.toHaveBeenCalled();
            expect(mocks.relay).not.toHaveBeenCalled();
            release();
            await pending;
            expect(chain.submitAndWatch).toHaveBeenCalledTimes(route === 'relay' ? 0 : 1);
            expect(mocks.relay).toHaveBeenCalledTimes(route === 'relay' ? 1 : 0);
        },
    );

    it.each([
        ['in time', [23, 23], 1, 2],
        ['too late for the order inside', [24, 24], 0, 1],
        ['too late once the wrapper is signed', [23, 24], 0, 2],
    ])('a device that signs %s: no fee for an order that would not execute', async (_, heads, sent, signatures) => {
        const owner = await signer('sr25519-hashed');
        const { chain } = harness(owner.account.address);
        const asked = [...heads];
        Object.assign(chain, {
            request: async (method: string) => {
                if (method === 'state_getRuntimeVersion') return { specVersion: 487, transactionVersion: 1 };
                if (method === 'chain_getHeader') return { number: `0x${(asked.shift() ?? 0).toString(16)}` };
                return method === 'chain_getBlockHash' ? `0x${'21'.repeat(32)}` : 'finalized';
            },
        });
        const signPayload = vi.fn(owner.adapter.signPayload.bind(owner.adapter));
        const device: SignerAdapter = {
            signerKind: 'qr_signer',
            isHardware: false,
            signingTimeoutMs: owner.adapter.signingTimeoutMs,
            signRaw: vi.fn(),
            signPayload,
        };
        const call = chain.buildCall('System', 'remark', { remark: new Uint8Array() });
        const sending = signAndSubmitEncrypted(network.rpcEndpoint, owner.account.address, call, device, network, {
            time: orderTime(),
        });
        if (sent) await sending;
        else await expect(sending).rejects.toThrow('tx:error.wrapperRetrySessionExpired');
        expect(signPayload).toHaveBeenCalledTimes(signatures);
        expect(chain.submitAndWatch).toHaveBeenCalledTimes(sent);
    });

    describe('the time of an order', () => {
        const passes = (ms = ORDER_TIME_MS + 1) => void vi.setSystemTime(Date.now() + ms);
        let isLetGo: boolean;
        const letsGo = () => void (isLetGo = true);
        beforeEach(() => {
            vi.useFakeTimers({ toFake: ['Date'] });
            isLetGo = false;
        });
        afterEach(() => void vi.useRealTimers());

        async function send(
            route: 'onchain' | 'relay' | 'wrapperRetry',
            options: object,
            onPhase?: (phase: string) => void,
            onSignature?: (count: number) => void,
        ) {
            const owner = await signer('sr25519-hashed');
            owner.adapter.assertActive = () => {
                if (isLetGo) throw sessionChanged();
            };
            const prepare = owner.resolve.getMockImplementation()!;
            owner.resolve.mockImplementation(async (...asked) => {
                const context = await prepare(...asked);
                onSignature?.(owner.contexts.length);
                return context;
            });
            const { chain, signed } = harness(owner.account.address);
            const { rpcEndpoint } = network;
            const { address } = owner.account;
            const time = orderTime();
            const progress = async ({ phase }: import('./types').TxLifecycleEvent) => onPhase?.(phase);
            const call = chain.buildCall('System', 'remark', { remark: new Uint8Array() });
            const sending =
                route === 'relay'
                    ? signEncryptAndSubmitViaRelay(rpcEndpoint, address, call, owner.adapter, network, time, progress)
                    : route === 'wrapperRetry'
                      ? signAndSubmitWrapperOnly(
                            rpcEndpoint,
                            '0x0102',
                            owner.adapter,
                            address,
                            7,
                            network,
                            { time, innerOrder: innerOrder(address), innerSigner: owner.adapter, ...options },
                            progress,
                        )
                      : signAndSubmitEncrypted(
                            rpcEndpoint,
                            address,
                            call,
                            owner.adapter,
                            network,
                            { time, ...options },
                            progress,
                        );
            const said = await sending.then(
                () => undefined,
                (error) => error.i18nKey,
            );
            const isSent = signed.length + mocks.relay.mock.calls.length > 0;
            return [said, owner.contexts.length, isSent];
        }
        describe.each([
            ['past', () => passes(), SILENT_NETWORK_ERROR],
            ['let go by its wallet', letsGo, REVIEW_CHANGED_ERROR],
        ])('%s', (_, ends, said) => {
            it.each([
                ['onchain', 'signing_inner', 0],
                ['onchain', 'signing_wrapper', 1],
                ['onchain', 'submitting_encrypted', 2],
                ['relay', 'signing', 0],
                ['relay', 'encrypting', 1],
                ['wrapperRetry', 'signing_wrapper', 0],
                ['wrapperRetry', 'submitting_encrypted', 1],
            ] as const)('%s, as it reaches %s: %i signature(s) and nothing sent', async (route, last, signatures) => {
                const ended = await send(route, {}, (phase) => phase === last && ends());
                expect(ended).toEqual([said, signatures, false]);
            });
        });

        it.each([
            ['onchain', 2],
            ['relay', 1],
            ['wrapperRetry', 1],
        ] as const)('%s, let go under its last signature, leaves no outcome open', async (route, last) => {
            const phases: string[] = [];
            const ended = await send(
                route,
                {},
                (phase) => phases.push(phase),
                (count) => count === last && letsGo(),
            );
            expect(ended).toEqual([REVIEW_CHANGED_ERROR, last, false]);
            expect(phases).not.toContain('submitting_encrypted');
        });

        it('keeps its first signer for a retry, with what it holds to', async () => {
            const onCiphertextReady = vi.fn();
            await send('onchain', { onCiphertextReady });
            const { innerSigner } = onCiphertextReady.mock.lastCall![1];
            await expect(innerSigner.recheck()).resolves.toBeUndefined();
            letsGo();
            await expect(innerSigner.recheck()).rejects.toMatchObject({ i18nKey: REVIEW_CHANGED_ERROR });
        });

        it.each([
            ['first signer', 'authority', 'starts', 0],
            ['first signer', 'authority', 'is signed', 1],
            ['first signer', 'wallet', 'starts', 0],
            ['first signer', 'wallet', 'has its last checks', 1],
            ['second signer', 'wallet', 'is signed', 1],
            ['second signer', 'wallet', 'has its last checks', 1],
        ])('is not sent if its %s loses its %s as the retry %s', async (which, lost, moment, signatures) => {
            let isLost = false;
            const loses = () => (which === 'first signer' ? void (isLost = true) : letsGo());
            const read = (what: string) => {
                if (isLost && lost === what) throw sessionChanged();
            };
            const innerSigner = { assertActive: () => read('wallet'), recheck: async () => read('authority') };
            let checks = 0;
            const preSubmitCheck = async () => {
                if (++checks === 2 && moment === 'has its last checks') loses();
            };
            if (moment === 'starts') loses();
            const ended = await send('wrapperRetry', { innerSigner, preSubmitCheck }, (phase) => {
                if (phase === 'submitting_encrypted' && moment === 'is signed') loses();
            });
            expect(ended).toEqual([REVIEW_CHANGED_ERROR, signatures, false]);
        });

        it.each(['inside', 'of the wrapper'])('is not sent once the wallet lets the signer %s go', async (which) => {
            const relay = await signer('ed25519-hashed', 43, 13);
            let isRelayLetGo = false;
            relay.adapter.assertActive = () => {
                if (isRelayLetGo) throw sessionChanged();
            };
            const relayed = { relayAdapter: relay.adapter, relayAddress: relay.account.address };
            const ended = await send('onchain', relayed, (phase) => {
                if (phase !== 'submitting_encrypted') return;
                if (which === 'inside') letsGo();
                else isRelayLetGo = true;
            });
            expect([...ended, relay.contexts.length]).toEqual([REVIEW_CHANGED_ERROR, 1, false, 1]);
        });

        it.each(['onchain', 'wrapperRetry'] as const)('%s, starts again once the relay is at hand', async (route) => {
            const waitForRelayReady = { then: (ready: () => void) => (passes(290_000), ready()) };
            const signatures = route === 'onchain' ? 2 : 1;
            expect(await send(route, { waitForRelayReady })).toEqual([undefined, signatures, true]);
        });
    });

    it('reads the head once more after the last checks of the account, then sends nothing and says so', async () => {
        const owner = await signer('sr25519-hashed');
        const { chain } = harness(owner.account.address);
        let head = 23;
        Object.assign(chain, {
            request: async (method: string) => {
                if (method === 'state_getRuntimeVersion') return { specVersion: 487, transactionVersion: 1 };
                if (method === 'chain_getHeader') return { number: `0x${head.toString(16)}` };
                return method === 'chain_getBlockHash' ? `0x${'21'.repeat(32)}` : 'finalized';
            },
        });
        const device: SignerAdapter = {
            signerKind: 'qr_signer',
            isHardware: false,
            signingTimeoutMs: owner.adapter.signingTimeoutMs,
            signRaw: vi.fn(),
            signPayload: owner.adapter.signPayload.bind(owner.adapter),
            recheck: vi
                .fn(async () => {})
                .mockResolvedValueOnce()
                .mockResolvedValueOnce()
                .mockImplementationOnce(async () => {
                    head = 24;
                }),
        };
        const progress = vi.fn(async (_event: import('./types').TxLifecycleEvent) => {});
        const call = chain.buildCall('System', 'remark', { remark: new Uint8Array() });
        await expect(
            signAndSubmitEncrypted(
                network.rpcEndpoint,
                owner.account.address,
                call,
                device,
                network,
                { time: orderTime() },
                progress,
            ),
        ).rejects.toThrow('tx:error.wrapperRetrySessionExpired');
        expect(chain.submitAndWatch).not.toHaveBeenCalled();
        expect(progress.mock.lastCall![0].dispatchOutcome).toBe('failure');
    });

    it.each(profiles)('%s uses outer n/g and inner n+1/g+1 (fixed g=0)', async (profile) => {
        const owner = await signer(profile);
        const { chain, signed } = harness(owner.account.address);
        const ready = vi.fn();
        const call = chain.buildCall('System', 'remark', { remark: new Uint8Array([4, 5]) });
        await signAndSubmitEncrypted(network.rpcEndpoint, owner.account.address, call, owner.adapter, network, {
            time: orderTime(),
            onCiphertextReady: ready,
        });
        const inner = decrypt(fromHex(ready.mock.calls[0][0]));
        expect(toHex(decodeExtrinsic(inner).callData)).toBe(toHex(call));
        expect(decodeExtrinsic(signed[0]).callData.length).toBeGreaterThan(inner.length);
        expect(owner.contexts).toEqual([
            { offset: 1n, generation: CRYPTO_PROFILES[profile].mode === 'fixed' ? 0n : 2n },
            { offset: 0n, generation: CRYPTO_PROFILES[profile].mode === 'fixed' ? 0n : 1n },
        ]);
        expect(chain.getSignerPayload.mock.calls.map((args) => args[2]?.nonce)).toEqual([8, 7]);
        expect(chain.assembleSignedExtrinsic).not.toHaveBeenCalled();
    });
    it.each(profiles)('%s prices the full encrypted inner with a different actual outer signer', async (profile) => {
        const inner = await signer(profile);
        const outer = await signer('falcon1024-fixed', 42, 13);
        const { chain, signed, estimated } = harness(inner.account.address, outer.account.address);
        const quote = chain.getFeeEstimate.getMockImplementation()!;
        chain.getFeeEstimate.mockImplementation(async (payload) => {
            expect(inner.resolve).not.toHaveBeenCalled();
            expect(outer.resolve).not.toHaveBeenCalled();
            return quote(payload);
        });
        const ready = vi.fn();
        const call = chain.buildCall('System', 'remark', { remark: new Uint8Array([9]) });
        await signAndSubmitEncrypted(network.rpcEndpoint, inner.account.address, call, inner.adapter, network, {
            time: orderTime(),
            relayAdapter: outer.adapter,
            relayAddress: outer.account.address,
            feeBatchAddress: outer.account.address,
            onCiphertextReady: ready,
        });
        expect(inner.contexts).toEqual([
            { offset: 0n, generation: CRYPTO_PROFILES[profile].mode === 'fixed' ? 0n : 1n },
        ]);
        expect(outer.contexts).toEqual([{ offset: 0n, generation: 0n }]);
        expect(estimated.length).toBeGreaterThan(1);
        expect(estimated.at(-1)!.bytes.length).toBe(signed[0].length);
        expect(estimated.every((entry) => entry.payload.authorizationProfile === 'falcon1024-fixed')).toBe(true);
        const decoded = decodeCallRecursive(
            parsed,
            toHex(decodeExtrinsic(decrypt(fromHex(ready.mock.calls[0][0]))).callData),
        );
        expect(decoded.innerCalls![0].args.value).toBe(BigInt(signed[0].length) * 100n);
        expect(decoded.innerCalls![1].methodName).toBe('remark');
        // All estimation calls precede the only real proof from each signer.
        expect(inner.resolve).toHaveBeenCalledOnce();
        expect(outer.resolve).toHaveBeenCalledOnce();
    });
    it('serializes standalone preparation with another adapter for the same AccountId', async () => {
        const owner = await signer('ed25519-hashed');
        const alternate = new SoftwareSignerAdapter(
            { ...owner.account, address: encodeAddress(decodeAddress(owner.account.address), 0) },
            undefined,
            undefined,
            owner.resolve,
        );
        const { chain } = harness(owner.account.address);
        let release!: () => void;
        let entered!: () => void;
        const started = new Promise<void>((resolve) => {
            entered = resolve;
        });
        const held = owner.adapter.runExclusiveSigning(network, async () => {
            entered();
            await new Promise<void>((resolve) => {
                release = resolve;
            });
        });
        await started;
        const call = chain.buildCall('System', 'remark', { remark: new Uint8Array() });
        const waiting = signExtrinsicOnly(network.rpcEndpoint, owner.account.address, call, alternate, network, {
            time: orderTime(),
            nonce: 7,
        });
        await Promise.resolve();
        expect(chain.getSignerPayload).not.toHaveBeenCalled();
        release();
        await held;
        expect((await waiting).signedBytes.length).toBeGreaterThan(64);
    });
    it.each(['resolver', 'recheck'] as const)(
        'a timed-out %s cannot load secrets after queue release',
        async (boundary) => {
            const owner = await signer('ed25519-hashed');
            const { chain } = harness(owner.account.address);
            const context = await owner.resolve(network, 'payload', 0n);
            const loadSecret = vi.fn(context.loadSecret);
            let release!: () => void;
            const gate = new Promise<void>((resolve) => {
                release = resolve;
            });
            const guarded = {
                ...context,
                loadSecret,
                recheck: vi.fn(async () => {
                    if (boundary === 'recheck') await gate;
                }),
            };
            const resolve = vi.fn(async () => {
                if (boundary === 'resolver') await gate;
                return guarded;
            });
            const timed = new SoftwareSignerAdapter(owner.account, undefined, undefined, resolve);
            const call = chain.buildCall('System', 'remark', { remark: new Uint8Array([2]) });
            vi.useFakeTimers();
            try {
                const pending = signExtrinsicOnly(network.rpcEndpoint, owner.account.address, call, timed, network, {
                    time: orderTime(),
                }).catch((error) => error);
                await vi.waitFor(() => expect(boundary === 'resolver' ? resolve : guarded.recheck).toHaveBeenCalled());
                await vi.advanceTimersByTimeAsync(SOFTWARE_SIGNING_TIMEOUT_MS + 1);
                expect(await pending).toMatchObject({ i18nKey: SILENT_NETWORK_ERROR });
                // The old RPC is still unresolved, but the next request owns the same queue.
                const next = await signExtrinsicOnly(
                    network.rpcEndpoint,
                    owner.account.address,
                    call,
                    owner.adapter,
                    network,
                    { time: orderTime() },
                );
                expect(next.signedBytes.length).toBeGreaterThan(64);
                release();
                await vi.advanceTimersByTimeAsync(0);
                expect(loadSecret).not.toHaveBeenCalled();
                expect(chain.submitAndWatch).not.toHaveBeenCalled();
            } finally {
                release();
                vi.useRealTimers();
            }
        },
    );
    it.each([
        ['its authority', 0],
        ['the check before it', 1],
        ['the check after it', 2],
        ['the last check before the sending', 3],
    ])('blames the network, not the account, for a signature when %s is left unanswered', async (_, answered) => {
        const owner = await signer('ed25519-hashed');
        const context = await owner.resolve(network, 'raw', 0n);
        let asked = 0;
        const ask = () => (asked++ < answered ? Promise.resolve() : new Promise<void>(() => {}));
        const adapter = new SoftwareSignerAdapter(owner.account, undefined, undefined, async () => {
            await ask();
            return { ...context, recheck: ask };
        });
        vi.useFakeTimers();
        try {
            const message = { id: 1, address: owner.account.address, data: '0x00', type: 'bytes' } as const;
            const signed = adapter.signRaw(message, network).then(() => adapter.recheck());
            const ended = signed.catch((error) => error);
            await vi.waitFor(() => expect(asked).toBe(answered + 1));
            await vi.advanceTimersByTimeAsync(SOFTWARE_SIGNING_TIMEOUT_MS);
            expect(await ended).toMatchObject({ i18nKey: SILENT_NETWORK_ERROR });
        } finally {
            vi.useRealTimers();
        }
    });
    it('a lost sign-only reply does not reserve a generation or cancel the existing proof', async () => {
        const owner = await signer('ed25519-hashed');
        const { chain } = harness(owner.account.address);
        const call = chain.buildCall('System', 'remark', { remark: new Uint8Array([1]) });
        const first = await signExtrinsicOnly(
            network.rpcEndpoint,
            owner.account.address,
            call,
            owner.adapter,
            network,
            { time: orderTime() },
        );
        const retried = await signExtrinsicOnly(
            network.rpcEndpoint,
            owner.account.address,
            call,
            owner.adapter,
            network,
            { time: orderTime() },
        );
        expect(retried.signedBytes).toEqual(first.signedBytes);
        expect(owner.contexts).toEqual([
            { offset: 0n, generation: 1n },
            { offset: 0n, generation: 1n },
        ]);
        expect(chain.submitAndWatch).not.toHaveBeenCalled();
    });
    describe.each(['a first attempt', 'a second attempt'])('%s that ends without its block', (attempt) => {
        /** What the next order of `address` is given, by what the chain spent, when the node counts one more. */
        const next = (address: string, spent: number, isEnvelope: boolean) =>
            nextNonce(
                {
                    genesisHash: network.genesisHash,
                    request: async () => spent + 1,
                    getStorage: async () => ({ nonce: spent }),
                    decodeCallRecursive: vi.fn(),
                    otherNode: null,
                    onOtherNode: vi.fn(),
                },
                address,
                { isEnvelope },
            ).catch((error) => error.i18nKey);

        async function loses(source: Awaited<ReturnType<typeof signer>>, relay = source) {
            await forgetOrders();
            const { chain } = harness(source.account.address, relay.account.address);
            chain.submitAndWatch.mockImplementation(async (_bytes, _onStatus, onSending) => {
                onSending();
                throw new Error('The line dropped.');
            });
            const [from, wrapper] = [source.account.address, relay.account.address];
            const time = orderTime();
            const call = chain.buildCall('System', 'remark', { remark: new Uint8Array() });
            const isAlone = source === relay;
            const sending =
                attempt === 'a first attempt'
                    ? signAndSubmitEncrypted(network.rpcEndpoint, from, call, source.adapter, network, {
                          time,
                          ...(isAlone ? {} : { relayAdapter: relay.adapter, relayAddress: wrapper }),
                      })
                    : signAndSubmitWrapperOnly(
                          network.rpcEndpoint,
                          '0x0102',
                          relay.adapter,
                          wrapper,
                          isAlone ? 7 : 13,
                          network,
                          { time, innerOrder: innerOrder(from, isAlone ? 8 : 7), innerSigner: source.adapter },
                      );
            await expect(sending).rejects.toThrow('The line dropped.');
            return { from, wrapper };
        }

        it('leaves the two nonces of its signer to the next orders of the same kind', async () => {
            const { from } = await loses(await signer('sr25519-hashed'));
            expect([await next(from, 7, true), await next(from, 7, false)]).toEqual([7, EARLIER_SETTLING_ERROR]);
            expect([await next(from, 8, false), await next(from, 8, true)]).toEqual([8, EARLIER_SETTLING_ERROR]);
            expect([await next(from, 9, false), await next(from, 9, false)]).toEqual([EARLIER_MAY_BE_DONE_ERROR, 10]);
        });

        it('leaves its own nonce to each of two signers', async () => {
            const relay = await signer('sr25519-hashed', 42, 13);
            const { from, wrapper } = await loses(await signer('sr25519-hashed'), relay);
            expect([await next(from, 7, false), await next(from, 7, true)]).toEqual([7, EARLIER_SETTLING_ERROR]);
            expect([await next(wrapper, 13, false), await next(wrapper, 13, true)]).toEqual([
                13,
                EARLIER_SETTLING_ERROR,
            ]);
        });
    });
    it('leaves, once nobody follows it any more, the nonce of what an envelope opened on to the next order', async () => {
        await forgetOrders();
        const owner = await signer('sr25519-hashed');
        const { chain } = harness(owner.account.address);
        const call = chain.buildCall('System', 'remark', { remark: new Uint8Array() });
        const { address } = owner.account;
        const time = orderTime();
        const { innerTxHash } = await signAndSubmitEncrypted(
            network.rpcEndpoint,
            address,
            call,
            owner.adapter,
            network,
            { time },
        );
        const node = {
            genesisHash: network.genesisHash,
            request: async () => 9,
            getStorage: async () => ({ nonce: 8 }),
            decodeCallRecursive: vi.fn(),
            otherNode: null,
            onOtherNode: vi.fn(),
        };
        await expect(nextNonce(node, address, {})).rejects.toMatchObject({ i18nKey: EARLIER_SETTLING_ERROR });
        await ordersEnded([{ hash: innerTxHash }]);
        expect(await nextNonce(node, address, {})).toBe(8);
        // An envelope that its block refused opens on nothing.
        const [success] = await chain.getBlockEvents();
        chain.getBlockEvents = async () => [{ ...success, event: { ...success.event, method: 'ExtrinsicFailed' } }];
        const again = signAndSubmitEncrypted(network.rpcEndpoint, address, call, owner.adapter, network, {
            time: orderTime(),
        });
        await expect(again).rejects.toMatchObject({ dispatchOutcome: 'failure' });
        expect(await nextNonce(node, address, {})).toBe(8);
    });
    it('opposite separate-signer pairs complete without nested queue deadlock', async () => {
        const a = await signer('ed25519-hashed');
        const b = await signer('sr25519-hashed', 42, 13);
        const { chain } = harness(a.account.address, b.account.address);
        const call = chain.buildCall('System', 'remark', { remark: new Uint8Array() });
        await Promise.all([
            signAndSubmitEncrypted(network.rpcEndpoint, a.account.address, call, a.adapter, network, {
                time: orderTime(),
                relayAdapter: b.adapter,
                relayAddress: b.account.address,
            }),
            signAndSubmitEncrypted(network.rpcEndpoint, b.account.address, call, b.adapter, network, {
                time: orderTime(),
                relayAdapter: a.adapter,
                relayAddress: a.account.address,
            }),
        ]);
        expect(chain.submitAndWatch).toHaveBeenCalledTimes(2);
    });
});

// The oracle is the actual SDK-signed/encrypted transaction, never a second dummy builder.
describe('controller MEV previews against final signed bytes', () => {
    describe.each([...profiles, 'legacy'] as const)('%s', (profile) => {
        // Each real-signing scenario gets its own timeout and failure report.
        it.each([
            ['stake', false],
            ['stake', true],
            ['unstake', false],
            ['unstake', true],
            ['swap', false],
            ['swap', true],
            ['transfer', false],
            ['transfer', true],
            ['announcement', false],
        ] as const)('quotes %s against signed bytes (separate signer: %s)', async (family, separate) => {
            const owner = profile === 'legacy' ? legacySigner() : await signer(profile, 41, 63);
            const relay = await signer('falcon1024-fixed', 42, 13);
            owner.resolve.mockClear();
            relay.resolve.mockClear();
            const { chain, signed, estimated } = harness(
                owner.account.address,
                separate ? relay.account.address : owner.account.address,
                63,
            );
            const target = encodeAddress(new Uint8Array(32).fill(5));
            const baseCall = chain.buildCall('SubtensorModule', 'add_stake_limit', {
                hotkey: target,
                netuid: 1,
                amount_staked: 1000000n,
                limit_price: 0n,
                allow_partial: false,
            });
            const ann = {
                id: 'ann',
                delegateAddress: owner.account.address,
                realAddress: target,
                callDataHex: toHex(baseCall),
                callHash: blake2AsHex(baseCall),
                ...decodeAnnouncementDescription(chain as unknown as ChainHandle, toHex(baseCall)),
                proxyType: 'Any',
                mevShield: true,
            };
            chain.getStorage.mockImplementation(async (pallet, entry) =>
                entry === 'AnnouncementValidFrom'
                    ? undefined
                    : pallet === 'MevShield'
                      ? publicKey
                      : [
                            [
                                {
                                    real: ann.realAddress,
                                    call_hash: ann.callHash,
                                    height: 1,
                                },
                            ],
                            0n,
                        ],
            );
            const state = {
                accounts: [owner.account, relay.account],
                settings: { network },
                proxyRelationships: [],
                pendingAnnouncements: [ann],
            };
            const ctx = {
                requireInitialized: vi.fn(),
                vault: { unlockedState: state, requireUnlockedState: () => state },
            } as unknown as ControllerContext;
            const common = {
                fromAddress: owner.account.address,
                hotkey: target,
                amountRao: '1000000',
                mevShield: true,
                useRelay: separate,
                relayAddress: separate ? relay.account.address : undefined,
                compensateRelayFee: separate,
                batchEntries:
                    family === 'unstake' || family === 'swap'
                        ? [
                              { hotkey: target, amountRao: '1000000' },
                              { hotkey: owner.account.address, amountRao: '2000000' },
                          ]
                        : undefined,
            };
            const result =
                family === 'announcement'
                    ? await estimateExecuteAnnouncementFee(ctx, {
                          accountAddress: target,
                          announcementId: 'ann',
                          kind: 'execute',
                      })
                    : family === 'swap'
                      ? await estimateSwapStakeFee(ctx, { ...common, originNetuid: 1, destinationNetuid: 2 })
                      : family === 'transfer'
                        ? await estimateTransferStakeFee(ctx, {
                              ...common,
                              destinationColdkey: target,
                              originNetuid: 1,
                              destinationNetuid: 2,
                          })
                        : await estimateStakeFee(ctx, { ...common, operation: family, netuid: 1 });
            expect(owner.resolve).not.toHaveBeenCalled();
            expect(relay.resolve).not.toHaveBeenCalled();
            expect(chain.submitAndWatch).not.toHaveBeenCalled();
            const previewInner = estimated.at(-1)!;
            expect(previewInner.payload.nonce).toBe(separate ? '63' : '64');
            expect(previewInner.payload.era).toBe('0xa300');
            const previewOuter = estimated.at(-2)!;
            expect(previewOuter.payload.nonce).toBe(separate ? '13' : '63');
            const { ciphertext } = decodeCallRecursive(parsed, previewOuter.payload.method).args as {
                ciphertext: Uint8Array;
            };
            expect(new Set(decrypt(ciphertext))).toEqual(new Set([0]));
            const priced = await buildFeeEstimateExtrinsic(parsed, feeTwin(parsed, previewInner.payload));
            expect(priced.length).toBe(previewInner.bytes.length);
            for (const address of [target, owner.account.address, relay.account.address]) {
                const secret = toHex(decodeAddress(address)).slice(2);
                expect(toHex(priced), `${family}/${separate} ${address}`).not.toContain(secret);
            }
            expect(previewOuter.payload.era).toBe('0x2200');
            const originalCall = chain.getSignerPayload.mock.calls[0][0];
            const original = decodeCallRecursive(parsed, toHex(originalCall));
            expect(original.methodName).toBe(
                family === 'announcement'
                    ? 'proxy_announced'
                    : family === 'unstake' || family === 'swap'
                      ? 'batch_all'
                      : family === 'stake'
                        ? 'add_stake_limit'
                        : 'transfer_stake',
            );
            if (family === 'unstake' || family === 'swap') expect(original.innerCalls).toHaveLength(2);
            const ready = vi.fn();
            await signAndSubmitEncrypted(
                network.rpcEndpoint,
                owner.account.address,
                originalCall,
                owner.adapter,
                network,
                {
                    time: orderTime(),
                    relayAdapter: separate ? relay.adapter : undefined,
                    relayAddress: separate ? relay.account.address : undefined,
                    feeBatchAddress: separate ? relay.account.address : undefined,
                    onCiphertextReady: ready,
                },
            );
            const actualInner = decrypt(fromHex(ready.mock.calls[0][0]));
            expect(result.estimatedWrapperFeeRao, `${family}/${separate}`).toBe(String(await feeOf(signed[0])));
            expect(result.estimatedFeeRao, `${family}/${separate} inner`).toBe(String(await feeOf(actualInner)));
            expect(toHex(decodeExtrinsic(actualInner).callData)).toBe(previewInner.payload.method);
            expect(previewOuter.bytes.length).toBe(signed[0].length);
        });
    });
});

function legacySigner() {
    const key = deriveDevKeyPair('Alice');
    const account: VaultAccount = {
        id: 'legacy',
        address: encodeAddress(key.publicKey),
        label: 'Legacy',
        createdAt: '',
        signer: { kind: 'software', mnemonic: '' },
    };
    const resolve = vi.fn();
    const adapter: SignerAdapter = {
        signerKind: 'software',
        isHardware: false,
        signingTimeoutMs: SOFTWARE_SIGNING_TIMEOUT_MS,
        signPayload: async (request, network) => {
            resolve();
            return { signature: await signPayloadWithKey(key, request, network) };
        },
        signRaw: async () => {
            throw new Error('Unexpected raw signing');
        },
    };
    return { account, resolve, adapter };
}

describe('pure management canonical controller fees', () => {
    it.each(profiles)(
        '%s prices the actual controller proof and rejects a legacy-sized funding boundary',
        async (profile) => {
            const owner = await signer(profile);
            const { estimated } = harness(owner.account.address);
            const pure = encodeAddress(new Uint8Array(32).fill(5));
            const state = { accounts: [owner.account], proxyRelationships: [], settings: { network } };
            const ctx = {
                requireInitialized: vi.fn(),
                vault: { unlockedState: state, requireUnlockedState: () => state },
            } as unknown as Parameters<typeof estimateProxyFee>[0];
            for (const kind of ['add-pure-type', 'revoke-pure-types', 'kill-pure'] as const) {
                const result = await estimateProxyFee(ctx, {
                    kind,
                    realAddress: pure,
                    delegateAddress: owner.account.address,
                    proxyType: 'Staking',
                    definitions: [{ delegate: owner.account.address, proxyType: 'Staking', delay: 0 }],
                    spawner: owner.account.address,
                });
                const quote = estimated.at(-1)!;
                expect(quote.payload.address).toBe(owner.account.address);
                expect(quote.payload.authorizationProfile).toBe(profile);
                const final = await signExtrinsicOnly(
                    network.rpcEndpoint,
                    owner.account.address,
                    fromHex(quote.payload.method),
                    owner.adapter,
                    network,
                    { time: orderTime(), era: 64 },
                );
                expect(result.estimatedFeeRao).toBe(String(await feeOf(final.signedBytes)));
                const legacyBytes = await buildFeeEstimateExtrinsic(parsed, {
                    ...quote.payload,
                    authorizationProfile: undefined,
                });
                const insufficientBalance = BigInt(legacyBytes.length + final.signedBytes.length) * 50n;
                expect(insufficientBalance >= BigInt(legacyBytes.length) * 100n).toBe(true);
                expect(insufficientBalance < BigInt(result.estimatedFeeRao)).toBe(true);
            }
        },
    );
});

describe('the registration a rotating account pays in its first transaction', () => {
    const rotating = profiles.filter((profile) => CRYPTO_PROFILES[profile].mode === 'rotating');
    /** What a transaction tells the runtime of its era and of its signer's generation. */
    async function read(bytes: Uint8Array) {
        const decoded = decodeExtrinsic(bytes);
        const { extra } = decoded as unknown as { extra: { CheckMortality: unknown } };
        return { era: extra.CheckMortality, generation: (await decodeExtrinsicSigner(decoded))!.generation };
    }

    it.each(rotating.flatMap((profile) => [0n, 1n, 22n].map((held) => [profile, held] as const)))(
        '%s held at generation %s is quoted what the signed bytes cost, alone, shielded and through a relay',
        async (profile, held) => {
            const owner = await signer(profile, 41, 7, held);
            const relay = await signer('falcon512-rotating', 42, 13, held === 0n ? 1n : 0n);
            const { address } = owner.account;
            const { chain, signed, estimated } = harness(address, relay.account.address);
            const stake = { hotkey: relay.account.address, netuid: 1, amount_staked: 1_000_000n };
            const call = chain.buildCall('SubtensorModule', 'add_stake', stake);
            const send = [network.rpcEndpoint, address, call, owner.adapter, network] as const;
            const expectCostOf = async (bytes: Uint8Array, quotedRao: bigint) => {
                expect(quotedRao).toBe(await feeOf(bytes));
                const { era, generation } = await read(bytes);
                // One number stands for all the later generations: a quote names no account.
                const quoted = { era, generation: generation === 0n ? 0n : 1n };
                expect(await read(estimated.at(-1)!.bytes)).toEqual(quoted);
            };

            const { payload } = await chain.getSignerPayload(call, address);
            const alone = await chain.getFeeEstimate({
                ...payload,
                authorizationProfile: profile,
            } as SignerPayloadJSON);
            await expectCostOf((await signExtrinsicOnly(...send, { time: orderTime(), era: 64 })).signedBytes, alone);

            for (const outer of [undefined, relay]) {
                const relayAddress = outer?.account.address;
                const quote = await prepareEncryptedFeeQuote(mocks.chain, network.rpcEndpoint, address, call, {
                    authorizationProfile: profile,
                    relayAddress,
                    wrapperAuthorizationProfile: 'falcon512-rotating',
                });
                const ready = vi.fn();
                await signAndSubmitEncrypted(...send, {
                    time: orderTime(),
                    relayAddress,
                    relayAdapter: outer?.adapter,
                    onCiphertextReady: ready,
                });
                await expectCostOf(signed.at(-1)!, quote.wrapperFee);
                const inner = await chain.getFeeEstimate(quote.innerPayload);
                await expectCostOf(decrypt(fromHex(ready.mock.calls[0][0])), inner);
            }
        },
    );

    it.each(rotating)('counts it for a %s account that the chain does not hold yet', async (profile) => {
        const { account } = await signer(profile);
        authorities.clear();
        const { chain, estimated } = harness(account.address);
        const call = chain.buildCall('System', 'remark', { remark: new Uint8Array(3) });
        const { payload } = await chain.getSignerPayload(call, account.address);
        await chain.getFeeEstimate({ ...payload, authorizationProfile: profile } as SignerPayloadJSON);
        expect(await read(estimated[0].bytes)).toMatchObject({ generation: 0n });
    });
});

describe('external relay preview', () => {
    it('quotes the actual service-payment batch and retains the service fee without a wallet wrapper fee', async () => {
        const owner = await signer('mldsa65-fixed');
        const { chain } = harness(owner.account.address);
        const state = { accounts: [owner.account], settings: { network }, proxyRelationships: [] };
        const ctx = {
            requireInitialized: vi.fn(),
            vault: { unlockedState: state, requireUnlockedState: () => state },
        } as unknown as ControllerContext;
        const result = await estimateStakeFee(ctx, {
            fromAddress: owner.account.address,
            hotkey: owner.account.address,
            operation: 'stake',
            netuid: 1,
            amountRao: '1000000',
            mevShield: true,
            useRelay: true,
        });
        expect(owner.resolve).not.toHaveBeenCalled();
        const call = chain.getSignerPayload.mock.calls[0][0];
        const payment = chain.buildCall('Balances', 'transfer_keep_alive', [
            TEST_RELAY.feeRecipient,
            TEST_RELAY.feeRao,
        ]);
        await signEncryptAndSubmitViaRelay(
            network.rpcEndpoint,
            owner.account.address,
            chain.flattenBatch(call, payment, true),
            owner.adapter,
            network,
            orderTime(),
        );
        const inner = decrypt(fromHex(mocks.relay.mock.calls[0][1]));
        expect(result.estimatedFeeRao).toBe(String(await feeOf(inner)));
        expect(result.estimatedWrapperFeeRao).toBeUndefined();
        const fees: StakingFeeContext = {
            operation: 'stake',
            innerFeeRao: result.estimatedFeeRao,
            wrapperFeeRao: result.estimatedWrapperFeeRao,
            mevShield: true,
            relayEnabled: true,
            relayMode: 'external',
            compensateRelayFee: false,
            viaProxy: false,
            proxyDelay: 0,
            realPaysFee: false,
            stakingAccountAddress: owner.account.address,
            executionSignerAddress: owner.account.address,
        };
        expect(computeFeeReserveAllocation(fees)[owner.account.address]).toBe(
            BigInt(result.estimatedFeeRao) + BigInt(TEST_RELAY.feeRao),
        );
        expect(buildStakingFeeLineDescriptors(fees)).toContainEqual({
            kind: 'external_relay',
            amountRao: TEST_RELAY.feeRao,
            paidByAddress: owner.account.address,
        });
    });
});

describe('proxy staking fee preview', () => {
    it('keeps proxy(batch(call)) inside MEV and never compensates a personal relay for proxy staking', async () => {
        const owner = await signer('mldsa65-rotating');
        const relay = await signer('falcon512-fixed', 42, 13);
        const { chain, signed, estimated } = harness(owner.account.address, relay.account.address);
        const real = encodeAddress(new Uint8Array(32).fill(5));
        const state = {
            accounts: [owner.account, relay.account],
            settings: { network },
            proxyRelationships: [
                {
                    id: 'route',
                    kind: 'proxy',
                    realAddress: real,
                    delegateAddress: owner.account.address,
                    proxyType: 'Any',
                    delay: 0,
                    createdAt: '',
                    realPaysFee: false,
                },
            ],
        };
        const ctx = {
            requireInitialized: vi.fn(),
            vault: { unlockedState: state, requireUnlockedState: () => state },
        } as unknown as ControllerContext;
        const result = await estimateStakeFee(ctx, {
            fromAddress: owner.account.address,
            selectedExecutionRouteId: 'route',
            operation: 'unstake',
            amountRao: '3000',
            netuid: 1,
            batchEntries: [
                { hotkey: real, amountRao: '1000' },
                { hotkey: relay.account.address, amountRao: '2000' },
            ],
            mevShield: true,
            useRelay: true,
            relayAddress: relay.account.address,
            compensateRelayFee: true,
        });
        expect(owner.resolve).not.toHaveBeenCalled();
        expect(relay.resolve).not.toHaveBeenCalled();
        const innerEstimate = estimated.at(-1)!;
        const decoded = decodeCallRecursive(parsed, innerEstimate.payload.method);
        expect(decoded.methodName).toBe('proxy');
        expect(decoded.innerCalls?.map((call) => call.methodName)).toEqual(['batch_all']);
        expect(decoded.innerCalls?.[0]?.innerCalls?.map((call) => call.methodName)).toEqual([
            'remove_stake_full_limit',
            'remove_stake_full_limit',
        ]);
        const ready = vi.fn();
        await signAndSubmitEncrypted(
            network.rpcEndpoint,
            owner.account.address,
            chain.getSignerPayload.mock.calls[0][0],
            owner.adapter,
            network,
            {
                time: orderTime(),
                relayAddress: relay.account.address,
                relayAdapter: relay.adapter,
                onCiphertextReady: ready,
            },
        );
        const actualInner = decrypt(fromHex(ready.mock.calls[0][0]));
        expect(toHex(decodeExtrinsic(actualInner).callData)).toBe(innerEstimate.payload.method);
        expect(result.estimatedFeeRao).toBe(String(await feeOf(actualInner)));
        expect(result.estimatedWrapperFeeRao).toBe(String(await feeOf(signed[0])));
    });
});
