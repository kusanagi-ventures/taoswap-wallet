import runtimeProvenance from '../../../../src/background/signing/__fixtures__/runtime-487.provenance.json';
import sdkProvenance from '../../../../src/platform/subtensor-crypto/generated/provenance.json';
import { parseMetadataHex } from '../../../../src/background/chain/metadata';
import { assertAnnouncedCallReady } from '../../../../src/background/controller/announcements';
import type { PendingAnnouncement } from '../../../../src/shared/types';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { blake2AsHex, encodeAddress } from '@polkadot/util-crypto';
import { fromHex, toHex } from '@polkadot-api/utils';
import { ChainHarness } from '../fixtures/chain';
import { getChainHandle, invalidateChainHandle, type ChainHandle } from '../../../../src/background/chain';
import { closeTransport } from '../../../../src/background/chain/transport';
import { readCryptoAuthority, prepareCryptoContext } from '../../../../src/background/signing/authority';
import { SoftwareSignerAdapter } from '../../../../src/background/signing/software';
import { DevSignerAdapter } from '../../../../src/background/signing/dev';
import { signAndSendExtrinsic, signAndSubmitEncrypted } from '../../../../src/background/signing/engine-papi';
import { OrderTime } from '../../../../src/background/signing/order-time';
import {
    buildRecipientRegistrationCall,
    readRecipientRegistration,
} from '../../../../src/background/chain/recipient-registration';
import { decodeExtrinsicSigner } from '../../../../src/background/chain/authorization';
import {
    verifyInnerTransaction,
    scanRecentBlocks,
    waitAndVerifyInnerTransaction,
} from '../../../../src/background/mev-verify';
import {
    CRYPTO_PROFILES,
    loadCryptoSdk,
    withCryptoKey,
    readCryptoIdentity,
    type CryptoProfile,
} from '../../../../src/platform/subtensor-crypto';
import type { NetworkConfig, VaultAccount } from '../../../../src/shared/types';
import type { SignerAdapter } from '../../../../src/background/signing/types';

import {
    prepareTransferQuote,
    prepareRecoveredTransferQuote,
    assertTransferQuote,
} from '../../../../src/background/controller/extrinsic';
import type { ControllerContext } from '../../../../src/background/controller/context';
import { signableMessageBytes } from '../../../../src/shared/codec';
import {
    buildProxyCallDataOrAnnounce,
    estimateCreatePureProxyFee,
    parsePureCreatedEvent,
} from '../../../../src/background/proxy-chain';
import { buildAsMultiExtrinsic, getOtherSignatories } from '../../../../src/background/multisig-service';
import { deriveMultisigAddress } from '../../../../src/domain/vault';

const EXPECTED_RUNTIME_SHA256 = runtimeProvenance.runtimeCodeSha256;
const endpoint = process.env.E2E_LOCALNET_WS;
const receiptPath = process.env.E2E_CRYPTO_RECEIPTS;
const profiles = Object.keys(CRYPTO_PROFILES) as CryptoProfile[];
let chain: ChainHandle;
let harness: ChainHarness;
let network: NetworkConfig;
let alice: string;
const receipts: unknown[] = [];
const accounts = new Map<CryptoProfile, { account: VaultAccount; receiving: string }>();
const serialize = (value: unknown) =>
    JSON.stringify(value, (_key, item) => (typeof item === 'bigint' ? item.toString() : item), 2);
function record(value: unknown) {
    receipts.push(value);
    writeFileSync(receiptPath!, serialize({ runtimeSha256: EXPECTED_RUNTIME_SHA256, network, receipts }) + '\n');
}
function adapter(account: VaultAccount) {
    return new SoftwareSignerAdapter(account, undefined, undefined, (selected, mode, offset) =>
        prepareCryptoContext(account, selected, () => {}, mode, offset),
    );
}
async function balance(address: string) {
    const hash = (await chain.request('chain_getFinalizedHead', [])) as string;
    return (await chain.getStorage('System', 'Account', [address], hash)) as {
        nonce: number;
        data: { free: bigint; reserved: bigint; frozen: bigint };
    };
}
async function send(label: string, signer: string, call: Uint8Array, signing: SignerAdapter) {
    const phases: unknown[] = [];
    const progress = async (phase: unknown) => {
        phases.push(phase);
    };
    const time = new OrderTime();
    const result = await signAndSendExtrinsic(endpoint!, signer, call, signing, network, progress, { time });
    expect(result.blockHash).toBeTruthy();
    await harness.waitForFinalizedBlockHash(result.blockHash!);
    const verified = await verifyInnerTransaction(chain, result.blockHash!, result.txHash, true);
    expect(verified.dispatchOutcome).toBe('success');
    const block = (await chain.request('chain_getBlock', [result.blockHash])) as { block: { extrinsics: string[] } };
    const index = block.block.extrinsics.findIndex((bytes) => blake2AsHex(bytes, 256) === result.txHash);
    expect(index).toBeGreaterThanOrEqual(0);
    expect(result.events?.every((event) => event.phase?.asApplyExtrinsic === index)).toBe(true);
    record({
        label,
        signer,
        ...result,
        extrinsicIndex: index,
        decodedSigner: verified.signer ? await decodeExtrinsicSigner(verified.signer) : undefined,
        phases,
    });
    return result;
}

beforeAll(async () => {
    if (!endpoint || !/^ws:\/\/127\.0\.0\.1:1994[456]$/.test(endpoint))
        throw new Error('Explicit owned RPC19944/19945/19946 required.');
    if (!receiptPath) throw new Error('E2E_CRYPTO_RECEIPTS must name an output file.');
    const originalFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        if (input instanceof URL && input.protocol === 'file:')
            return new Response(readFileSync(fileURLToPath(input)), {
                headers: { 'Content-Type': 'application/wasm' },
            });
        return originalFetch(input, init);
    });
    await loadCryptoSdk();
    harness = new ChainHarness(endpoint);
    await harness.connect();
    expect(runtimeProvenance.sourceCommit).toBe(sdkProvenance.revision);
    const activation = await harness.enableHashedAccounts();
    chain = await getChainHandle(endpoint);
    const genesisHash = (await chain.request('chain_getBlockHash', [0])) as string;
    const finalized = (await chain.request('chain_getFinalizedHead', [])) as string;
    const code = (await chain.request('state_getStorage', ['0x3a636f6465', finalized])) as string;
    expect(createHash('sha256').update(fromHex(code)).digest('hex')).toBe(EXPECTED_RUNTIME_SHA256);
    expect(await chain.getStorage('AdminUtils', 'HashedAccountsEnabled', [], finalized)).toBe(true);
    network = {
        name: 'Owned pinned crypto',
        chainId: `owned-${sdkProvenance.revision.slice(0, 8)}`,
        rpcEndpoint: endpoint,
        genesisHash,
    };
    alice = harness.devPair('alice').address;
    record({
        label: 'provenance',
        sourceCommit: sdkProvenance.revision,
        activation,
        finalized,
        runtime: await chain.request('state_getRuntimeVersion', [finalized]),
    });
    const registrationCalls: Uint8Array[] = [];
    const fundingCalls: Uint8Array[] = [];
    const classicalSetupCalls: Uint8Array[] = [];
    const pqRegistrationCalls: Uint8Array[] = [];
    let totalDeposit = 0n;
    for (const profile of profiles) {
        const seed = randomBytes(32);
        const seedHex = toHex(seed);
        const identity = await withCryptoKey(profile, { kind: 'seed', bytes: seed }, 0n, (key) => ({
            ...readCryptoIdentity(key),
            receiving: key.receivingAddress,
        }));
        const account: VaultAccount = {
            id: profile,
            label: profile,
            createdAt: '',
            address: encodeAddress(identity.accountId, 42),
            cryptoType: profile,
            signer: { kind: 'software', recovery: { kind: 'seed', seedHex } },
        };
        accounts.set(profile, { account, receiving: identity.receiving });
        const recipient = await readRecipientRegistration(identity.receiving, network);
        expect(recipient.status).toBe(
            CRYPTO_PROFILES[profile].mode === 'rotating' ? 'registration_required' : 'not_required',
        );
        if (recipient.status === 'registration_required') {
            await expect(prepareCryptoContext(account, network, () => {}, 'payload')).rejects.toThrow('registration');
            const registrationCall = buildRecipientRegistrationCall(chain, recipient.receiver, 'register');
            registrationCalls.push(registrationCall);
            if (profile.endsWith('hashed'))
                classicalSetupCalls.push(
                    chain.buildBatchAll([
                        registrationCall,
                        chain.buildCall('Balances', 'transfer_allow_death', {
                            dest: account.address,
                            value: 100_000_000_000n,
                        }),
                    ]),
                );
            else pqRegistrationCalls.push(registrationCall);
            totalDeposit += BigInt(
                chain.getConstant(
                    'HashedAccounts',
                    profile.endsWith('hashed') ? 'RegistrationDeposit' : 'MlDsaRegistrationDeposit',
                ) as bigint,
            );
        }
        if (!profile.endsWith('hashed'))
            fundingCalls.push(
                chain.buildCall('Balances', 'transfer_allow_death', { dest: account.address, value: 100_000_000_000n }),
            );
    }
    const before = await balance(alice);
    for (const call of classicalSetupCalls)
        await send('setup:classical-register-and-fund', alice, call, new DevSignerAdapter('alice'));
    await send(
        'setup:pq-register-and-fund',
        alice,
        chain.buildBatchAll([...pqRegistrationCalls, ...fundingCalls]),
        new DevSignerAdapter('alice'),
    );
    const after = await balance(alice);
    expect(after.data.reserved - before.data.reserved).toBe(totalDeposit);
    await send(
        'setup:idempotent-registration-five',
        alice,
        chain.buildBatchAll(registrationCalls),
        new DevSignerAdapter('alice'),
    );
    expect((await balance(alice)).data.reserved).toBe(after.data.reserved);
    record({ label: 'setup:registration-reserves', totalDeposit, before, after });
    for (const [profile, { account, receiving }] of accounts) {
        expect((await readRecipientRegistration(receiving, network)).status).toBe(
            CRYPTO_PROFILES[profile].mode === 'rotating' ? 'registered' : 'not_required',
        );
        await expect(prepareCryptoContext(account, network, () => {}, 'raw')).rejects.toThrow();
    }
});
afterAll(async () => {
    await harness?.disconnect();
    closeTransport();
    invalidateChainHandle();
    vi.unstubAllGlobals();
});

describe('pinned runtime canonical crypto acceptance', () => {
    it.concurrent.each(profiles)('%s signs actual finalized transfers twice', async (profile) => {
        const { account, receiving } = accounts.get(profile)!;
        const rotating = CRYPTO_PROFILES[profile].mode === 'rotating';
        const receiverAddress = encodeAddress(
            createHash('sha256').update(`acceptance-receiver:${account.address}`).digest(),
            42,
        );
        for (let iteration = 0; iteration < 2; iteration++) {
            const before = await balance(receiverAddress);
            const authorityBefore = await readCryptoAuthority(account.address, profile, network);
            expect(authorityBefore.generation).toBe(rotating ? BigInt(iteration) : 0n);
            const value = 1_000_000n;
            await send(
                `${profile}:transfer:${iteration}`,
                account.address,
                chain.buildCall('Balances', 'transfer_allow_death', { dest: receiverAddress, value }),
                adapter(account),
            );
            const after = await balance(receiverAddress);
            const authorityAfter = await readCryptoAuthority(account.address, profile, network);
            expect(after.data.free - before.data.free).toBe(value);
            expect(authorityAfter.nonce).toBe(authorityBefore.nonce + 1n);
            expect(authorityAfter.generation).toBe(rotating ? authorityBefore.generation + 1n : 0n);
            expect((await readRecipientRegistration(receiving, network)).status).toBe(
                rotating ? 'registered' : 'not_required',
            );
            record({
                label: `${profile}:transfer-effects:${iteration}`,
                value,
                receiverBefore: before,
                receiverAfter: after,
                generationBefore: authorityBefore.generation,
                generationAfter: authorityAfter.generation,
                nonceBefore: authorityBefore.nonce,
                nonceAfter: authorityAfter.nonce,
            });
        }
    });
    it.each(profiles)('%s enforces the current SDK message contract on finalized state', async (profile) => {
        const { account } = accounts.get(profile)!;
        const signing = adapter(account);
        const message = 'Pinned chain message authority';
        const request = { address: account.address, data: message, type: 'bytes' as const };
        const before = await readCryptoAuthority(account.address, profile, network);
        if (CRYPTO_PROFILES[profile].message === null) {
            await expect(signing.signRaw(request, network)).rejects.toThrow(
                'arbitrary message signing is not supported',
            );
            await expect(prepareCryptoContext(account, network, () => {}, 'raw')).rejects.toThrow(
                'arbitrary message signing is not supported',
            );
            const after = await readCryptoAuthority(account.address, profile, network);
            expect(after.generation).toBe(before.generation);
            expect(after.nonce).toBe(before.nonce);
            record({
                label: `${profile}:message-unsupported`,
                finalized: after.blockHash,
                nonce: after.nonce,
                generation: after.generation,
            });
            return;
        }
        expect(before.generation).toBeGreaterThan(0n);
        const result = await signing.signRaw(request, network);
        if (typeof result === 'string') throw new Error('Versioned message result required.');
        const context = await prepareCryptoContext(account, network, () => {}, 'raw');
        const sdk = await loadCryptoSdk();
        const verify = (payload: Uint8Array) =>
            sdk.verifyMessage(CRYPTO_PROFILES[profile].code, context.descriptor, payload, fromHex(result.signature));
        expect(verify(signableMessageBytes(message))).toBe(true);
        expect(verify(signableMessageBytes('different message'))).toBe(false);
        expect(result.genesisHash).toBe(network.genesisHash);
        expect(result.signatureFormat).toBe('subtensor-hashed-message-v1');
        record({
            label: `${profile}:message`,
            finalized: before.blockHash,
            generation: context.generation,
            signatureFormat: result.signatureFormat,
        });
    });

    it('executes registered rotating and fixed actual signers through proxy, pure and multisig routes', async () => {
        const rotating = accounts.get('falcon512-rotating')!.account;
        const fixed = accounts.get('mldsa65-fixed')!.account;
        const bob = harness.devPair('bob').address;
        const value = 1_000_000n;
        const transfer = chain.buildCall('Balances', 'transfer_allow_death', { dest: bob, value });
        await send(
            'proxy:authorize-rotating',
            alice,
            chain.buildCall('Proxy', 'add_proxy', { delegate: rotating.address, proxy_type: 'Any', delay: 0 }),
            new DevSignerAdapter('alice'),
        );
        let before = await balance(bob);
        await send(
            'proxy:rotating-actual-signer',
            rotating.address,
            buildProxyCallDataOrAnnounce(chain, transfer, alice, 'Any', 0).tx,
            adapter(rotating),
        );
        expect((await balance(bob)).data.free - before.data.free).toBe(value);
        const quote = await estimateCreatePureProxyFee(
            endpoint!,
            rotating.address,
            'Any',
            0,
            false,
            'falcon512-rotating',
        );
        expect(quote.pureCreationQuote.protected).toBe(true);
        const reservesBefore = await balance(rotating.address);
        const created = await send(
            'pure:protected-create',
            rotating.address,
            fromHex(quote.pureCreationQuote.callDataHex),
            adapter(rotating),
        );
        const pure = parsePureCreatedEvent(created.events, rotating.address)!.pure;
        expect((await balance(rotating.address)).data.reserved - reservesBefore.data.reserved).toBe(
            BigInt(quote.depositRao) + BigInt(quote.pureCreationQuote.permanentDepositRao),
        );
        await send(
            'pure:fund',
            alice,
            chain.buildCall('Balances', 'transfer_allow_death', { dest: pure, value: 1_000_000_000n }),
            new DevSignerAdapter('alice'),
        );
        before = await balance(bob);
        await send(
            'pure:rotating-controller',
            rotating.address,
            buildProxyCallDataOrAnnounce(chain, transfer, pure, 'Any', 0).tx,
            adapter(rotating),
        );
        expect((await balance(bob)).data.free - before.data.free).toBe(value);
        // A recognized nested failure must never become an outer-Ok success.
        const impossible = chain.buildCall('Balances', 'transfer_allow_death', {
            dest: bob,
            value: 1_000_000_000_000_000_000n,
        });
        before = await balance(bob);
        await expect(
            signAndSendExtrinsic(
                endpoint!,
                rotating.address,
                buildProxyCallDataOrAnnounce(chain, impossible, pure, 'Any', 0).tx,
                adapter(rotating),
                network,
                undefined,
                { time: new OrderTime() },
            ),
        ).rejects.toMatchObject({ dispatchOutcome: 'failure' });
        expect((await balance(bob)).data.free).toBe(before.data.free);
        const signatories = [rotating.address, fixed.address];
        const multisig = deriveMultisigAddress(signatories, 2);
        await send(
            'multisig:fund',
            alice,
            chain.buildCall('Balances', 'transfer_allow_death', { dest: multisig, value: 1_000_000_000n }),
            new DevSignerAdapter('alice'),
        );
        const hash = blake2AsHex(transfer, 256);
        const depositBefore = await balance(rotating.address);
        before = await balance(bob);
        await send(
            'multisig:first-rotating',
            rotating.address,
            buildAsMultiExtrinsic(chain, 2, signatories, rotating.address, transfer),
            adapter(rotating),
        );
        expect((await balance(bob)).data.free).toBe(before.data.free);
        const operation = (await chain.getStorage('Multisig', 'Multisigs', [multisig, hash])) as {
            when: { height: number; index: number };
            deposit: bigint;
        };
        expect((await balance(rotating.address)).data.reserved - depositBefore.data.reserved).toBe(operation.deposit);
        const { payload } = await chain.getSignerPayload(transfer, multisig);
        const weight = (await chain.getPaymentInfo(payload)).weight;
        await send(
            'multisig:final-fixed',
            fixed.address,
            buildAsMultiExtrinsic(chain, 2, signatories, fixed.address, transfer, {
                timepoint: operation.when,
                maxWeight: weight,
            }),
            adapter(fixed),
        );
        expect((await balance(bob)).data.free - before.data.free).toBe(value);
        expect(await chain.getStorage('Multisig', 'Multisigs', [multisig, hash])).toBeUndefined();
        expect((await balance(rotating.address)).data.reserved).toBe(depositBefore.data.reserved);
        await send(
            'multisig:first-fixed-for-cancel',
            fixed.address,
            buildAsMultiExtrinsic(chain, 2, signatories, fixed.address, transfer),
            adapter(fixed),
        );
        const cancel = (await chain.getStorage('Multisig', 'Multisigs', [multisig, hash])) as {
            when: { height: number; index: number };
        };
        await send(
            'multisig:cancel-fixed',
            fixed.address,
            chain.buildCall('Multisig', 'cancel_as_multi', {
                threshold: 2,
                other_signatories: getOtherSignatories(signatories, fixed.address),
                timepoint: cancel.when,
                call_hash: hash,
            }),
            adapter(fixed),
        );
        expect(await chain.getStorage('Multisig', 'Multisigs', [multisig, hash])).toBeUndefined();
    });

    it('finalizes actual same and separate signer MEV inner transfers', async () => {
        const inner = accounts.get('ed25519-hashed')!.account;
        const wrapper = accounts.get('falcon512-fixed')!.account;
        const bob = harness.devPair('bob').address;
        for (const separate of [false, true]) {
            const before = await balance(bob);
            const authorityBefore = await readCryptoAuthority(inner.address, 'ed25519-hashed', network);
            const result = await signAndSubmitEncrypted(
                endpoint!,
                inner.address,
                chain.buildCall('Balances', 'transfer_allow_death', { dest: bob, value: 1_000_000n }),
                adapter(inner),
                network,
                {
                    time: new OrderTime(),
                    ...(separate ? { relayAdapter: adapter(wrapper), relayAddress: wrapper.address } : {}),
                },
                async (phase) => {
                    if (phase.phase === 'submitting_encrypted') {
                        record({
                            label: `mev:${separate ? 'separate' : 'same'}:submission`,
                            ...phase,
                            bestHeader: await chain.request('chain_getHeader', []),
                        });
                    }
                },
            );
            let verified = await scanRecentBlocks(chain, result.innerTxHash);
            if (!verified.found) verified = await waitAndVerifyInnerTransaction(chain, result.innerTxHash);
            expect(verified.blockHash).toBeTruthy();
            await harness.waitForFinalizedBlockHash(verified.blockHash!);
            verified = await verifyInnerTransaction(chain, verified.blockHash!, result.innerTxHash, true);
            expect(verified.dispatchOutcome).toBe('success');
            expect((await balance(bob)).data.free - before.data.free).toBe(1_000_000n);
            const after = await readCryptoAuthority(inner.address, 'ed25519-hashed', network);
            expect(after.generation - authorityBefore.generation).toBe(separate ? 1n : 2n);
            record({
                label: `mev:${separate ? 'separate' : 'same'}`,
                ...result,
                inner: verified,
                generationBefore: authorityBefore.generation,
                generationAfter: after.generation,
            });
        }
    });

    it('delivers to classical hashed, rotating PQ and fixed recipients through legacy route families', async () => {
        const bob = harness.devPair('bob').address;
        const charlie = harness.devPair('charlie').address;
        const value = 1_000_000n;
        const advancing = accounts.get('mldsa65-rotating')!.account;
        const generationBefore = (await readCryptoAuthority(advancing.address, 'mldsa65-rotating', network)).generation;
        await send(
            'receiving:advance-recipient',
            advancing.address,
            chain.buildCall('System', 'remark', { remark: new Uint8Array() }),
            adapter(advancing),
        );
        expect((await readCryptoAuthority(advancing.address, 'mldsa65-rotating', network)).generation).toBe(
            generationBefore + 1n,
        );
        const recipientCall = async (profile: CryptoProfile) => {
            const { account, receiving } = accounts.get(profile)!;
            const read = await readRecipientRegistration(receiving, network);
            const transfer = chain.buildCall('Balances', 'transfer_keep_alive', { dest: account.address, value });
            return read.status === 'registered'
                ? chain.buildBatchAll([
                      buildRecipientRegistrationCall(chain, read.receiver, 'check_registered'),
                      transfer,
                  ])
                : transfer;
        };
        const assertDelivery = async (
            label: string,
            profile: CryptoProfile,
            call: Uint8Array,
            signer = alice,
            signing: SignerAdapter = new DevSignerAdapter('alice'),
        ) => {
            const { account } = accounts.get(profile)!;
            const before = await balance(account.address);
            await send(label, signer, call, signing);
            const after = await balance(account.address);
            expect(after.data.free - before.data.free).toBe(value);
            record({ label: `${label}:effects`, profile, recipient: account.address, before, after });
        };
        // Owned localnet state survives reruns. Reuse only the exact finalized prerequisite;
        // never clear other proxy relationships or suppress a failed transfer.
        const ensureReceivingProxy = async (owner: 'bob' | 'charlie', delay: number, label: string) => {
            const real = harness.devPair(owner).address;
            const finalized = (await chain.request('chain_getFinalizedHead', [])) as string;
            const [relationships] = (await chain.getStorage('Proxy', 'Proxies', [real], finalized)) as [
                Array<{ delegate: string; proxy_type: { type: string }; delay: number }>,
                bigint,
            ];
            const existing = relationships.find(
                (item) => item.delegate === alice && item.proxy_type.type === 'Any' && item.delay === delay,
            );
            if (existing) {
                record({ label: `${label}:reused`, finalized, real, relationship: existing });
                return;
            }
            await send(
                label,
                real,
                chain.buildCall('Proxy', 'add_proxy', { delegate: alice, proxy_type: 'Any', delay }),
                new DevSignerAdapter(owner),
            );
        };
        await assertDelivery('receiving:direct', 'sr25519-hashed', await recipientCall('sr25519-hashed'));
        await ensureReceivingProxy('bob', 0, 'receiving:proxy-setup');
        await assertDelivery(
            'receiving:proxy',
            'mldsa65-rotating',
            buildProxyCallDataOrAnnounce(chain, await recipientCall('mldsa65-rotating'), bob, 'Any', 0).tx,
        );
        const quote = await estimateCreatePureProxyFee(endpoint!, alice, 'Any', 0);
        expect(quote.pureCreationQuote.protected).toBe(false);
        const created = await send(
            'receiving:pure-create',
            alice,
            fromHex(quote.pureCreationQuote.callDataHex),
            new DevSignerAdapter('alice'),
        );
        const pure = parsePureCreatedEvent(created.events, alice)!.pure;
        await send(
            'receiving:pure-fund',
            alice,
            chain.buildCall('Balances', 'transfer_allow_death', { dest: pure, value: 1_000_000_000n }),
            new DevSignerAdapter('alice'),
        );
        await assertDelivery(
            'receiving:pure',
            'falcon512-fixed',
            buildProxyCallDataOrAnnounce(chain, await recipientCall('falcon512-fixed'), pure, 'Any', 0).tx,
        );
        await ensureReceivingProxy('charlie', 1, 'receiving:delayed-setup');
        const delayedCall = await recipientCall('ed25519-hashed');
        const announced = await send(
            'receiving:announce',
            alice,
            buildProxyCallDataOrAnnounce(chain, delayedCall, charlie, 'Any', 1).tx,
            new DevSignerAdapter('alice'),
        );
        await harness.waitForFinalizedBlock(Number(announced.blockNumber) + 1);
        await assertDelivery(
            'receiving:delayed-execute',
            'ed25519-hashed',
            chain.buildCall('Proxy', 'proxy_announced', {
                delegate: alice,
                real: charlie,
                force_proxy_type: 'Any',
                call: delayedCall,
            }),
        );
        const batch = await recipientCall('falcon1024-rotating');
        const signatories = [alice, bob];
        const multisig = deriveMultisigAddress(signatories, 2);
        await send(
            'receiving:multisig-fund',
            alice,
            chain.buildCall('Balances', 'transfer_allow_death', { dest: multisig, value: 1_000_000_000n }),
            new DevSignerAdapter('alice'),
        );
        await send(
            'receiving:multisig-first',
            alice,
            buildAsMultiExtrinsic(chain, 2, signatories, alice, batch),
            new DevSignerAdapter('alice'),
        );
        const operation = (await chain.getStorage('Multisig', 'Multisigs', [multisig, blake2AsHex(batch, 256)])) as {
            when: { height: number; index: number };
        };
        const { payload } = await chain.getSignerPayload(batch, multisig);
        await assertDelivery(
            'receiving:multisig-final',
            'falcon1024-rotating',
            buildAsMultiExtrinsic(chain, 2, signatories, bob, batch, {
                timepoint: operation.when,
                maxWeight: (await chain.getPaymentInfo(payload)).weight,
            }),
            bob,
            new DevSignerAdapter('bob'),
        );
    });

    it('blocks a pre-boundary announcement while the real chain permits cancellation and refunds its reserve', async () => {
        const real = harness.devPair('ferdie').address;
        const delegate = harness.devPair('eve').address;
        await send(
            'boundary:delegate',
            real,
            chain.buildCall('Proxy', 'add_proxy', { delegate, proxy_type: 'Any', delay: 1 }),
            new DevSignerAdapter('ferdie'),
        );
        const call = chain.buildCall('System', 'remark', { remark: new Uint8Array([41]) });
        const callHash = blake2AsHex(call, 256);
        const before = await balance(delegate);
        const announced = await send(
            'boundary:announce',
            delegate,
            chain.buildCall('Proxy', 'announce', { real, call_hash: callHash }),
            new DevSignerAdapter('eve'),
        );
        const height = Number(announced.blockNumber);
        await harness.waitForFinalizedBlock(height + 1);
        const ann: PendingAnnouncement = {
            id: 'boundary',
            realAddress: real,
            delegateAddress: delegate,
            callHash,
            callDataHex: toHex(call),
            description: 'Fixture remark',
            announcedAtBlock: height,
            delay: 1,
            proxyType: 'Any',
            status: 'ready',
            createdAt: new Date().toISOString(),
        };
        await expect(assertAnnouncedCallReady(chain, ann, network)).resolves.toBeUndefined();
        const reserved = await balance(delegate);
        const deposit = reserved.data.reserved - before.data.reserved;
        expect(deposit).toBeGreaterThan(0n);
        const finalized = (await chain.request('chain_getFinalizedHead', [])) as string;
        const metadata = parseMetadataHex(await chain.getMetadataAtBlock(finalized));
        const boundary = metadata.builder.buildStorage('Proxy', 'AnnouncementValidFrom');
        // Controlled local upgrade-state fixture: the real pallet enforces this exact boundary.
        await send(
            'boundary:install-upgrade-state',
            alice,
            chain.buildCall('Sudo', 'sudo', {
                call: chain.buildCall('System', 'set_storage', {
                    items: [[fromHex(boundary.keys.enc()), boundary.value.enc(height + 1)]],
                }),
            }),
            new DevSignerAdapter('alice'),
        );
        await expect(assertAnnouncedCallReady(chain, ann, network)).rejects.toThrow('announcement.invalidated');
        const stored = (await chain.getStorage(
            'Proxy',
            'Announcements',
            [delegate],
            (await chain.request('chain_getFinalizedHead', [])) as string,
        )) as [Array<{ call_hash: string }>, bigint];
        expect(stored[0].map((entry) => entry.call_hash)).toContain(callHash);
        expect(stored[1]).toBe(deposit);
        const failedExecution = signAndSendExtrinsic(
            endpoint!,
            delegate,
            chain.buildCall('Proxy', 'proxy_announced', { delegate, real, force_proxy_type: 'Any', call }),
            new DevSignerAdapter('eve'),
            network,
            undefined,
            { time: new OrderTime() },
        );
        await expect(failedExecution).rejects.toThrow('Unannounced');
        const failure = await failedExecution.catch((error: unknown) => error);
        expect(failure).toMatchObject({
            dispatchOutcome: 'failure',
            blockHash: expect.any(String),
            txHash: expect.any(String),
        });
        const failedReceipt = failure as { blockHash: string; txHash: string };
        await harness.waitForFinalizedBlockHash(failedReceipt.blockHash);
        const verifiedFailure = await verifyInnerTransaction(
            chain,
            failedReceipt.blockHash,
            failedReceipt.txHash,
            true,
        );
        expect(verifiedFailure.dispatchOutcome).toBe('failure');
        record({ label: 'boundary:execution-rejected', ...failedReceipt, verified: verifiedFailure });
        await send(
            'boundary:cancel',
            delegate,
            chain.buildCall('Proxy', 'remove_announcement', { real, call_hash: callHash }),
            new DevSignerAdapter('eve'),
        );
        const after = await balance(delegate);
        const remaining = (await chain.getStorage(
            'Proxy',
            'Announcements',
            [delegate],
            (await chain.request('chain_getFinalizedHead', [])) as string,
        )) as [Array<{ call_hash: string }>, bigint];
        expect(remaining[0].some((entry) => entry.call_hash === callHash)).toBe(false);
        expect(after.data.reserved).toBe(before.data.reserved);
        record({
            label: 'boundary:reserve-recovered',
            height,
            validFrom: height + 1,
            deposit,
            reservedBefore: before.data.reserved,
            reservedAfter: after.data.reserved,
        });
    });

    it('uses live MAX quotes with first registration reserve, changed state and immutable recovered calls', async () => {
        // Fresh development sender isolates MAX from shared Alice funding and avoids spending unrelated test reserves.
        const sender = accounts.get('falcon1024-fixed')!.account;
        const recipient = await withCryptoKey(
            'ed25519-hashed',
            { kind: 'seed', bytes: randomBytes(32) },
            0n,
            (key) => ({ address: encodeAddress(key.accountId, 42), receiving: key.receivingAddress }),
        );
        const state = {
            accounts: [sender],
            settings: { network },
            proxyRelationships: [],
            multisigCallDataCache: {},
            announcementCallDataCache: {},
        };
        const session = {},
            encrypted = {};
        const ctx = {
            requireInitialized: () => {},
            vault: {
                requireUnlockedState: () => state,
                unlockedState: state,
                requireUnlockSession: () => session,
                unlockSession: session,
                requireVault: () => encrypted,
                encryptedVault: encrypted,
                signingSessionRevision: 0,
            },
        } as unknown as ControllerContext;
        const input = { fromAddress: sender.address, toAddress: recipient.receiving, amountRao: '1', isMaxSend: true };
        const quote = await prepareTransferQuote(ctx, input);
        expect(quote.recipientStatus).toBe('registration_required');
        expect(BigInt(quote.registrationDepositRao)).toBeGreaterThan(0n);
        expect(quote.feePayer).toBe(sender.address);
        expect(quote.registrationSponsor).toBe(sender.address);
        await send(
            'max:change-sender-balance',
            alice,
            chain.buildCall('Balances', 'transfer_allow_death', { dest: sender.address, value: 10_000_000n }),
            new DevSignerAdapter('alice'),
        );
        const changed = await prepareTransferQuote(ctx, input);
        expect(() => assertTransferQuote(changed, quote)).toThrow();
        const receiverBefore = await balance(recipient.address);
        const senderBefore = await balance(sender.address);
        const first = await send(
            'max:first-register-and-transfer',
            sender.address,
            fromHex(changed.callDataHex),
            adapter(sender),
        );
        const senderAfter = await balance(sender.address);
        const receiverAfter = await balance(recipient.address);
        const eventAmount = (method: string) =>
            (first.events ?? [])
                .filter(
                    ({ event }) =>
                        event.section === 'balances' && event.method === method && event.data.who === sender.address,
                )
                .reduce((total, { event }) => total + BigInt(String(event.data.amount)), 0n);
        const withdrawn = eventAmount('Withdraw');
        const refund = eventAmount('Deposit');
        const retained = BigInt(changed.retainedBalanceRao!);
        const deposit = BigInt(changed.registrationDepositRao);
        // transfer_all spends the reducible balance after fee withdrawal; the surviving
        // reserved payer receives any post-dispatch refund only after that transfer.
        const transferred = senderBefore.data.free - withdrawn - deposit - retained;
        record({
            label: 'max:first-accounting',
            quote: changed,
            senderBefore,
            senderAfter,
            receiverBefore,
            receiverAfter,
            withdrawn,
            refund,
            transferred,
        });
        expect(senderAfter.data.reserved - senderBefore.data.reserved).toBe(deposit);
        expect(senderAfter.data.free).toBe(retained + refund);
        expect(receiverAfter.data.free - receiverBefore.data.free).toBe(transferred);
        const transfers = first.events!.filter(
            ({ event }) => event.section === 'balances' && event.method === 'Transfer',
        );
        expect(transfers).toHaveLength(1);
        expect(transfers[0].event.data).toMatchObject({
            from: sender.address,
            to: recipient.address,
            amount: transferred,
        });
        const fee = first.events!.find(
            ({ event }) => event.section === 'transactionPayment' && event.method === 'TransactionFeePaid',
        )!;
        expect(BigInt(String(fee.event.data.actual_fee))).toBe(withdrawn - refund);
        expect((await readRecipientRegistration(recipient.receiving, network)).status).toBe('registered');
        await send(
            'max:refill',
            alice,
            chain.buildCall('Balances', 'transfer_allow_death', { dest: sender.address, value: 1_000_000_000n }),
            new DevSignerAdapter('alice'),
        );
        const repeat = await prepareTransferQuote(ctx, input);
        expect(repeat.registrationDepositRao).toBe('0');
        const recovered = await prepareRecoveredTransferQuote(
            ctx,
            sender.address,
            sender.address,
            repeat.innerCallHex,
            repeat.callDataHex,
        );
        expect(recovered?.innerCallHash).toBe(repeat.innerCallHash);
        expect(recovered?.callDataHex).toBe(repeat.callDataHex);
        expect(() => assertTransferQuote({ ...repeat, innerCallHash: `0x${'00'.repeat(32)}` }, repeat)).toThrow();
        const repeatSenderBefore = await balance(sender.address);
        const repeatReceiverBefore = await balance(recipient.address);
        const repeated = await send('max:repeat', sender.address, fromHex(repeat.callDataHex), adapter(sender));
        const repeatSenderAfter = await balance(sender.address);
        const repeatReceiverAfter = await balance(recipient.address);
        const repeatWithdraw = repeated.events!.find(
            ({ event }) => event.section === 'balances' && event.method === 'Withdraw',
        )!;
        const repeatRefund = repeated.events!.find(
            ({ event }) =>
                event.section === 'balances' && event.method === 'Deposit' && event.data.who === sender.address,
        );
        const repeatRetained = BigInt(repeat.retainedBalanceRao!);
        const repeatTransferred =
            repeatSenderBefore.data.free - BigInt(String(repeatWithdraw.event.data.amount)) - repeatRetained;
        record({
            label: 'max:effects',
            quote: changed,
            senderAfter,
            receiverBefore,
            receiverAfter,
            repeat,
            repeatSenderBefore,
            repeatSenderAfter,
            repeatReceiverBefore,
            repeatReceiverAfter,
        });
        expect(repeatSenderAfter.data.reserved).toBe(senderAfter.data.reserved);
        expect(repeatSenderAfter.data.free).toBe(repeatRetained + BigInt(String(repeatRefund?.event.data.amount ?? 0)));
        expect(repeatReceiverAfter.data.free - repeatReceiverBefore.data.free).toBe(repeatTransferred);
        expect(
            repeated
                .events!.filter(({ event }) => event.section === 'balances' && event.method === 'Transfer')
                .map(({ event }) => event.data),
        ).toEqual([
            expect.objectContaining({ from: sender.address, to: recipient.address, amount: repeatTransferred }),
        ]);
    });
});
