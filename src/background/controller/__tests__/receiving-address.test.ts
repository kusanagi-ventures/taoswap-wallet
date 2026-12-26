import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeAddress } from '@polkadot/util-crypto';
import { getReceivingAddress } from '../accounts';
import type { ControllerContext } from '../context';

const mocks = vi.hoisted(() => ({ decrypt: vi.fn(), key: vi.fn() }));
vi.mock('../../../domain/crypto', async (original) => ({
    ...(await original<typeof import('../../../domain/crypto')>()),
    decryptVaultWithSession: (...args: unknown[]) => mocks.decrypt(...args),
}));
vi.mock('../../../platform/subtensor-crypto', async (original) => ({
    ...(await original<typeof import('../../../platform/subtensor-crypto')>()),
    withCryptoKey: (...args: unknown[]) => mocks.key(...args),
}));
const accountId = new Uint8Array(32).fill(9);
const address = encodeAddress(accountId, 42);
function fixture(cryptoType = 'ed25519-hashed') {
    const account = { id: 'one', address, cryptoType, signer: { kind: 'software' } };
    const state = { accounts: [account] };
    const vault = {
        unlockSession: {},
        encryptedVault: {},
        signingSessionRevision: 1,
        requireUnlockedState: () => state,
        requireUnlockSession() {
            return this.unlockSession;
        },
        requireVault() {
            return this.encryptedVault;
        },
    };
    const ctx = { vault, requireInitialized: vi.fn(), resolveAccount: () => account } as unknown as ControllerContext;
    mocks.decrypt.mockResolvedValue({
        accounts: [
            { ...account, signer: { kind: 'software', recovery: { kind: 'seed', seedHex: '0x' + '09'.repeat(32) } } },
        ],
    });
    mocks.key.mockImplementation(async (_profile, _secret, generation, use, assertActive) => {
        expect(generation).toBe(0n);
        assertActive();
        const result = use({ accountId, receivingAddress: 'canonical descriptor' });
        assertActive();
        return result;
    });
    return { ctx, vault };
}
beforeEach(() => vi.clearAllMocks());
describe('public receiving address derivation', () => {
    it('derives the rotating receiving form only from decrypted recovery', async () => {
        const { ctx } = fixture();
        await expect(getReceivingAddress(ctx, { address })).resolves.toBe('canonical descriptor');
        expect(mocks.key).toHaveBeenCalledWith(
            'ed25519-hashed',
            { kind: 'seed', bytes: accountId },
            0n,
            expect.any(Function),
            expect.any(Function),
        );
    });
    it.each(['sr25519', 'mldsa65-fixed', 'falcon512-fixed', 'falcon1024-fixed'])(
        '%s preserves SS58 without decrypting',
        async (profile) => {
            await expect(getReceivingAddress(fixture(profile).ctx, { address })).resolves.toBe(address);
            expect(mocks.decrypt).not.toHaveBeenCalled();
            expect(mocks.key).not.toHaveBeenCalled();
        },
    );
    it('rejects a changed session after decrypt', async () => {
        const { ctx, vault } = fixture();
        mocks.decrypt.mockImplementation(async () => {
            vault.signingSessionRevision++;
            return { accounts: [] };
        });
        await expect(getReceivingAddress(ctx, { address })).rejects.toThrow('session changed');
        expect(mocks.key).not.toHaveBeenCalled();
    });
    it('goes through an unlock and a background write', async () => {
        const { ctx, vault } = fixture();
        const opened = await mocks.decrypt();
        mocks.decrypt.mockImplementationOnce(async () => {
            Object.assign(vault, { unlockSession: {}, encryptedVault: {} });
            return opened;
        });
        await expect(getReceivingAddress(ctx, { address })).resolves.toBe('canonical descriptor');
    });
    it('checks canonical identity before exposing a descriptor', async () => {
        const { ctx } = fixture();
        mocks.key.mockImplementation(async (_profile, _secret, _generation, use) =>
            use({ accountId: new Uint8Array(32).fill(1), receivingAddress: 'wrong identity' }),
        );
        await expect(getReceivingAddress(ctx, { address })).rejects.toThrow('identity mismatch');
    });
});
