/**
 * Unit tests for QrSigningFlow component.
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../i18n';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';

beforeAll(async () => {
    await initLanguage();
});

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

vi.mock('../qr-signature-parser', () => ({
    processScannedSignature: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../lib/vault-scan', () => ({
    openCameraAuth: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../shared/logger', () => ({
    debug: vi.fn(),
    error: vi.fn(),
    errDetail: vi.fn((err: unknown) => err),
    catchDebug: vi.fn((_t: string, _m: string, fallback?: (e: unknown) => void) => (e: unknown) => {
        fallback?.(e);
    }),
}));

vi.mock('../../../shared/vault-settings', () => ({
    isVaultV7Enabled: vi.fn().mockResolvedValue(false),
    setVaultV7Enabled: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../../shared/logger', () => ({
    debug: vi.fn(),
    error: vi.fn(),
    errDetail: vi.fn((err: unknown) => err),
    catchDebug: vi.fn((_t: string, _m: string, fallback?: (e: unknown) => void) => (e: unknown) => {
        fallback?.(e);
    }),
}));

import { QrSigningFlow } from '../QrSigningFlow';
import { processScannedSignature } from '../qr-signature-parser';
import { openCameraAuth } from '../../lib/vault-scan';

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    cameraCallback = null;
    cameraReject = null;
});

describe('QrSigningFlow', () => {
    const defaultProps = {
        uosPayloadHex: '0x53ff01aabbccdd',
        requestId: 'req-123',
        onCancel: vi.fn(),
        onBack: vi.fn(),
    };

    it('renders display step with QR and "Scan signed QR" button', () => {
        render(<QrSigningFlow {...defaultProps} />);
        expect(screen.getByText('Scan this QR code with your Polkadot Vault device.')).toBeTruthy();
        expect(screen.getByText('Scan signed QR')).toBeTruthy();
        expect(screen.getByText('Back')).toBeTruthy();
    });

    it('transitions to scan-inline when "Scan signed QR" is clicked', () => {
        render(<QrSigningFlow {...defaultProps} />);
        fireEvent.click(screen.getByText('Scan signed QR'));

        expect(screen.getByText('Scan the signed QR code from your Polkadot Vault.')).toBeTruthy();
        expect(screen.getByText('Cancel')).toBeTruthy();
    });

    it('falls back to camera auth tab on camera error', async () => {
        render(<QrSigningFlow {...defaultProps} />);
        fireEvent.click(screen.getByText('Scan signed QR'));

        cameraReject?.(new Error('Camera denied'));

        await vi.waitFor(() => {
            expect(openCameraAuth).toHaveBeenCalled();
        });
        expect(
            screen.getByText(
                'Camera authorization is required. Please authorize camera access in the opened tab, then try scanning again.',
            ),
        ).toBeTruthy();
        expect(screen.getByText('Try again')).toBeTruthy();
        expect(screen.getByText('Authorize camera')).toBeTruthy();
    });

    it('calls onBack from display step', () => {
        render(<QrSigningFlow {...defaultProps} />);
        fireEvent.click(screen.getByText('Back'));
        expect(defaultProps.onBack).toHaveBeenCalled();
    });

    it('calls onCancel from scan-inline step', () => {
        const onCancel = vi.fn();
        render(<QrSigningFlow {...defaultProps} onCancel={onCancel} />);
        fireEvent.click(screen.getByText('Scan signed QR'));
        fireEvent.click(screen.getByText('Cancel'));
        expect(onCancel).toHaveBeenCalled();
    });

    it('shows submitting state when signature is scanned', async () => {
        render(<QrSigningFlow {...defaultProps} />);
        fireEvent.click(screen.getByText('Scan signed QR'));

        const mockControls = { stop: vi.fn() };
        cameraCallback?.({ getText: () => '0x01' + 'ab'.repeat(64) }, null, mockControls);

        await vi.waitFor(() => {
            expect(screen.getByText('Submitting signature...')).toBeTruthy();
        });

        expect(processScannedSignature).toHaveBeenCalledWith('0x01' + 'ab'.repeat(64), 'req-123');
    });

    it('shows scan-error when processScannedSignature rejects', async () => {
        vi.mocked(processScannedSignature).mockRejectedValueOnce(new Error('Bad signature'));

        render(<QrSigningFlow {...defaultProps} />);
        fireEvent.click(screen.getByText('Scan signed QR'));

        const mockControls = { stop: vi.fn() };
        cameraCallback?.({ getText: () => '0xbad' }, null, mockControls);

        await vi.waitFor(() => {
            expect(screen.getByText('Bad signature')).toBeTruthy();
        });

        expect(screen.getByText('Try again')).toBeTruthy();
    });

    it('returns to scan-inline when "Try again" is clicked from error', async () => {
        vi.mocked(processScannedSignature).mockRejectedValueOnce(new Error('Bad QR'));

        render(<QrSigningFlow {...defaultProps} />);
        fireEvent.click(screen.getByText('Scan signed QR'));

        const mockControls = { stop: vi.fn() };
        cameraCallback?.({ getText: () => '0xbad' }, null, mockControls);

        await vi.waitFor(() => {
            expect(screen.getByText('Try again')).toBeTruthy();
        });

        fireEvent.click(screen.getByText('Try again'));
        expect(screen.getByText('Scan the signed QR code from your Polkadot Vault.')).toBeTruthy();
    });

    describe('scan-opened step', () => {
        it('"Try again" returns to scan-inline', async () => {
            render(<QrSigningFlow {...defaultProps} />);
            fireEvent.click(screen.getByText('Scan signed QR'));

            cameraReject?.(new Error('Camera denied'));

            await vi.waitFor(() => {
                expect(screen.getByText('Try again')).toBeTruthy();
            });

            fireEvent.click(screen.getByText('Try again'));
            expect(screen.getByText('Scan the signed QR code from your Polkadot Vault.')).toBeTruthy();
        });

        it('"Authorize camera" re-opens auth tab', async () => {
            render(<QrSigningFlow {...defaultProps} />);
            fireEvent.click(screen.getByText('Scan signed QR'));

            cameraReject?.(new Error('Camera denied'));

            await vi.waitFor(() => {
                expect(screen.getByText('Authorize camera')).toBeTruthy();
            });

            vi.mocked(openCameraAuth).mockClear();
            fireEvent.click(screen.getByText('Authorize camera'));
            expect(openCameraAuth).toHaveBeenCalled();
        });

        it('"Cancel" calls onCancel', async () => {
            const onCancel = vi.fn();
            render(<QrSigningFlow {...defaultProps} onCancel={onCancel} />);
            fireEvent.click(screen.getByText('Scan signed QR'));

            cameraReject?.(new Error('Camera denied'));

            await vi.waitFor(() => {
                expect(screen.getByText('Authorize camera')).toBeTruthy();
            });

            // There are multiple "Cancel" buttons on this step; get the last one
            const cancelButtons = screen.getAllByText('Cancel');
            fireEvent.click(cancelButtons[cancelButtons.length - 1]);
            expect(onCancel).toHaveBeenCalled();
        });
    });
});
