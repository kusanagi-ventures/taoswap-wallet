// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { i18n, initLanguage } from '../../../../i18n';
import { SettingsAccountTransfer } from '../SettingsAccountTransfer';
import { SettingsAccountBackupExport } from '../SettingsAccountBackupExport';
import { SettingsAccountBackup } from '../SettingsAccountBackup';

vi.mock('../../../../shared/mobile-transfer', () => ({ MOBILE_TRANSFER_ENABLED: true }));

const { downloadWalletBackupMock, sendMessageMock, pushMock, popMock, encodeSpy } = vi.hoisted(() => ({
    downloadWalletBackupMock: vi.fn(),
    sendMessageMock: vi.fn(),
    pushMock: vi.fn(),
    popMock: vi.fn(),
    encodeSpy: vi.fn(),
}));

vi.mock('../../../lib/api', () => ({ sendMessage: (...args: unknown[]) => sendMessageMock(...args) }));
vi.mock('../../../lib/backup', () => ({
    downloadWalletBackup: (...args: unknown[]) => downloadWalletBackupMock(...args),
    makeWalletBackupFilename: () => 'wallet-backup.tawb',
}));
vi.mock('../../../lib/navigate', () => ({
    push: (...args: unknown[]) => pushMock(...args),
    pop: (...args: unknown[]) => popMock(...args),
}));
vi.mock('../../../../domain/qr-transfer', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../../domain/qr-transfer')>();
    return {
        // The spy may stand in for the encoder (a rejection), or just watch it.
        encodeQrTransferFrames: (message: string, chunkBytes: number) =>
            encodeSpy(message, chunkBytes) ?? actual.encodeQrTransferFrames(message, chunkBytes),
    };
});
vi.mock('../../../components/Header', () => ({
    Header: ({ title }: { title: string }) => <div>{title}</div>,
}));

if (!globalThis.crypto?.subtle) {
    Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

/** A stand-in envelope: the transfer only serialises and splits what `export_backup` returns. */
const BACKUP = { format: 'taoapp-wallet-backup', version: 1, payload: 'x'.repeat(1500) };
const PARTS = Math.ceil(new TextEncoder().encode(JSON.stringify(BACKUP)).length / 512);

beforeAll(async () => {
    await initLanguage();
});

beforeEach(() => {
    downloadWalletBackupMock.mockReset();
    sendMessageMock.mockReset();
    pushMock.mockReset();
    popMock.mockReset();
    encodeSpy.mockReset();
});

afterEach(cleanup);

async function showCodes(passwordMode: 'wallet' | 'custom' = 'wallet') {
    sendMessageMock.mockResolvedValueOnce(BACKUP);
    render(<SettingsAccountTransfer />);
    if (passwordMode === 'custom') {
        fireEvent.click(screen.getByRole('radio', { name: 'Use custom password' }));
        fireEvent.input(screen.getByPlaceholderText('Create backup password'), { target: { value: 'Backup#123' } });
        fireEvent.input(screen.getByPlaceholderText('Confirm backup password'), { target: { value: 'Backup#123' } });
    }
    fireEvent.input(screen.getByPlaceholderText('Enter wallet password'), { target: { value: 'pw' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show QR Codes' }));
    return screen.findByTestId('backup-qr-parts');
}

describe('Transfer to mobile', () => {
    it('has its own row on the Backup & Restore page', () => {
        render(<SettingsAccountBackup />);
        fireEvent.click(screen.getByText('Transfer to mobile'));
        expect(pushMock).toHaveBeenCalledWith('settings-account-transfer');
    });

    it('asks only what a transfer needs: no file name, no network note, no password hint', () => {
        render(<SettingsAccountTransfer />);
        expect(screen.getByText('Transfer to mobile')).toBeTruthy();
        expect(screen.queryByText('FILENAME (OPTIONAL)')).toBeNull();
        expect(screen.queryByText(/network data for Finney/)).toBeNull();
        expect(screen.queryByText('PASSWORD HINT (OPTIONAL)')).toBeNull();
        // The screen-share warning sits by the button that shows the codes: the moment it is about.
        const warning = screen.getByText(/screen share/);
        expect(warning.closest('.screen-footer')).toBeTruthy();
    });

    it('shows the backup as QR codes with the two steps and how many parts loop', async () => {
        const parts = await showCodes();

        expect(parts.textContent).toBe(`Parts in the loop: ${PARTS}`);
        expect(sendMessageMock).toHaveBeenCalledWith('export_backup', { password: 'pw' });
        expect(downloadWalletBackupMock).not.toHaveBeenCalled();
        expect(
            screen.getByText(
                'In the mobile app, tap Transfer from extension when adding an account, or in its backup settings.',
            ),
        ).toBeTruthy();
        expect(screen.getByText(/asks for the “Extension password”, enter your wallet password/)).toBeTruthy();
        // Said once, beside the button that showed them; the codes' screen keeps to the codes.
        expect(screen.queryByText(/screen share/)).toBeNull();
        // The codes carry the envelope as compact JSON (docs/technical/qr-transfer.md).
        expect(encodeSpy).toHaveBeenCalledWith(JSON.stringify(BACKUP), 512);
    });

    it('names the backup password when one was set for the transfer', async () => {
        await showCodes('custom');
        expect(screen.getByText(/“Extension password”, enter the backup password you just set/)).toBeTruthy();
        expect(sendMessageMock).toHaveBeenCalledWith('export_backup', {
            password: 'pw',
            customPassword: 'Backup#123',
        });
    });

    it('leaves the transfer on Done', async () => {
        await showCodes();
        fireEvent.click(screen.getByRole('button', { name: 'Done' }));
        expect(popMock).toHaveBeenCalledTimes(1);
    });

    it('keeps the form and shows the reason when the export is refused', async () => {
        sendMessageMock.mockRejectedValueOnce(new Error('Invalid password.'));
        render(<SettingsAccountTransfer />);
        fireEvent.input(screen.getByPlaceholderText('Enter wallet password'), { target: { value: 'bad' } });
        fireEvent.click(screen.getByRole('button', { name: 'Show QR Codes' }));

        expect(await screen.findByText('Invalid password.')).toBeTruthy();
        expect(screen.queryByTestId('backup-qr-parts')).toBeNull();
    });

    it('says a backup is too large for codes on its own line, not on the password field', async () => {
        sendMessageMock.mockResolvedValueOnce(BACKUP);
        encodeSpy.mockImplementationOnce(() =>
            Promise.reject(new Error('QR transfer message exceeds what the mobile app accepts.')),
        );
        render(<SettingsAccountTransfer />);
        fireEvent.input(screen.getByPlaceholderText('Enter wallet password'), { target: { value: 'pw' } });
        fireEvent.click(screen.getByRole('button', { name: 'Show QR Codes' }));

        expect((await screen.findByRole('alert')).textContent).toBe(
            'This backup is too large for QR codes. Use “Backup Wallet” to save it as a file.',
        );
        expect(screen.queryByTestId('backup-qr-parts')).toBeNull();
    });

    it('points to the single-account transfer, by the names its screen and menu item carry', () => {
        render(<SettingsAccountTransfer />);
        expect(screen.getByText('Open “Manage accounts” and choose “Transfer to mobile” in its menu.')).toBeTruthy();
        fireEvent.click(screen.getByText('Only one account?'));
        expect(pushMock).toHaveBeenCalledWith('accounts');
    });

    it('follows a rename of that screen or menu item', () => {
        const screenName = i18n.t('accounts:title');
        const action = i18n.t('accounts:menu.transferToMobile');
        i18n.addResource('en', 'accounts', 'title', 'Your accounts');
        i18n.addResource('en', 'accounts', 'menu.transferToMobile', 'Send to phone');
        try {
            render(<SettingsAccountTransfer />);
            expect(screen.getByText('Open “Your accounts” and choose “Send to phone” in its menu.')).toBeTruthy();
        } finally {
            i18n.addResource('en', 'accounts', 'title', screenName);
            i18n.addResource('en', 'accounts', 'menu.transferToMobile', action);
        }
    });

    it('leaves the backup file screen about files only', async () => {
        sendMessageMock.mockResolvedValueOnce(BACKUP);
        render(<SettingsAccountBackupExport />);
        expect(screen.queryByRole('radio', { name: /QR/ })).toBeNull();
        expect(screen.queryByText('Only one account?')).toBeNull();

        fireEvent.input(screen.getByPlaceholderText('Enter wallet password'), { target: { value: 'pw' } });
        fireEvent.click(screen.getByRole('button', { name: 'Create & Download Backup' }));

        await waitFor(() => expect(downloadWalletBackupMock).toHaveBeenCalledWith(BACKUP, undefined));
        expect(screen.queryByTestId('backup-qr-parts')).toBeNull();
    });
});

it('names the v2 recipient requirement without changing QR framing', async () => {
    sendMessageMock.mockResolvedValueOnce({ ...BACKUP, version: 2 });
    render(<SettingsAccountTransfer />);
    fireEvent.input(screen.getByPlaceholderText('Enter wallet password'), { target: { value: 'pw' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show QR Codes' }));
    await screen.findByText(/recipient that supports format v2/);
    expect(await screen.findByTestId('backup-qr-parts')).toBeTruthy();
});
