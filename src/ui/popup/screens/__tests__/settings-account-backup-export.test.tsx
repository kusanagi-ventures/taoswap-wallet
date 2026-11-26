// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../../i18n';
import { SettingsAccountBackupExport } from '../SettingsAccountBackupExport';

const { downloadWalletBackupMock, sendMessageMock } = vi.hoisted(() => ({
    downloadWalletBackupMock: vi.fn(),
    sendMessageMock: vi.fn(),
}));

vi.mock('../../../lib/api', () => ({ sendMessage: (...args: unknown[]) => sendMessageMock(...args) }));
vi.mock('../../../lib/backup', () => ({
    downloadWalletBackup: (...args: unknown[]) => downloadWalletBackupMock(...args),
    makeWalletBackupFilename: () => 'wallet-backup.tawb',
}));
vi.mock('../../../components/Header', () => ({
    Header: ({ title }: { title: string }) => <div>{title}</div>,
}));

beforeAll(async () => {
    await initLanguage();
});

beforeEach(() => {
    downloadWalletBackupMock.mockReset();
    sendMessageMock.mockReset();
});

afterEach(cleanup);

describe('SettingsAccountBackupExport', () => {
    it('renders the backup form directly in the screen content without a card wrapper', () => {
        const { container } = render(<SettingsAccountBackupExport />);
        const content = container.querySelector('.screen-content');

        expect(content).toBeTruthy();
        expect(content!.querySelector(':scope > .card')).toBeNull();
        expect(screen.getByRole('radiogroup', { name: 'Password mode' }).parentElement).toBe(content);
    });

    it('wires both password modes to one named radiogroup', () => {
        render(<SettingsAccountBackupExport />);

        expect(screen.getByRole('radiogroup', { name: 'Password mode' })).toBeTruthy();
        const walletMode = screen.getByRole('radio', { name: 'Use wallet password' });
        fireEvent.keyDown(walletMode, { key: 'ArrowRight' });

        expect(screen.getByRole('radio', { name: 'Use custom password' }).getAttribute('aria-checked')).toBe('true');
        expect(sendMessageMock).not.toHaveBeenCalled();
    });

    it('clears the current error on selected mode reselect without exporting or changing mode', async () => {
        sendMessageMock.mockRejectedValueOnce(new Error('Wrong password'));
        render(<SettingsAccountBackupExport />);

        fireEvent.input(screen.getByPlaceholderText('Enter wallet password'), { target: { value: 'wrong' } });
        fireEvent.click(screen.getByRole('button', { name: 'Create & Download Backup' }));
        await screen.findByText('Wrong password');
        sendMessageMock.mockClear();

        fireEvent.click(screen.getByRole('radio', { name: 'Use wallet password' }));

        await waitFor(() => expect(screen.queryByText('Wrong password')).toBeNull());
        expect(screen.getByRole('radio', { name: 'Use wallet password' }).getAttribute('aria-checked')).toBe('true');
        expect(sendMessageMock).not.toHaveBeenCalled();
        expect(downloadWalletBackupMock).not.toHaveBeenCalled();
    });
});
