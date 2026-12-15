import { VAULT_PLAINTEXT_VERSION } from '../../shared/constants';
/**
 * Popup client utilities: backup.
 */
import { validateEncryptedVault } from '../../shared/guards';
import { debug, errDetail } from '../../shared/logger';
import type { EncryptedVault, WalletBackupEnvelope } from '../../shared/types';

export const WALLET_BACKUP_FORMAT = 'taoapp-wallet-backup';
export const WALLET_BACKUP_VERSION = 1;

export function createWalletBackupEnvelope(
    vault: EncryptedVault,
    accountCount: number,
    createdAt = new Date().toISOString(),
    hint?: string,
): WalletBackupEnvelope {
    const envelope: WalletBackupEnvelope = {
        format: WALLET_BACKUP_FORMAT,
        version: WALLET_BACKUP_VERSION,
        createdAt,
        accountCount: Math.max(0, Math.floor(accountCount)),
        vault,
    };
    if (hint?.trim()) envelope.hint = hint.trim();
    return envelope;
}

export function makeWalletBackupFilename(createdAt: Date | string = new Date()): string {
    const date = createdAt instanceof Date ? createdAt : new Date(createdAt);
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    return `taoswap-wallet-backup-${yyyy}-${mm}-${dd}.tawb`;
}

function downloadBlob(content: string, fileName: string): void {
    const a = document.createElement('a');
    a.href = `data:application/octet-stream;charset=utf-8,${encodeURIComponent(content)}`;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
}

export function downloadWalletBackup(envelope: WalletBackupEnvelope, fileName?: string): void {
    const content = `${JSON.stringify(envelope, null, 2)}\n`;
    const name = fileName?.trim() ? `${fileName.trim()}.tawb` : makeWalletBackupFilename(envelope.createdAt);
    downloadBlob(content, name);
}

export function validateWalletBackupEnvelope(value: unknown): WalletBackupEnvelope {
    if (!value || typeof value !== 'object') {
        throw new Error('Backup file is invalid.');
    }

    const candidate = value as Partial<WalletBackupEnvelope>;
    if (candidate.format !== WALLET_BACKUP_FORMAT) {
        throw new Error('Unsupported backup format.');
    }
    if (candidate.version !== WALLET_BACKUP_VERSION && candidate.version !== VAULT_PLAINTEXT_VERSION) {
        throw new Error('Unsupported backup version.');
    }
    if (typeof candidate.createdAt !== 'string' || !candidate.createdAt.trim()) {
        throw new Error('Backup file is invalid.');
    }
    if (!Number.isInteger(candidate.accountCount) || (candidate.accountCount ?? -1) < 0) {
        throw new Error('Backup file is invalid.');
    }

    const vault = validateEncryptedVault(candidate.vault);
    const envelope: WalletBackupEnvelope = {
        format: WALLET_BACKUP_FORMAT,
        version: candidate.version,
        createdAt: candidate.createdAt!,
        accountCount: Number(candidate.accountCount),
        vault,
    };
    if (typeof candidate.hint === 'string' && candidate.hint.trim()) {
        envelope.hint = candidate.hint.trim();
    }
    return envelope;
}

export function parseWalletBackupJson(json: string): WalletBackupEnvelope {
    try {
        const parsed = JSON.parse(json) as unknown;
        return validateWalletBackupEnvelope(parsed);
    } catch (error) {
        debug('[backup]', 'parse wallet backup failed', errDetail(error));
        if (error instanceof Error && error.message.includes('backup')) {
            throw error;
        }
        throw new Error('Backup file is invalid.');
    }
}

export async function parseWalletBackupFile(file: File): Promise<WalletBackupEnvelope> {
    const text = await file.text();
    return parseWalletBackupJson(text);
}
