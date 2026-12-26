import runtimeProvenance from '../../../../src/background/signing/__fixtures__/runtime-487.provenance.json';
import sdkProvenance from '../../../../src/platform/subtensor-crypto/generated/provenance.json';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';
import { blake2AsHex, encodeAddress } from '@polkadot/util-crypto';
import { fromHex, toHex } from '@polkadot-api/utils';
import { ChainHarness } from '../fixtures/chain';
import { getChainHandle, invalidateChainHandle } from '../../../../src/background/chain';
import { closeTransport, trackCallStart, trackCallEnd } from '../../../../src/background/chain/transport';
import {
    buildRecipientRegistrationCall,
    readRecipientRegistration,
} from '../../../../src/background/chain/recipient-registration';
import { DevSignerAdapter } from '../../../../src/background/signing/dev';
import { SoftwareSignerAdapter } from '../../../../src/background/signing/software';
import { prepareCryptoContext, readCryptoAuthority } from '../../../../src/background/signing/authority';
import { signAndSendExtrinsic, signExtrinsicOnly } from '../../../../src/background/signing/engine-papi';
import { OrderTime } from '../../../../src/background/signing/order-time';
import { verifyInnerTransaction } from '../../../../src/background/mev-verify';
import { withCryptoKey } from '../../../../src/platform/subtensor-crypto';
import type { NetworkConfig, VaultAccount } from '../../../../src/shared/types';

it('finalizes competing sponsors with one reserve and rejects pending/stale rotating authority', async () => {
    const endpoint = process.env.E2E_LOCALNET_WS;
    const output = process.env.E2E_CRYPTO_RECEIPTS;
    if (!endpoint || !/^ws:\/\/127\.0\.0\.1:1994[456]$/.test(endpoint) || !output)
        throw new Error('Explicit owned endpoint and receipt file required.');
    const originalFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) =>
        input instanceof URL && input.protocol === 'file:'
            ? new Response(readFileSync(fileURLToPath(input)), { headers: { 'Content-Type': 'application/wasm' } })
            : originalFetch(input, init),
    );
    const harness = new ChainHarness(endpoint);
    const receipts: unknown[] = [];
    const record = (value: unknown) => {
        receipts.push(value);
        writeFileSync(
            output,
            JSON.stringify(receipts, (_key, item) => (typeof item === 'bigint' ? item.toString() : item), 2) + '\n',
        );
    };
    try {
        await harness.connect();
        expect(runtimeProvenance.sourceCommit).toBe(sdkProvenance.revision);
        record({
            label: 'activation',
            sourceCommit: sdkProvenance.revision,
            activation: await harness.enableHashedAccounts(),
        });
        const chain = await getChainHandle(endpoint);
        const finalized = (await chain.request('chain_getFinalizedHead', [])) as string;
        const code = (await chain.request('state_getStorage', ['0x3a636f6465', finalized])) as string;
        expect(createHash('sha256').update(fromHex(code)).digest('hex')).toBe(runtimeProvenance.runtimeCodeSha256);
        const network: NetworkConfig = {
            name: 'Owned pinned sponsor race',
            chainId: `owned-${sdkProvenance.revision.slice(0, 8)}`,
            rpcEndpoint: endpoint,
            genesisHash: (await chain.request('chain_getBlockHash', [0])) as string,
        };
        const seed = randomBytes(32),
            seedHex = toHex(seed);
        const identity = await withCryptoKey('ed25519-hashed', { kind: 'seed', bytes: seed }, 0n, (key) => ({
            address: encodeAddress(key.accountId, 42),
            receiving: key.receivingAddress,
        }));
        const account: VaultAccount = {
            id: 'sponsor-race',
            label: 'sponsor-race',
            createdAt: '',
            address: identity.address,
            cryptoType: 'ed25519-hashed',
            signer: { kind: 'software', recovery: { kind: 'seed', seedHex } },
        };
        const read = await readRecipientRegistration(identity.receiving, network);
        if (read.status !== 'registration_required') throw new Error('Fresh registration required.');
        const call = buildRecipientRegistrationCall(chain, read.receiver, 'register');
        const sponsors = ['dave', 'eve'].map((name) => ({ name, address: harness.devPair(name).address }));
        const balance = async (address: string) =>
            chain.getStorage(
                'System',
                'Account',
                [address],
                (await chain.request('chain_getFinalizedHead', [])) as string,
            ) as Promise<{ data: { free: bigint; reserved: bigint } }>;
        const before = await Promise.all(sponsors.map((sponsor) => balance(sponsor.address)));
        const results = await Promise.all(
            sponsors.map((sponsor) =>
                signAndSendExtrinsic(
                    endpoint,
                    sponsor.address,
                    call,
                    new DevSignerAdapter(sponsor.name),
                    network,
                    undefined,
                    { time: new OrderTime() },
                ),
            ),
        );
        for (const result of results) {
            await harness.waitForFinalizedBlockHash(result.blockHash!);
            const verified = await verifyInnerTransaction(chain, result.blockHash!, result.txHash, true);
            expect(verified.dispatchOutcome).toBe('success');
            record({ label: 'sponsor-finalized', ...result, verified });
        }
        const after = await Promise.all(sponsors.map((sponsor) => balance(sponsor.address)));
        const deposit = BigInt(chain.getConstant('HashedAccounts', 'RegistrationDeposit') as bigint);
        const deltas = after.map((value, index) => value.data.reserved - before[index].data.reserved);
        expect([...deltas].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual([0n, deposit]);
        expect(
            results
                .flatMap((result) => result.events ?? [])
                .filter(({ event }) => event.section === 'hashedAccounts' && event.method === 'Registered'),
        ).toHaveLength(1);
        expect((await readRecipientRegistration(identity.receiving, network)).status).toBe('registered');
        record({ label: 'one-permanent-reserve', sponsors, before, after, deltas, deposit });
        await signAndSendExtrinsic(
            endpoint,
            sponsors[0].address,
            chain.buildCall('Balances', 'transfer_allow_death', { dest: account.address, value: 1_000_000_000n }),
            new DevSignerAdapter('dave'),
            network,
            undefined,
            { time: new OrderTime() },
        );
        const signing = () =>
            new SoftwareSignerAdapter(account, undefined, undefined, (selected, mode, offset) =>
                prepareCryptoContext(account, selected, () => {}, mode, offset),
            );
        const snapshot = await readCryptoAuthority(account.address, 'ed25519-hashed', network);
        const context = await prepareCryptoContext(account, network, () => {}, 'payload');
        const first = await signExtrinsicOnly(
            endpoint,
            account.address,
            chain.buildCall('System', 'remark', { remark: new Uint8Array() }),
            signing(),
            network,
            { time: new OrderTime() },
        );
        const stale = await signExtrinsicOnly(
            endpoint,
            account.address,
            chain.buildCall('System', 'remark', { remark: new Uint8Array([2]) }),
            signing(),
            network,
            { time: new OrderTime() },
        );
        let signalReady!: () => void;
        const ready = new Promise<void>((resolve) => {
            signalReady = resolve;
        });
        trackCallStart();
        const included = chain.submitAndWatch(first.signedBytes, (kind) => {
            if (kind === 'ready') signalReady();
        });
        await Promise.race([
            ready,
            included.then(() => {
                throw new Error('Finalized without observing pending readiness.');
            }),
        ]);
        await expect(prepareCryptoContext(account, network, () => {}, 'payload')).rejects.toThrow(
            'pending transaction',
        );
        const inclusion = await included;
        expect(inclusion.txHash).toBe(blake2AsHex(first.signedBytes, 256));
        const verified = await verifyInnerTransaction(chain, inclusion.blockHash, first.txHash, true);
        expect(verified.dispatchOutcome).toBe('success');
        await expect(context.recheck!()).rejects.toThrow();
        await expect(chain.submitExtrinsic(toHex(stale.signedBytes))).rejects.toThrow();
        const advanced = await readCryptoAuthority(account.address, 'ed25519-hashed', network);
        expect(advanced.generation).toBe(snapshot.generation + 1n);
        expect(advanced.nonce).toBe(snapshot.nonce + 1n);
        record({
            label: 'pending-and-stale-rejected',
            first: { ...inclusion, verified },
            rejectedStaleHash: stale.txHash,
            generationBefore: snapshot.generation,
            generationAfter: advanced.generation,
            nonceBefore: snapshot.nonce,
            nonceAfter: advanced.nonce,
        });
    } finally {
        trackCallEnd();
        await harness.disconnect();
        closeTransport();
        invalidateChainHandle();
        vi.unstubAllGlobals();
    }
});
