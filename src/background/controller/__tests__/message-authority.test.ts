import { gunzipSync } from 'node:zlib';
import { toHex, fromHex } from '@polkadot-api/utils';
import { parseMetadataHex } from '../../chain/metadata';
import { buildCall } from '../../chain/call';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeAddress } from '@polkadot/util-crypto';
import { prepareMessageAuthority, submitMessageAuthority } from '../message-authority';
import {
    CRYPTO_PROFILES,
    loadCryptoSdk,
    readCryptoIdentity,
    withCryptoKey,
    type CryptoProfile,
} from '../../../platform/subtensor-crypto';
import type { ControllerContext } from '../context';
import type { AuthoritySnapshot } from '../../signing/authority';
import type { VaultAccount } from '../../../shared/types';
import { REVIEW_CHANGED_ERROR } from '../../../shared/tx-messages';
import { expectOwnClock } from '../../../test-helpers/order-clock';
const mocks = vi.hoisted(() => ({ read: vi.fn(), chain: undefined as any, decrypt: vi.fn(), submit: vi.fn() }));
vi.mock('../../chain', () => ({ getChainHandle: vi.fn(async () => mocks.chain) }));
vi.mock('../../signing/authority', () => ({ readCryptoAuthority: mocks.read }));
vi.mock('../../../domain/crypto', () => ({ decryptVaultWithSession: mocks.decrypt }));
vi.mock('../../signing/engine-papi', () => ({ signAndSendExtrinsic: mocks.submit }));
vi.mock('../tx-ops', () => ({ buildProgressCallback: vi.fn(() => vi.fn()) }));
let snapshot: AuthoritySnapshot;
let fee: bigint;
beforeAll(async () => {
    vi.stubGlobal(
        'fetch',
        async (input: URL) =>
            new Response(readFileSync(fileURLToPath(input)), { headers: { 'Content-Type': 'application/wasm' } }),
    );
    await loadCryptoSdk();
});
beforeEach(() => {
    vi.clearAllMocks();
    fee = 123n;
    snapshot = { blockHash: 'finalized', blockNumber: 100n, generation: 0n, nonce: 4n };
    mocks.read.mockImplementation(async () => snapshot);
    mocks.chain = {
        getStorage: vi.fn(),
        buildCall: vi.fn((pallet, method, args) =>
            new TextEncoder().encode(
                JSON.stringify({ pallet, method, args }, (_key, value) =>
                    typeof value === 'bigint' ? value.toString() : value,
                ),
            ),
        ),
        getSignerPayload: vi.fn(async (_call, address) => ({ payload: { address } })),
        getFeeEstimate: vi.fn(async () => fee),
    };
    mocks.submit.mockResolvedValue({ txHash: 'setup', blockHash: 'included', blockNumber: '101' });
});
async function context(profile: CryptoProfile = 'ed25519-hashed') {
    const identity = await withCryptoKey(
        profile,
        { kind: 'seed', bytes: new Uint8Array(32).fill(41) },
        snapshot.generation,
        readCryptoIdentity,
    );
    if (CRYPTO_PROFILES[profile].mode === 'rotating') snapshot.descriptorRecord = identity.descriptor;
    const account: VaultAccount = {
        id: 'owner',
        address: encodeAddress(identity.accountId, 42),
        label: 'Owner',
        createdAt: '',
        cryptoType: profile,
        signer: { kind: 'software', recovery: { kind: 'seed', seedHex: `0x${'29'.repeat(32)}` } },
    };
    const network = { name: 'test', chainId: 'test', genesisHash: 'original', rpcEndpoint: 'wss://original.invalid' };
    const state = { accounts: [account], settings: { network } };
    const session = {};
    const encrypted = {};
    mocks.decrypt.mockResolvedValue({ accounts: [account] });
    const ctx = {
        requireInitialized: vi.fn(),
        blockTimeSeconds: 12,
        vault: {
            requireUnlockedState: () => state,
            unlockedState: state,
            requireUnlockSession: () => session,
            unlockSession: session,
            requireVault: () => encrypted,
            encryptedVault: encrypted,
            signingSessionRevision: 0,
        },
        verifyAuthForTransaction: vi.fn().mockResolvedValue(undefined),
        createAdapterFromUnlockedState: vi.fn(() => ({ signerKind: 'software' })),
        createTxOperation: vi.fn(async () => ({ operationId: 'setup-operation' })),
        updateTxOperation: vi.fn(async () => null),
    } as unknown as ControllerContext;
    return { ctx, account, state };
}
describe('explicit message authority lifecycle', () => {
    it.each(
        (Object.keys(CRYPTO_PROFILES) as CryptoProfile[]).filter(
            (profile) => CRYPTO_PROFILES[profile].message === null,
        ),
    )('%s rejects setup and retired capability actions before reading chain or recovery', async (profile) => {
        const { ctx, account } = await context(profile);
        for (const action of [undefined, 'install', 'revoke', 'retire']) {
            await expect(prepareMessageAuthority(ctx, { address: account.address, action } as never)).rejects.toThrow(
                'arbitrary message signing is not supported',
            );
        }
        expect(mocks.read).not.toHaveBeenCalled();
        expect(mocks.decrypt).not.toHaveBeenCalled();
        expect(mocks.chain.buildCall).not.toHaveBeenCalled();
        expect(mocks.submit).not.toHaveBeenCalled();
    });
    it('requires explicit fee approval and rejects altered call bytes', async () => {
        const { ctx, account } = await context();
        const read = await prepareMessageAuthority(ctx, { address: account.address });
        expect(read.action).toBeUndefined();
        expect(mocks.chain.buildCall).not.toHaveBeenCalled();
        const quote = await prepareMessageAuthority(ctx, { address: account.address, action: 'retire' });
        expect(mocks.chain.buildCall).toHaveBeenCalledWith('System', 'remark', { remark: new Uint8Array() });
        expect(mocks.decrypt).not.toHaveBeenCalled();
        await expect(submitMessageAuthority(ctx, { quote: { ...quote, callDataHex: '0xdeadbeef' } })).rejects.toThrow(
            'terms changed',
        );
        expect(mocks.submit).not.toHaveBeenCalled();
        expect(await submitMessageAuthority(ctx, { quote })).toEqual({ operationId: 'setup-operation' });
        await vi.waitFor(() => expect(mocks.submit).toHaveBeenCalledOnce());
        expect(ctx.verifyAuthForTransaction).toHaveBeenCalled();
    });
    it('is awaited no longer than another order', async () => {
        const { ctx, account } = await context();
        const quote = await prepareMessageAuthority(ctx, { address: account.address, action: 'retire' });
        const press = () => submitMessageAuthority(ctx, { quote });
        await expectOwnClock(ctx, mocks.submit, press, `Message signing · Retire generation zero · ${quote.address}`);
    });
    it('signs at a fee a tenth over the one reviewed', async () => {
        const { ctx, account } = await context();
        const quote = await prepareMessageAuthority(ctx, { address: account.address, action: 'retire' });
        fee += fee / 10n;
        await expect(submitMessageAuthority(ctx, { quote })).resolves.toBeDefined();
        await vi.waitFor(() => expect(mocks.submit).toHaveBeenCalledOnce());
    });
    it.each(['fee', 'nonce', 'network', 'generation'] as const)(
        'rejects changed %s before signing',
        async (changed) => {
            const { ctx, account, state } = await context();
            const quote = await prepareMessageAuthority(ctx, { address: account.address, action: 'retire' });
            if (changed === 'fee') fee *= 2n;
            if (changed === 'nonce') snapshot.nonce++;
            if (changed === 'network') state.settings.network.genesisHash = 'changed';
            if (changed === 'generation') snapshot.generation++;
            await expect(submitMessageAuthority(ctx, { quote })).rejects.toThrow();
            expect(mocks.submit).not.toHaveBeenCalled();
        },
    );
    it.each(['sr25519-hashed', 'ed25519-hashed'] as const)(
        '%s requires registration and finalized retirement',
        async (profile) => {
            const { ctx, account } = await context(profile);
            const quote = await prepareMessageAuthority(ctx, { address: account.address, action: 'retire' });
            expect(quote).toMatchObject({ status: 'setup_required', action: 'retire', feeRao: '123' });
            expect(quote).not.toHaveProperty('expiresAt');
            expect(quote).not.toHaveProperty('epoch');
            for (const action of ['install', 'revoke', 'unexpected'])
                await expect(
                    prepareMessageAuthority(ctx, { address: account.address, action } as never),
                ).rejects.toThrow('Invalid');
            snapshot.generation = 1n;
            expect((await prepareMessageAuthority(ctx, { address: account.address })).status).toBe('ready');
            await expect(prepareMessageAuthority(ctx, { address: account.address, action: 'retire' })).rejects.toThrow(
                'Invalid',
            );
            snapshot.descriptorRecord = undefined;
            expect(await prepareMessageAuthority(ctx, { address: account.address, action: 'retire' })).toMatchObject({
                status: 'registration_required',
            });
            expect(mocks.chain.getStorage).not.toHaveBeenCalled();
        },
    );
    it.each(['revision', 'network', 'account'] as const)(
        'rejects %s replacement during asynchronous preparation',
        async (changed) => {
            const { ctx, account, state } = await context();
            mocks.read.mockImplementation(async () => {
                if (changed === 'revision') (ctx.vault as any).signingSessionRevision++;
                if (changed === 'account') (ctx.vault as any).unlockedState = { ...state, accounts: [] };
                if (changed === 'network')
                    (ctx.vault as any).unlockedState = {
                        ...state,
                        settings: { network: { ...state.settings.network, genesisHash: 'changed' } },
                    };
                return snapshot;
            });
            const asked = prepareMessageAuthority(ctx, { address: account.address, action: 'retire' });
            await expect(asked).rejects.toMatchObject({ i18nKey: REVIEW_CHANGED_ERROR });
            expect(mocks.chain.buildCall).not.toHaveBeenCalled();
        },
    );
    it('keeps a public retirement quote valid across an unlock and unrelated encrypted-vault writes', async () => {
        const { ctx, account } = await context();
        mocks.read.mockImplementation(async () => {
            Object.assign(ctx.vault, { encryptedVault: {}, unlockSession: {} });
            return snapshot;
        });
        await expect(
            prepareMessageAuthority(ctx, { address: account.address, action: 'retire' }),
        ).resolves.toMatchObject({ status: 'setup_required', action: 'retire' });
    });
    it('rechecks the approved terms immediately before signing', async () => {
        const { ctx, account } = await context();
        const quote = await prepareMessageAuthority(ctx, { address: account.address, action: 'retire' });
        mocks.submit.mockImplementation(async (...args) => {
            snapshot.nonce++;
            await args[6].preSignCheck();
            throw new Error('must not reach submission');
        });
        await submitMessageAuthority(ctx, { quote });
        await vi.waitFor(() =>
            expect(ctx.updateTxOperation).toHaveBeenCalledWith(
                'setup-operation',
                expect.objectContaining({ phase: 'error', error: expect.stringContaining('terms changed') }),
            ),
        );
        expect(ctx.updateTxOperation).not.toHaveBeenCalledWith(
            'setup-operation',
            expect.objectContaining({ phase: 'done' }),
        );
    });
});

describe('runtime retirement codec', () => {
    it.each(['sr25519-hashed', 'ed25519-hashed'] as const)(
        '%s builds only the canonical empty remark',
        async (profile) => {
            const metadataHex = toHex(
                gunzipSync(readFileSync(new URL('../../signing/__fixtures__/runtime-487.scale.gz', import.meta.url))),
            );
            const parsed = parseMetadataHex(metadataHex);
            mocks.chain.buildCall.mockImplementation((pallet: string, method: string, args: unknown) =>
                buildCall(parsed, pallet, method, args),
            );
            const { ctx, account } = await context(profile);
            const quote = await prepareMessageAuthority(ctx, { address: account.address, action: 'retire' });
            const bytes = fromHex(quote.callDataHex!);
            expect(parsed.builder.buildCall('System', 'remark').codec.dec(bytes.slice(2))).toEqual({
                remark: new Uint8Array(),
            });
        },
    );
});
