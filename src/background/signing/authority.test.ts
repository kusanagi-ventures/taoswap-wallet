import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeAddress } from '@polkadot/util-crypto';
import { u8aToHex } from '@polkadot/util';
import { metadata as metadataCodec } from '@polkadot-api/substrate-bindings';
import { fromHex } from '@polkadot-api/utils';
import {
    CRYPTO_PROFILES,
    loadCryptoSdk,
    readCryptoIdentity,
    withCryptoKey,
    decodeReceivingAddress,
    type CryptoProfile,
} from '../../platform/subtensor-crypto';
import { gunzipSync } from 'node:zlib';
import type { VaultAccount, NetworkConfig } from '../../shared/types';
import { SDK_U64_MAX } from '../../shared/constants';
import { prepareCryptoContext, readCryptoAuthority } from './authority';
import { readRecipientRegistration, readRegisteredRecipientGuard } from '../chain/recipient-registration';
const metadataHex = u8aToHex(gunzipSync(readFileSync(new URL('./__fixtures__/runtime-487.scale.gz', import.meta.url))));
const mocks = vi.hoisted(() => ({ chain: undefined as any }));
vi.mock('../chain', async (original) => ({
    ...(await original<typeof import('../chain')>()),
    getChainHandle: vi.fn(async () => mocks.chain),
}));
const network: NetworkConfig = {
    name: 'fixture',
    chainId: 'fixture',
    rpcEndpoint: 'ws://fixture.invalid',
    genesisHash: `0x${'16'.repeat(32)}`,
};
let generation = 1n;
let nonce = 4;
let pending = 4;
let enabled = true;
let record: any;
let raw: string | null;
let genesis = network.genesisHash;
let block = 10;
let specVersion = 1;
let transactionVersion = 1;
let finalizedHash = 'finalized';
let latestVersion = { specVersion: 1, transactionVersion: 1 };
beforeAll(async () => {
    vi.stubGlobal(
        'fetch',
        async (input: URL) =>
            new Response(readFileSync(fileURLToPath(input)), { headers: { 'Content-Type': 'application/wasm' } }),
    );
    await loadCryptoSdk();
});
beforeEach(() => {
    generation = 1n;
    nonce = 4;
    pending = 4;
    enabled = true;
    genesis = network.genesisHash;
    block = 10;
    specVersion = 1;
    transactionVersion = 1;
    finalizedHash = 'finalized';
    latestVersion = { specVersion: 1, transactionVersion: 1 };
    mocks.chain = {
        specVersion: 1,
        transactionVersion: 1,
        getMetadataAtBlock: vi.fn(async () => metadataHex),
        buildStorageKey: vi.fn(() => 'record-key'),
        getNonce: vi.fn(async () => pending),
        request: vi.fn(async (method: string, params: unknown[]) => {
            if (method === 'chain_getBlockHash') return genesis;
            if (method === 'chain_getFinalizedHead') return finalizedHash;
            if (method === 'chain_getHeader') return { number: block.toString() };
            if (method === 'system_accountNextIndex') return pending;
            if (method === 'state_getRuntimeVersion')
                return params[0] === finalizedHash ? { specVersion, transactionVersion } : latestVersion;
            if (method === 'state_getStorage') return raw;
            throw new Error(`Unexpected RPC ${method}`);
        }),
        getStorage: vi.fn(async (_pallet: string, entry: string) => {
            if (entry === 'HashedAccountsEnabled') return enabled;
            if (entry === 'Account') return { nonce };
            if (entry === 'Accounts' || entry === 'MlDsaAccounts')
                return record ? { ...record, generation } : undefined;
            throw new Error(`Unexpected storage ${entry}`);
        }),
    };
});
async function fixture(profile: CryptoProfile) {
    const fixed = CRYPTO_PROFILES[profile].mode === 'fixed';
    const identity = await withCryptoKey(
        profile,
        { kind: 'seed', bytes: new Uint8Array(32).fill(41) },
        fixed ? 0n : generation,
        readCryptoIdentity,
    );
    record = fixed ? undefined : { generation, commitment: identity.currentCommitment };
    raw = fixed ? null : u8aToHex(identity.descriptor);
    const account: VaultAccount = {
        id: 'owner',
        label: 'Owner',
        address: encodeAddress(identity.accountId, 42),
        cryptoType: profile,
        createdAt: '',
        signer: { kind: 'software', recovery: { kind: 'seed', seedHex: `0x${'29'.repeat(32)}` } },
    };
    return { account, identity };
}
describe('finalized authority preparation', () => {
    it.each(['rpc', 'network'] as const)('accepts identical genesis bytes with uppercase %s hex', async (uppercase) => {
        const expectedGenesis = `0x${'ab'.repeat(32)}`;
        const checkedNetwork = {
            ...network,
            genesisHash: uppercase === 'network' ? expectedGenesis.toUpperCase() : expectedGenesis,
        };
        genesis = uppercase === 'rpc' ? expectedGenesis.toUpperCase() : expectedGenesis;
        const { account } = await fixture('ed25519-hashed');
        const context = await prepareCryptoContext(account, checkedNetwork, () => {}, 'payload');
        await expect(context.recheck!()).resolves.toBeUndefined();

        const receivingAddress = await withCryptoKey(
            'ed25519-hashed',
            { kind: 'seed', bytes: new Uint8Array(32).fill(41) },
            0n,
            (key) => key.receivingAddress,
        );
        const receiver = await decodeReceivingAddress(receivingAddress);
        raw = null;
        await expect(readRecipientRegistration(receivingAddress, checkedNetwork, mocks.chain)).resolves.toMatchObject({
            status: 'registration_required',
        });
        record = { descriptor: receiver.registrationDescriptor.value };
        mocks.chain.buildCall = vi.fn((_pallet, _call, args) => new TextEncoder().encode(JSON.stringify(args)));
        await expect(
            readRegisteredRecipientGuard(mocks.chain, account.address, receiver.registrationDescriptor, checkedNetwork),
        ).resolves.toBeUndefined();

        for (const invalid of [`0x${'cd'.repeat(32)}`, null, 42]) {
            mocks.chain.request.mockImplementation(async () => invalid);
            for (const read of [
                () => readCryptoAuthority(account.address, 'ed25519-hashed', checkedNetwork),
                () => readRecipientRegistration(receivingAddress, checkedNetwork, mocks.chain),
                () =>
                    readRegisteredRecipientGuard(
                        mocks.chain,
                        account.address,
                        receiver.registrationDescriptor,
                        checkedNetwork,
                    ),
            ])
                await expect(read()).rejects.toThrow('Network mismatch');
        }
    });

    it.each(['HashedAccounts', 'AdminUtils', 'HashedAccountsEnabled', 'disabled'])(
        'rejects %s before unsupported storage access in every entry point',
        async (missing) => {
            const { account } = await fixture('ed25519-hashed');
            const receivingAddress = await withCryptoKey(
                'ed25519-hashed',
                { kind: 'seed', bytes: new Uint8Array(32).fill(41) },
                0n,
                (key) => key.receivingAddress,
            );
            const receiver = await decodeReceivingAddress(receivingAddress);
            const decoded = metadataCodec.dec(fromHex(metadataHex));
            if (decoded.metadata.tag !== 'v14' && decoded.metadata.tag !== 'v15')
                throw new Error('Unexpected fixture metadata version');
            const { pallets, lookup } = decoded.metadata.value;
            if (missing === 'HashedAccountsEnabled') {
                const admin = pallets.find((pallet) => pallet.name === 'AdminUtils')!;
                admin.storage!.items = admin.storage!.items.filter((entry) => entry.name !== missing);
            } else if (missing === 'disabled') {
                enabled = false;
            } else {
                decoded.metadata.value.pallets = pallets.filter((pallet) => pallet.name !== missing);
                const { def } = lookup.find(({ path }) => path.at(-1) === 'RuntimeCall')!;
                if (def.tag === 'variant') def.value = def.value.filter(({ name }) => name !== missing);
            }
            mocks.chain.getMetadataAtBlock.mockResolvedValue(u8aToHex(metadataCodec.enc(decoded)));
            const readers = [
                () => readCryptoAuthority(account.address, 'ed25519-hashed', network),
                () => readRecipientRegistration(receivingAddress, network, mocks.chain),
                () =>
                    readRegisteredRecipientGuard(
                        mocks.chain,
                        account.address,
                        receiver.registrationDescriptor,
                        network,
                    ),
            ];
            for (const read of readers) {
                mocks.chain.getStorage.mockClear();
                await expect(read()).rejects.toMatchObject({
                    i18nKey: `accounts:recovery.${missing === 'disabled' ? 'networkDisabled' : 'networkUnsupported'}`,
                });
                expect(mocks.chain.getStorage).toHaveBeenCalledTimes(missing === 'disabled' ? 1 : 0);
                if (missing === 'disabled')
                    expect(mocks.chain.getStorage).toHaveBeenCalledWith(
                        'AdminUtils',
                        'HashedAccountsEnabled',
                        [],
                        'finalized',
                    );
                expect(mocks.chain.getMetadataAtBlock).toHaveBeenLastCalledWith('finalized');
            }
        },
    );

    it.each(Object.keys(CRYPTO_PROFILES) as CryptoProfile[])(
        '%s checks actual recovery, activation and same-block authority',
        async (profile) => {
            const { account, identity } = await fixture(profile);
            const context = await prepareCryptoContext(account, network, () => {}, 'payload');
            expect(context.currentCommitment).toEqual(identity.currentCommitment);
            expect(context.generation).toBe(CRYPTO_PROFILES[profile].mode === 'fixed' ? 0n : 1n);
            for (const call of mocks.chain.getStorage.mock.calls) expect(call[3]).toBe('finalized');
            await expect(context.recheck!()).resolves.toBeUndefined();
            enabled = false;
            await expect(context.recheck!()).rejects.toThrow('not enabled');
        },
    );
    it('takes for a fixed account the nonce of its next order, which an earlier one may keep', async () => {
        const { account } = await fixture('falcon512-fixed');
        pending = 5;
        mocks.chain.getNonce.mockResolvedValue(4);
        const context = await prepareCryptoContext(account, network, () => {}, 'payload');
        expect([context.nonce, mocks.chain.getNonce.mock.calls]).toEqual([4n, [[account.address]]]);
    });
    it('blocks pending rotating nonces and permits ordinary fixed pending nonces', async () => {
        const rotating = await fixture('ed25519-hashed');
        pending++;
        await expect(prepareCryptoContext(rotating.account, network, () => {}, 'payload')).rejects.toThrow(
            'pending transaction',
        );
        const fixed = await fixture('falcon512-fixed');
        expect((await prepareCryptoContext(fixed.account, network, () => {}, 'payload')).nonce).toBe(5n);
    });
    it('rechecks nonce, genesis and captured session after asynchronous reads', async () => {
        const { account } = await fixture('ed25519-hashed');
        let active = true;
        const context = await prepareCryptoContext(
            account,
            network,
            () => {
                if (!active) throw new Error('locked');
            },
            'payload',
        );
        nonce++;
        pending++;
        await expect(context.recheck!()).rejects.toThrow('terms changed');
        nonce--;
        pending--;
        genesis = `0x${'77'.repeat(32)}`;
        await expect(context.recheck!()).rejects.toThrow('Network mismatch');
        active = false;
        await expect(context.recheck!()).rejects.toThrow('locked');
    });
    it('uses finalized runtime versions when the best head has already upgraded', async () => {
        const { account } = await fixture('ed25519-hashed');
        latestVersion = { specVersion: 2, transactionVersion: 3 };
        const snapshot = await readCryptoAuthority(account.address, 'ed25519-hashed', network);
        expect(snapshot.specVersion).toBe(1n);
        expect(snapshot.transactionVersion).toBe(1n);
        expect(mocks.chain.getMetadataAtBlock).toHaveBeenCalledWith(finalizedHash);
        expect(mocks.chain.request).toHaveBeenCalledWith('state_getRuntimeVersion', [finalizedHash]);
    });
    it.each(['specVersion', 'transactionVersion'] as const)(
        'rejects a finalized %s upgrade even when nonce and authority are unchanged',
        async (field) => {
            const { account } = await fixture('ed25519-hashed');
            const context = await prepareCryptoContext(account, network, () => {}, 'payload');
            latestVersion[field]++;
            await expect(context.recheck!()).resolves.toBeUndefined();
            finalizedHash = 'upgraded-finalized';
            block++;
            specVersion = latestVersion.specVersion;
            transactionVersion = latestVersion.transactionVersion;
            await expect(context.recheck!()).rejects.toThrow('terms changed');
        },
    );
    it('requires hashed registration and retirement without inventing an expiry', async () => {
        generation = 0n;
        const { account } = await fixture('sr25519-hashed');
        await expect(prepareCryptoContext(account, network, () => {}, 'raw')).rejects.toThrow('retired');
        raw = null;
        record = undefined;
        await expect(prepareCryptoContext(account, network, () => {}, 'raw')).rejects.toThrow('registration');
    });
    it('rejects changed commitments, wrong recovery and exhausted rotating authority', async () => {
        const { account } = await fixture('ed25519-hashed');
        record.commitment = new Uint8Array(32);
        await expect(prepareCryptoContext(account, network, () => {}, 'payload')).rejects.toThrow(
            'commitment mismatch',
        );
        account.signer = { kind: 'software', recovery: { kind: 'seed', seedHex: `0x${'28'.repeat(32)}` } };
        await expect(prepareCryptoContext(account, network, () => {}, 'payload')).rejects.toThrow('authority mismatch');
        generation = SDK_U64_MAX;
        await expect(prepareCryptoContext(account, network, () => {}, 'payload')).rejects.toThrow('exhausted');
    });
    it.each(
        (Object.keys(CRYPTO_PROFILES) as CryptoProfile[]).filter(
            (profile) => CRYPTO_PROFILES[profile].message === null,
        ),
    )('%s rejects arbitrary messages before chain reads or recovery', async (profile) => {
        const { account } = await fixture(profile);
        const sdk = await loadCryptoSdk();
        const derive = vi.spyOn(sdk.Keypair, 'fromSeed');
        try {
            await expect(prepareCryptoContext(account, network, () => {}, 'raw')).rejects.toThrow(
                'arbitrary message signing is not supported',
            );
            expect(mocks.chain.request).not.toHaveBeenCalled();
            expect(mocks.chain.getStorage).not.toHaveBeenCalled();
            expect(derive).not.toHaveBeenCalled();
        } finally {
            derive.mockRestore();
        }
    });
    it('prepares same-signer MEV inner generation n+1 only with the current commitment checked', async () => {
        const { account } = await fixture('ed25519-hashed');
        const inner = await prepareCryptoContext(account, network, () => {}, 'payload', 1n);
        expect(inner.generation).toBe(2n);
        expect(inner.nonce).toBe(5n);
        record.commitment = new Uint8Array(32);
        await expect(prepareCryptoContext(account, network, () => {}, 'payload', 1n)).rejects.toThrow(
            'commitment mismatch',
        );
    });
});
