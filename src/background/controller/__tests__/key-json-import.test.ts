/** Controller integration tests for password-protected JSON account imports. */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { cryptoWaitReady, jsonDecrypt, jsonEncrypt } from '@polkadot/util-crypto';
import { makePopupState } from '../../../test-helpers/popup-state';
import { makeVault } from '../../../test-helpers/vault-fixtures';
import type { VaultPlaintext } from '../../../shared/types';
import type { WalletControllerContext } from '../wallet';
import { importKeyJson } from '../wallet';
import { KEY_JSON_FIXTURES } from '../../../domain/__tests__/fixtures/key-json-fixtures';
import { debug } from '../../../shared/logger';

vi.mock('../../../shared/logger', () => ({ debug: vi.fn() }));

const fixturePassword = KEY_JSON_FIXTURES.password;

function fixture(name: string) {
    const value = KEY_JSON_FIXTURES.fixtures.find((item) => item.name === name);
    if (!value) throw new Error('Fixture not found.');
    return value;
}

function fixtureJson(name: string): string {
    const value = fixture(name);
    return JSON.stringify(value.json);
}

function cloneJson(name: string): Record<string, any> {
    return JSON.parse(fixtureJson(name)) as Record<string, any>;
}

function fixtureJsonWithPassword(name: string, password: string): string {
    const source = fixture(name).json;
    const plaintext = jsonDecrypt(source as Parameters<typeof jsonDecrypt>[0], fixturePassword);
    try {
        return JSON.stringify({ ...source, ...jsonEncrypt(plaintext, source.encoding.content, password) });
    } finally {
        plaintext.fill(0);
    }
}

function makeContext(initialVault: VaultPlaintext) {
    let committedVault = initialVault;
    const state = makePopupState({ accounts: [] });
    const persist = vi.fn(
        async (patch: (vault: VaultPlaintext) => Promise<{ patched: VaultPlaintext; result: string }>) => {
            const result = await patch(committedVault);
            committedVault = result.patched;
            return result.result;
        },
    );
    const ctx = {
        requireInitialized: vi.fn(),
        getPopupState: vi.fn(() => state),
        vault: {
            requireUnlockedState: vi.fn(),
            patchAndPersistVault: persist,
        },
    } as unknown as WalletControllerContext;

    return { ctx, persist, state, getVault: () => committedVault };
}

beforeAll(async () => {
    await cryptoWaitReady();
});

describe('importKeyJson', () => {
    it('imports inside the atomic patch and returns only committed public navigation data', async () => {
        const harness = makeContext(makeVault());
        const result = await importKeyJson(harness.ctx, {
            encryptedJson: fixtureJson('single ed25519 (pjs toJson)'),
            password: fixturePassword,
            label: 'Imported JSON account',
        });

        expect(harness.persist).toHaveBeenCalledTimes(1);
        expect(harness.getVault().accounts).toHaveLength(1);
        expect(harness.getVault().accounts[0].address).toBe(result.importedAddress);
        expect(harness.getVault().accounts[0].label).toBe('Imported JSON account');
        expect(result).toEqual({ state: harness.state, importedAddress: result.importedAddress });
        expect(JSON.stringify(result)).not.toContain(fixturePassword);
        expect(JSON.stringify(result)).not.toContain(fixtureJson('single ed25519 (pjs toJson)'));
    });

    it('preserves leading and trailing whitespace in the export password', async () => {
        const password = ' fixture password ';
        const harness = makeContext(makeVault());
        const result = await importKeyJson(harness.ctx, {
            encryptedJson: fixtureJsonWithPassword('single sr25519 (pjs toJson)', password),
            password,
        });

        expect(harness.persist).toHaveBeenCalledTimes(1);
        expect(harness.getVault().accounts[0].address).toBe(result.importedAddress);
    });

    it('rejects every key JSON failure category without committing and logs only safe categories', async () => {
        const logger = vi.mocked(debug);
        const invalidBase64 = cloneJson('single sr25519 (pjs toJson)');
        invalidBase64.encoded = 'invalid base64!';
        const invalidDescriptor = cloneJson('single sr25519 (pjs toJson)');
        invalidDescriptor.encoding.type = ['none'];
        const cases = [
            ['duplicate', fixtureJson('single sr25519 (pjs toJson)'), fixturePassword, 'duplicate', true],
            ['malformed', '{', fixturePassword, 'invalid_input', false],
            [
                'wrong password',
                fixtureJson('single sr25519 (pjs toJson)'),
                'wrong-password-sentinel',
                'invalid_password',
                false,
            ],
            ['empty password', fixtureJson('single sr25519 (pjs toJson)'), '', 'invalid_input', false],
            [
                'non-string password',
                fixtureJson('single sr25519 (pjs toJson)'),
                42 as unknown as string,
                'invalid_input',
                false,
            ],
            ['batch', JSON.stringify(KEY_JSON_FIXTURES.batch.json), fixturePassword, 'invalid_input', false],
            [
                'unsupported curve',
                fixtureJson('single ecdsa (pjs toJson)'),
                fixturePassword,
                'unsupported_crypto',
                false,
            ],
            ['invalid base64', JSON.stringify(invalidBase64), fixturePassword, 'invalid_input', false],
            ['unencrypted descriptor', JSON.stringify(invalidDescriptor), fixturePassword, 'invalid_input', false],
            [
                'address mismatch',
                fixtureJson('single sr25519 with corrupted address checksum'),
                fixturePassword,
                'invalid_key',
                false,
            ],
        ] as const;

        logger.mockClear();
        for (const [_name, encryptedJson, password, category, seedDuplicate] of cases) {
            const harness = makeContext(makeVault());
            if (seedDuplicate) {
                await importKeyJson(harness.ctx, { encryptedJson, password });
                logger.mockClear();
            }
            const before = harness.getVault();
            const rejected = importKeyJson(harness.ctx, { encryptedJson, password });
            if (category === 'duplicate') {
                await expect(rejected).rejects.toMatchObject({
                    category: 'duplicate',
                    i18nKey: 'accounts:import.alreadyExists',
                });
            } else {
                await expect(rejected).rejects.toMatchObject({
                    category,
                    i18nKey: expect.stringMatching(/^accounts:/),
                });
            }
            expect(harness.getVault()).toBe(before);
        }

        const logText = logger.mock.calls.flat().join(' ');
        expect(logText).not.toContain('wrong-password-sentinel');
        expect(logText).not.toContain(fixturePassword);
        expect(logText).not.toContain(fixture('single sr25519 (pjs toJson)').json.encoded);
        expect(logText).not.toContain(fixture('single sr25519 (pjs toJson)').json.address);
        expect(logText).toMatch(/invalid_(input|password|key)|unsupported_crypto/);
    });
});
