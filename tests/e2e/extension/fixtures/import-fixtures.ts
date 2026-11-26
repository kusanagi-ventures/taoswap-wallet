import {
    mnemonicGenerate,
    mnemonicToMiniSecret,
    sr25519PairFromSeed,
    ed25519PairFromSeed,
    encodeAddress,
} from '@polkadot/util-crypto';
import { fromHex } from '@polkadot-api/utils';
import { getPublicKey } from '@scure/sr25519';

export type E2eAccountType = 'sr25519' | 'ed25519';

export interface ImportCase {
    name: string;
    secret: string;
    cryptoType: E2eAccountType;
}

export async function deriveAddressForImportSecret(secret: string, cryptoType: E2eAccountType): Promise<string> {
    if (/^0x[0-9a-fA-F]{64}$/.test(secret)) {
        const seed = fromHex(secret as `0x${string}`);
        const pair = cryptoType === 'ed25519' ? ed25519PairFromSeed(seed) : sr25519PairFromSeed(seed);
        return encodeAddress(pair.publicKey, 42);
    }
    if (/^0x[0-9a-fA-F]{128}$/.test(secret) && cryptoType === 'sr25519') {
        return encodeAddress(getPublicKey(fromHex(secret as `0x${string}`)), 42);
    }
    const mini = mnemonicToMiniSecret(secret);
    const pair = cryptoType === 'ed25519' ? ed25519PairFromSeed(mini) : sr25519PairFromSeed(mini);
    return encodeAddress(pair.publicKey, 42);
}

export async function buildImportCases(): Promise<ImportCase[]> {
    const mnemonic12 = mnemonicGenerate(12);
    const expandedSecretMnemonic = mnemonicGenerate(12);
    const mini = mnemonicToMiniSecret(expandedSecretMnemonic);
    const pair = sr25519PairFromSeed(mini);
    const expandedSecret = `0x${Buffer.from(pair.secretKey).toString('hex')}`;
    mini.fill(0);
    pair.secretKey.fill(0);

    return [
        { name: 'sr25519 mnemonic 12 words', secret: mnemonic12, cryptoType: 'sr25519' },
        { name: 'sr25519 mnemonic 15 words', secret: mnemonicGenerate(15), cryptoType: 'sr25519' },
        { name: 'sr25519 mnemonic 18 words', secret: mnemonicGenerate(18), cryptoType: 'sr25519' },
        { name: 'sr25519 mnemonic 21 words', secret: mnemonicGenerate(21), cryptoType: 'sr25519' },
        { name: 'sr25519 mnemonic 24 words', secret: mnemonicGenerate(24), cryptoType: 'sr25519' },
        { name: 'ed25519 mnemonic 12 words', secret: mnemonicGenerate(12), cryptoType: 'ed25519' },
        { name: 'ed25519 mnemonic 15 words', secret: mnemonicGenerate(15), cryptoType: 'ed25519' },
        { name: 'ed25519 mnemonic 18 words', secret: mnemonicGenerate(18), cryptoType: 'ed25519' },
        { name: 'ed25519 mnemonic 21 words', secret: mnemonicGenerate(21), cryptoType: 'ed25519' },
        { name: 'ed25519 mnemonic 24 words', secret: mnemonicGenerate(24), cryptoType: 'ed25519' },
        { name: 'sr25519 32-byte hex seed', secret: `0x${'11'.repeat(32)}`, cryptoType: 'sr25519' },
        { name: 'ed25519 32-byte hex seed', secret: `0x${'22'.repeat(32)}`, cryptoType: 'ed25519' },
        { name: 'sr25519 64-byte expanded secret', secret: expandedSecret, cryptoType: 'sr25519' },
    ];
}

export const NEGATIVE_IMPORT_CASES: readonly ImportCase[] = [
    {
        name: 'invalid mnemonic word count',
        secret: 'bottom drive obey lake curtain smoke basket hold race lonely fit',
        cryptoType: 'sr25519',
    },
    { name: 'invalid short hex seed', secret: `0x${'aa'.repeat(16)}`, cryptoType: 'sr25519' },
    { name: 'ed25519 rejects expanded secret', secret: `0x${'33'.repeat(64)}`, cryptoType: 'ed25519' },
];
