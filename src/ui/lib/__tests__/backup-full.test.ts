/**
 * Unit tests for backup-full (src/ui/lib/__tests__/backup-full.test.ts).
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import {
    downloadWalletBackup,
    makeWalletBackupFilename,
    parseWalletBackupJson,
    validateWalletBackupEnvelope,
} from '../backup';
import type { EncryptedVault, WalletBackupEnvelope } from '../../../shared/types';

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

const ENVELOPE: WalletBackupEnvelope = {
    format: 'taoapp-wallet-backup',
    version: 1,
    createdAt: '2026-03-03T12:00:00.000Z',
    accountCount: 1,
    vault: ENCRYPTED_VAULT,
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

    it('builds wallet backup filename from date', () => {
        expect(makeWalletBackupFilename(new Date('2026-03-03T12:00:00.000Z'))).toBe(
            'taoswap-wallet-backup-2026-03-03.tawb',
        );
    });

    it('validates envelope and parses JSON', () => {
        expect(validateWalletBackupEnvelope(ENVELOPE)).toEqual(ENVELOPE);
        expect(parseWalletBackupJson(JSON.stringify(ENVELOPE))).toEqual(ENVELOPE);
    });

    it('rejects invalid backup data', () => {
        expect(() => parseWalletBackupJson('{"format":"other"}')).toThrow();
    });

    it('downloads wallet backup as JSON file', () => {
        downloadWalletBackup(ENVELOPE);

        const href = anchor.href as string;
        expect(href).toMatch(/^data:application\/octet-stream;charset=utf-8,/);
        const decoded = decodeURIComponent(href.replace('data:application/octet-stream;charset=utf-8,', ''));
        expect(JSON.parse(decoded)).toEqual(ENVELOPE);
        expect(anchor.download).toBe('taoswap-wallet-backup-2026-03-03.tawb');
        expect(appendChild).toHaveBeenCalledWith(anchor);
        expect(removeChild).toHaveBeenCalledWith(anchor);
    });

    it('downloads wallet backup with custom filename', () => {
        downloadWalletBackup(ENVELOPE, 'my-custom-backup');

        expect(anchor.download).toBe('my-custom-backup.tawb');
    });

    it('falls back to default filename when custom is empty', () => {
        downloadWalletBackup(ENVELOPE, '   ');

        expect(anchor.download).toBe('taoswap-wallet-backup-2026-03-03.tawb');
    });

    it('validates envelope with hint and round-trips through JSON', () => {
        const envelope = { ...ENVELOPE, hint: 'test hint' };
        const validated = validateWalletBackupEnvelope(envelope);
        expect(validated.hint).toBe('test hint');

        const parsed = parseWalletBackupJson(JSON.stringify(envelope));
        expect(parsed.hint).toBe('test hint');
    });

    it('validates envelope without hint (backward compat)', () => {
        const validated = validateWalletBackupEnvelope(ENVELOPE);
        expect(validated.hint).toBeUndefined();
    });
});
