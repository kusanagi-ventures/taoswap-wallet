/**
 * Camera-based QR code scanner using @zxing/browser.
 * Renders a video preview with an overlay and calls onScan with decoded text.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { BrowserQRCodeReader } from '@zxing/browser';
import { i18n } from '../../i18n';
import { debug, errDetail } from '../../shared/logger';

interface QrScannerProps {
    /** Called with the decoded QR text when a valid code is detected. */
    onScan: (data: string) => void;
    onError?: (error: Error) => void;
    width?: number;
    height?: number;
    active?: boolean;
}

export function QrScanner({ onScan, onError, width = 300, height = 300, active = true }: QrScannerProps) {
    const videoRef = useRef<HTMLVideoElement>(null);
    const readerRef = useRef<BrowserQRCodeReader | null>(null);
    const controlsRef = useRef<{ stop: () => void } | null>(null);
    const [cameraError, setCameraError] = useState<string | null>(null);

    useEffect(() => {
        if (!active) {
            controlsRef.current?.stop();
            controlsRef.current = null;
            return;
        }

        const reader = new BrowserQRCodeReader();
        readerRef.current = reader;

        let mounted = true;
        reader
            .decodeFromVideoDevice(undefined, videoRef.current!, (result, _error, controls) => {
                if (!mounted) {
                    controls.stop();
                    return;
                }
                controlsRef.current = controls;
                if (result) {
                    onScan(result.getText());
                }
            })
            .catch((err) => {
                debug('[QrScanner]', 'decodeFromVideoDevice failed', errDetail(err));
                if (!mounted) return;
                const error = err instanceof Error ? err : new Error(String(err));
                setCameraError(error.message);
                onError?.(error);
            });

        return () => {
            mounted = false;
            controlsRef.current?.stop();
            controlsRef.current = null;
        };
    }, [active]);

    if (cameraError) {
        return (
            <div
                class="u-flex u-items-center u-justify-center u-color-danger u-text-sm u-p-4 u-text-center"
                style={{ width, height }}
            >
                {i18n.t('common:qr.cameraUnavailable', { reason: cameraError })}
            </div>
        );
    }

    return (
        <div
            class="qr-scanner-container"
            style={{ position: 'relative', width, height, overflow: 'hidden', borderRadius: 'var(--r-lg)' }}
        >
            <video
                ref={videoRef}
                class="u-w-full u-h-full"
                style={{ objectFit: 'cover', transform: 'scaleX(-1)' }}
                muted
                playsInline
            />
            <div
                class="qr-scanner-overlay"
                style={{
                    position: 'absolute',
                    inset: 0,
                    border: '2px solid var(--accent)',
                    borderRadius: 'var(--r-lg)',
                    pointerEvents: 'none',
                }}
            />
        </div>
    );
}
