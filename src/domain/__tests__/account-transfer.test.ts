/**
 * The single-account transfer is shared with the mobile app, so its vector is not ours: an
 * independent oracle (`scripts/account-transfer-vector.mjs`, Node crypto) produced it, and the
 * phone opens a byte-identical copy — both pin the same SHA-256. Sealing the same account with the
 * oracle's salt and IV must give the oracle's bytes.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encryptVault, generateTransferCode } from '../crypto';
import { fromBase64 } from '../../shared/base64';
import { TRANSFER_CODE_DIGITS } from '../../shared/constants';
import type { AccountTransferEnvelope, VaultAccount } from '../../shared/types';

const VECTOR_SHA256 = '05566d1ba37de8c11df39ca07a019783cd90dd862f21debb373faadbd9789617';
const vectorText = readFileSync(join(__dirname, 'fixtures', 'account-transfer-vector.json'));
const vector: { code: string; account: { address: string; label: string }; envelope: AccountTransferEnvelope } =
    JSON.parse(vectorText.toString('utf8'));

/** The vector's account, field for field in the oracle's order: the well-known development phrase. */
const ACCOUNT: VaultAccount = {
    id: 'acct_vector',
    label: vector.account.label,
    address: vector.account.address,
    createdAt: vector.envelope.createdAt,
    cryptoType: 'sr25519',
    signer: { kind: 'software', mnemonic: 'bottom drive obey lake curtain smoke basket hold race lonely fit walk' },
};

/** The next `getRandomValues` calls fill their arrays with these bytes, in turn. */
function feedRandom(...chunks: Uint8Array[]) {
    const spy = vi.spyOn(globalThis.crypto, 'getRandomValues');
    for (const chunk of chunks) {
        spy.mockImplementationOnce(<T extends ArrayBufferView | null>(array: T): T => {
            (array as unknown as Uint8Array).set(chunk);
            return array;
        });
    }
}

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe('single-account transfer', () => {
    it('is the vector the mobile app opens', () => {
        expect(createHash('sha256').update(vectorText).digest('hex')).toBe(VECTOR_SHA256);
    });

    it('seals an account byte for byte as the oracle does', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(vector.envelope.vault.updatedAt));
        feedRandom(fromBase64(vector.envelope.vault.kdf.salt), fromBase64(vector.envelope.vault.cipher.iv));

        const vault = await encryptVault({ version: 1, accounts: [ACCOUNT] }, vector.code);

        expect(vault).toEqual(vector.envelope.vault);
    });

    it('draws a code of digits only, dropping the bytes that would favour some digits', () => {
        const bytes = new Uint8Array(TRANSFER_CODE_DIGITS).fill(7);
        bytes[0] = 255;
        bytes[1] = 250;
        bytes[2] = 249;
        feedRandom(bytes, new Uint8Array(TRANSFER_CODE_DIGITS).fill(3));

        const code = generateTransferCode();

        // 255 and 250 are dropped, 249 gives 9; the second draw fills the last two places.
        expect(code).toBe(`9${'7'.repeat(TRANSFER_CODE_DIGITS - 3)}33`);
        expect(generateTransferCode()).toMatch(new RegExp(`^\\d{${TRANSFER_CODE_DIGITS}}$`));
    });
});
