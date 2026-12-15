/**
 * Unit tests for backup-full (src/ui/lib/__tests__/backup-full.test.ts).
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import {
    createWalletBackupEnvelope,
    downloadWalletBackup,
    makeWalletBackupFilename,
    parseWalletBackupJson,
    validateWalletBackupEnvelope,
} from '../backup';
import type { EncryptedVault } from '../../../shared/types';

const ENCRYPTED_VAULT: EncryptedVault = {
    version: 1,
    updatedAt: '2026-03-01T00:00:00.000Z',
    kdf: {
        algorithm: 'PBKDF2',
        hash: 'SHA-256',
        iterations: 600000,
        salt: 'c2FsdA==',
    },
    cipher: {
        algorithm: 'AES-GCM',
        iv: 'aXY=',
    },
    ciphertext: 'Y2lwaGVydGV4dA==',
};

describe('wallet backup helpers', () => {
    let appendChild: ReturnType<typeof vi.fn>;
    let removeChild: ReturnType<typeof vi.fn>;
    let anchor: Record<string, unknown>;

    beforeEach(() => {
        anchor = { click: vi.fn(), href: '', download: '' };
        appendChild = vi.fn();
        removeChild = vi.fn();

        globalThis.document = {
            createElement: vi.fn(() => anchor),
            body: { appendChild, removeChild },
        } as any;
    });

    it('creates a valid wallet backup envelope', () => {
        const envelope = createWalletBackupEnvelope(ENCRYPTED_VAULT, 3, '2026-03-03T12:00:00.000Z');
        expect(envelope.format).toBe('taoapp-wallet-backup');
        expect(envelope.version).toBe(1);
        expect(envelope.createdAt).toBe('2026-03-03T12:00:00.000Z');
        expect(envelope.accountCount).toBe(3);
        expect(envelope.vault).toEqual(ENCRYPTED_VAULT);
    });

    it('builds wallet backup filename from date', () => {
        expect(makeWalletBackupFilename(new Date('2026-03-03T12:00:00.000Z'))).toBe(
            'taoswap-wallet-backup-2026-03-03.tawb',
        );
    });

    it('validates envelope and parses JSON', () => {
        const envelope = createWalletBackupEnvelope(ENCRYPTED_VAULT, 1, '2026-03-03T12:00:00.000Z');
        expect(validateWalletBackupEnvelope(envelope)).toEqual(envelope);
        expect(parseWalletBackupJson(JSON.stringify(envelope))).toEqual(envelope);
    });

    it('rejects invalid backup data', () => {
        expect(() => parseWalletBackupJson('{"format":"other"}')).toThrow();
    });

    it('downloads wallet backup as JSON file', () => {
        const envelope = createWalletBackupEnvelope(ENCRYPTED_VAULT, 2, '2026-03-03T12:00:00.000Z');
        downloadWalletBackup(envelope);

        const href = anchor.href as string;
        expect(href).toMatch(/^data:application\/octet-stream;charset=utf-8,/);
        const decoded = decodeURIComponent(href.replace('data:application/octet-stream;charset=utf-8,', ''));
        expect(JSON.parse(decoded)).toEqual(envelope);
        expect(anchor.download).toBe('taoswap-wallet-backup-2026-03-03.tawb');
        expect(appendChild).toHaveBeenCalledWith(anchor);
        expect(removeChild).toHaveBeenCalledWith(anchor);
    });

    it('downloads wallet backup with custom filename', () => {
        const envelope = createWalletBackupEnvelope(ENCRYPTED_VAULT, 1, '2026-03-03T12:00:00.000Z');
        downloadWalletBackup(envelope, 'my-custom-backup');

        expect(anchor.download).toBe('my-custom-backup.tawb');
    });

    it('falls back to default filename when custom is empty', () => {
        const envelope = createWalletBackupEnvelope(ENCRYPTED_VAULT, 1, '2026-03-03T12:00:00.000Z');
        downloadWalletBackup(envelope, '   ');

        expect(anchor.download).toBe('taoswap-wallet-backup-2026-03-03.tawb');
    });

    it('creates envelope with hint', () => {
        const envelope = createWalletBackupEnvelope(ENCRYPTED_VAULT, 2, '2026-03-03T12:00:00.000Z', 'My hint');
        expect(envelope.hint).toBe('My hint');
    });

    it('omits hint when empty or whitespace', () => {
        const e1 = createWalletBackupEnvelope(ENCRYPTED_VAULT, 1, '2026-03-03T12:00:00.000Z', '');
        expect(e1.hint).toBeUndefined();

        const e2 = createWalletBackupEnvelope(ENCRYPTED_VAULT, 1, '2026-03-03T12:00:00.000Z', '   ');
        expect(e2.hint).toBeUndefined();
    });

    it('validates envelope with hint and round-trips through JSON', () => {
        const envelope = createWalletBackupEnvelope(ENCRYPTED_VAULT, 1, '2026-03-03T12:00:00.000Z', 'test hint');
        const validated = validateWalletBackupEnvelope(envelope);
        expect(validated.hint).toBe('test hint');

        const parsed = parseWalletBackupJson(JSON.stringify(envelope));
        expect(parsed.hint).toBe('test hint');
    });

    it('validates envelope without hint (backward compat)', () => {
        const envelope = createWalletBackupEnvelope(ENCRYPTED_VAULT, 1, '2026-03-03T12:00:00.000Z');
        const validated = validateWalletBackupEnvelope(envelope);
        expect(validated.hint).toBeUndefined();
    });
});
