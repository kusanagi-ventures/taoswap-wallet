/**
 * Popup screen: Settings — AccountTransfer. The wallet's encrypted backup as looping QR codes,
 * for TAOApp on a phone to scan (docs/technical/qr-transfer.md).
 */
import { BackupExport } from './SettingsAccountBackupExport';

export function SettingsAccountTransfer() {
    return <BackupExport mode="transfer" />;
}
