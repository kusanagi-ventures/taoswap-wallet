import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { encodeAddress, cryptoWaitReady } from '@polkadot/util-crypto';
import { CRYPTO_PROFILES, type CryptoProfile, type Recovery } from '../../domain/subtensor-crypto/types';
import {
    assertAccountRecovery,
    recoveryFromInput,
    recoverySecret,
    validateRecovery,
} from '../../domain/subtensor-crypto/recovery';
import {
    createImportedAccount,
    previewGeneratedAccount,
    toPublicAccountInfo,
    buildSigningKey,
} from '../../domain/accounts';
import { deriveProfileAddress } from './recovery';
import { VaultManager } from '../../background/vault-manager';
import { makeVault } from '../../test-helpers/vault-fixtures';
import { decryptVault, encryptVault } from '../../domain/crypto';
import { SoftwareSignerAdapter } from '../../background/signing/software';
import { recoveryInputPayload } from '../../ui/lib/recovery-input';
import fixtures from './__fixtures__/native-vectors.json';

vi.mock('../alarms', () => ({ clearAlarm: vi.fn(), scheduleAlarm: vi.fn() }));
const profiles = Object.keys(CRYPTO_PROFILES) as CryptoProfile[];
const phrase = 'abandon '.repeat(23) + 'art';
const recovery: Recovery = { kind: 'seed', seedHex: '0x' + '29'.repeat(32) };
beforeAll(async () => {
    await cryptoWaitReady();
    vi.stubGlobal(
        'fetch',
        async (url: URL) =>
            new Response(readFileSync(fileURLToPath(url)), {
                headers: { 'Content-Type': 'application/wasm' },
            }),
    );
});

describe('versioned recovery integration', () => {
    it.each(profiles)(
        '%s persists only recovery and validates the native identity without a private key cache',
        async (profile) => {
            const account = await createImportedAccount(recovery, 'SDK account', profile, { deriveProfileAddress });
            const native = fixtures.find((row) => row.code === CRYPTO_PROFILES[profile].code)!;
            expect(account.address).toBe(encodeAddress(Buffer.from(native.accountId, 'hex'), 42));
            expect(account.signer).toEqual({ kind: 'software', recovery });
            const vault = makeVault({ version: 2, accounts: [account] });
            const manager = new VaultManager();
            await manager.validateVaultCandidate(vault);
            manager.buildUnlockedMemory(vault);
            expect(manager.signingKeys.size).toBe(0);
            expect(toPublicAccountInfo(account).signer).toEqual({ kind: 'software' });
            expect(JSON.stringify(manager.unlockedState)).not.toContain(recovery.seedHex);
            const encrypted = await encryptVault(vault, 'Password1!');
            expect(encrypted.version).toBe(1);
            expect(await decryptVault(encrypted, 'Password1!')).toEqual(vault);
            await expect(
                manager.validateVaultCandidate({
                    ...vault,
                    accounts: [{ ...account, address: encodeAddress(new Uint8Array(32), 42) }],
                }),
            ).rejects.toThrow('accounts:recovery.invalid');
            expect(() => buildSigningKey(account)).toThrow('prepared signing context');
            await expect(
                new SoftwareSignerAdapter(account).signRaw(
                    { address: account.address, data: '0x01', type: 'bytes' },
                    vault.settings.network,
                ),
            ).rejects.toThrow(
                CRYPTO_PROFILES[profile].message === null
                    ? 'arbitrary message signing is not supported'
                    : 'prepared signing context',
            );
        },
    );

    it.each(profiles)(
        '%s preserves mnemonic passphrase exactly and generates valid profile recovery',
        async (profile) => {
            const exact: Recovery = { kind: 'mnemonic', phrase, passphrase: '  пароль e\u0301  ' };
            const account = await createImportedAccount(exact, 'Phrase', profile, { deriveProfileAddress });
            expect(account.signer).toEqual({ kind: 'software', recovery: exact });
            expect(await deriveProfileAddress(profile, { ...exact, passphrase: exact.passphrase!.trim() })).not.toBe(
                account.address,
            );
            const generated = await previewGeneratedAccount(12, profile, { deriveProfileAddress });
            expect(generated.mnemonic.split(' ')).toHaveLength(profile.endsWith('-hashed') ? 12 : 24);
            expect(await deriveProfileAddress(profile, recoveryFromInput(generated.mnemonic, profile))).toBe(
                generated.address,
            );
            const exported = JSON.stringify({ cryptoType: profile, recovery: exact });
            expect(recoveryInputPayload(exported, profile, '')).toEqual({ recovery: exact });
            const secret = recoverySecret(exact);
            expect(secret.kind === 'mnemonic' && new TextDecoder().decode(secret.password)).toBe(exact.passphrase);
        },
    );

    it('sanitizes malformed recovery JSON without exposing secret snippets', () => {
        expect(() => recoveryInputPayload('{"private phrase":', 'ed25519-hashed', '')).toThrow(
            'accounts:recovery.invalid',
        );
    });

    it('rejects ambiguous, noncanonical, hardware, legacy and SURI combinations', async () => {
        const account = await createImportedAccount(recovery, 'Valid', 'ed25519-hashed', { deriveProfileAddress });
        const malformed = [
            { ...recovery, phrase },
            { kind: 'seed', seedHex: '0x' + 'AB'.repeat(32) },
            { kind: 'seed', seedHex: '0x' + 'ab'.repeat(64) },
            { kind: 'mnemonic', phrase: phrase + '//Alice' },
            { kind: 'mnemonic', phrase, passphrase: 1 },
            { kind: 'mnemonic', phrase, seedHex: recovery.seedHex },
            { kind: 'mnemonic', phrase: 'abandon '.repeat(11) + 'about' },
        ];
        for (const input of malformed) expect(() => validateRecovery(input, 'mldsa65-fixed')).toThrow();
        for (const invalid of [
            { ...account, signer: { ...account.signer, mnemonic: phrase } },
            { ...account, generation: '0' },
            { ...account, seedHex: recovery.seedHex },
            { ...account, cryptoType: 'unknown' },
            { ...account, cryptoType: 'sr25519' },
            { ...account, signer: { kind: 'qr_signer', publicKeyHex: '0x00' } },
            { ...account, signer: { kind: 'ledger' } },
            { ...account, signer: { ...account.signer, descriptor: '0x00' } },
        ])
            expect(() => assertAccountRecovery(invalid as typeof account, 2)).toThrow();
        expect(() => assertAccountRecovery(account, 1)).toThrow();
        expect(() =>
            recoveryInputPayload(JSON.stringify({ cryptoType: 'ed25519-hashed', recovery }), 'mldsa65-fixed', ''),
        ).toThrow();
        expect(() => recoveryInputPayload(recovery.seedHex, 'ed25519-hashed', 'password')).toThrow();
    });
});
