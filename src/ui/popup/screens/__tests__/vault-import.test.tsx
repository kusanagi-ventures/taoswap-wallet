/**
 * Unit tests for VaultImport component (Polkadot Vault hub with inline scanning).
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { truncateMiddle } from '../../../../shared/utils';
import { initLanguage } from '../../../../i18n';

type CameraResultCb = (
    result: { getText: () => string } | null,
    error: unknown,
    controls: { stop: () => void },
) => void;

let cameraCallback: CameraResultCb | null = null;
let cameraReject: ((err: Error) => void) | null = null;

vi.mock('@zxing/browser', () => {
    return {
        BrowserQRCodeReader: function BrowserQRCodeReader() {
            return {
                decodeFromVideoDevice: vi
                    .fn()
                    .mockImplementation((_deviceId: unknown, _video: unknown, cb: CameraResultCb) => {
                        cameraCallback = cb;
                        return new Promise<void>((_resolve, reject) => {
                            cameraReject = reject;
                        });
                    }),
            };
        },
    };
});

const {
    popMock,
    pushMock,
    navigateToAccountByAddressMock,
    sendMessageMock,
    openCameraAuthMock,
    parseAddressQrMock,
    walletStateSig,
} = vi.hoisted(() => {
    const { signal: sig } = require('@preact/signals') as typeof import('@preact/signals');
    return {
        popMock: vi.fn(),
        pushMock: vi.fn(),
        navigateToAccountByAddressMock: vi.fn(),
        sendMessageMock: vi.fn(),
        openCameraAuthMock: vi.fn().mockResolvedValue(undefined),
        parseAddressQrMock: vi.fn(),
        walletStateSig: sig({ accounts: [] as unknown[], network: null }),
    };
});

vi.mock('../../../lib/navigate', async (importOriginal) => {
    const mod = await importOriginal<typeof import('../../../lib/navigate')>();
    return {
        ...mod,
        pop: (...args: unknown[]) => popMock(...args),
        push: (...args: unknown[]) => pushMock(...args),
    };
});

vi.mock('../../../lib/account-navigation', () => ({
    navigateToAccountByAddress: (...args: unknown[]) => navigateToAccountByAddressMock(...args),
}));

vi.mock('../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../lib/vault-scan', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../lib/vault-scan')>();
    return {
        ...actual,
        openCameraAuth: (...args: unknown[]) => openCameraAuthMock(...args),
    };
});

vi.mock('../../../lib/store', () => ({
    walletState: walletStateSig,
}));

vi.mock('../../../../background/qr-signer/uos', () => ({
    parseAddressQr: (...args: unknown[]) => parseAddressQrMock(...args),
}));

vi.mock('../../../../shared/logger', () => ({
    debug: vi.fn(),
    error: vi.fn(),
    errDetail: vi.fn((err: unknown) => err),
    catchDebug: vi.fn((_t: string, _m: string, fallback?: (e: unknown) => void) => (e: unknown) => {
        fallback?.(e);
    }),
}));

import { VaultImport } from '../VaultImport';

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    cameraCallback = null;
    cameraReject = null;
    walletStateSig.value = { accounts: [] as unknown[], network: null };
});

describe('VaultImport', () => {
    beforeAll(async () => {
        await initLanguage();
    });

    it('renders hub with all cards', () => {
        render(<VaultImport />);
        expect(screen.getByText('Add Polkadot Vault Account')).toBeTruthy();
        expect(screen.getByText('Scan QR code to import a Vault account')).toBeTruthy();
        expect(screen.getByText('Add new network to app')).toBeTruthy();
        expect(screen.getByText('Authorize Camera')).toBeTruthy();
    });

    it('"Add Polkadot Vault Account" transitions to scan', () => {
        render(<VaultImport />);
        fireEvent.click(screen.getByText('Add Polkadot Vault Account'));
        expect(
            screen.getByText('Open Polkadot Vault, select your key, and tap "Show QR Address" to display it.'),
        ).toBeTruthy();
    });

    it('camera error opens auth tab and shows camera-error UI', async () => {
        render(<VaultImport />);
        fireEvent.click(screen.getByText('Add Polkadot Vault Account'));

        cameraReject?.(new Error('NotAllowedError: Permission denied'));

        await vi.waitFor(() => {
            expect(openCameraAuthMock).toHaveBeenCalled();
        });

        expect(screen.getByText('Try again')).toBeTruthy();
        expect(screen.getByText('Authorize camera')).toBeTruthy();
        expect(screen.getByText(/camera access/i)).toBeTruthy();
    });

    it('camera-error "Try again" returns to scan', async () => {
        render(<VaultImport />);
        fireEvent.click(screen.getByText('Add Polkadot Vault Account'));

        cameraReject?.(new Error('Camera denied'));

        await vi.waitFor(() => {
            expect(screen.getByText('Try again')).toBeTruthy();
        });

        fireEvent.click(screen.getByText('Try again'));
        expect(
            screen.getByText('Open Polkadot Vault, select your key, and tap "Show QR Address" to display it.'),
        ).toBeTruthy();
    });

    it('successful scan transitions to confirm', async () => {
        parseAddressQrMock.mockReturnValue({
            address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
            publicKeyHex: '0xd43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d',
            cryptoType: 'sr25519',
            genesisHash: '0x1234',
        });

        render(<VaultImport />);
        fireEvent.click(screen.getByText('Add Polkadot Vault Account'));

        const mockControls = { stop: vi.fn() };
        cameraCallback?.({ getText: () => 'substrate:5Grw:0x1234' }, null, mockControls);

        await vi.waitFor(() => {
            expect(
                screen.getByText(truncateMiddle('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY', 12, 10)),
            ).toBeTruthy();
        });

        expect(screen.getByText('Add vault account')).toBeTruthy();
    });

    it('parseAddressQr returning null shows error', async () => {
        parseAddressQrMock.mockReturnValue(null);

        render(<VaultImport />);
        fireEvent.click(screen.getByText('Add Polkadot Vault Account'));

        const mockControls = { stop: vi.fn() };
        cameraCallback?.({ getText: () => 'invalid-qr' }, null, mockControls);

        await vi.waitFor(() => {
            expect(screen.getByText(/Could not parse Vault account QR code/)).toBeTruthy();
        });
    });

    it('adds the account and moves nothing once it was left', async () => {
        let answer!: (state: unknown) => void;
        sendMessageMock.mockReturnValue(new Promise((resolve) => (answer = resolve)));
        parseAddressQrMock.mockReturnValue({ address: '5Grw', publicKeyHex: '0xabcd', cryptoType: 'sr25519' });
        const { unmount } = render(<VaultImport />);
        fireEvent.click(screen.getByText('Add Polkadot Vault Account'));
        cameraCallback?.({ getText: () => 'substrate:5Grw:0x1234' }, null, { stop: vi.fn() });
        fireEvent.click(await screen.findByText('Add vault account'));
        unmount();
        await act(async () => answer({ accounts: [{ address: '5Grw' }], network: null }));
        expect(sendMessageMock).toHaveBeenCalledWith('add_qr_signer_account', expect.anything());
        expect(navigateToAccountByAddressMock).not.toHaveBeenCalled();
    });

    it('save calls add_qr_signer_account with correct payload', async () => {
        const mockState = { accounts: [{ address: '5Grw' }], network: null };
        sendMessageMock.mockResolvedValue(mockState);
        parseAddressQrMock.mockReturnValue({
            address: '5Grw',
            publicKeyHex: '0xabcd',
            cryptoType: 'sr25519',
            genesisHash: '0x1234',
        });

        render(<VaultImport />);
        fireEvent.click(screen.getByText('Add Polkadot Vault Account'));

        const mockControls = { stop: vi.fn() };
        cameraCallback?.({ getText: () => 'substrate:5Grw:0x1234' }, null, mockControls);

        await vi.waitFor(() => {
            expect(screen.getByText('Add vault account')).toBeTruthy();
        });

        fireEvent.click(screen.getByText('Add vault account'));

        await vi.waitFor(() => {
            expect(sendMessageMock).toHaveBeenCalledWith('add_qr_signer_account', {
                address: '5Grw',
                publicKeyHex: '0xabcd',
                cryptoType: 'sr25519',
                genesisHash: '0x1234',
                label: 'Vault Account 1',
            });
        });

        await vi.waitFor(() => {
            expect(navigateToAccountByAddressMock).toHaveBeenCalledWith([{ address: '5Grw' }], '5Grw');
        });

        expect(walletStateSig.value).toEqual(mockState);
    });

    it('shows error when scanned account already exists', async () => {
        walletStateSig.value = {
            accounts: [{ address: '5Grw', signer: { kind: 'qr_signer' } }],
            network: null,
        };
        parseAddressQrMock.mockReturnValue({
            address: '5Grw',
            publicKeyHex: '0xabcd',
            cryptoType: 'sr25519',
            genesisHash: '0x1234',
        });

        render(<VaultImport />);
        fireEvent.click(screen.getByText('Add Polkadot Vault Account'));

        const mockControls = { stop: vi.fn() };
        cameraCallback?.({ getText: () => 'substrate:5Grw:0x1234' }, null, mockControls);

        await vi.waitFor(() => {
            expect(screen.getByText(/already exists/)).toBeTruthy();
        });

        expect(screen.getByText('Add vault account')).toBeTruthy();
        const btn = screen.getByText('Add vault account').closest('button');
        expect(btn?.disabled).toBe(true);
    });

    it('save error shows error stage', async () => {
        sendMessageMock.mockRejectedValue(new Error('Network error'));
        parseAddressQrMock.mockReturnValue({
            address: '5Grw',
            publicKeyHex: '0xabcd',
            cryptoType: 'sr25519',
            genesisHash: '0x1234',
        });

        render(<VaultImport />);
        fireEvent.click(screen.getByText('Add Polkadot Vault Account'));

        const mockControls = { stop: vi.fn() };
        cameraCallback?.({ getText: () => 'substrate:5Grw:0x1234' }, null, mockControls);

        await vi.waitFor(() => {
            expect(screen.getByText('Add vault account')).toBeTruthy();
        });

        fireEvent.click(screen.getByText('Add vault account'));

        await vi.waitFor(() => {
            expect(screen.getByText('Network error')).toBeTruthy();
        });

        expect(screen.getByText('Try Again')).toBeTruthy();
    });
});
