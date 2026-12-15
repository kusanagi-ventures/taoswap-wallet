/**
 * Popup screen: Settings — AccountTransfer. The wallet's encrypted backup as looping QR codes,
 * for the mobile app to scan (docs/technical/qr-transfer.md).
 */
import { BackupExport } from './SettingsAccountBackupExport';

export function SettingsAccountTransfer() {
    return <BackupExport mode="transfer" />;
}
