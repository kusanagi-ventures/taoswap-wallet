/**
 * Renders a UOS payload as one or more QR code frames (animated for multi-frame payloads).
 * Consumes a hex-encoded UOS payload and displays it as a sequence of QR images.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { hexToU8a } from '@polkadot/util';
import QRCode from 'qrcode';
import { createFrames } from '../../background/qr-signer/uos';
import { i18n } from '../../i18n';
import { catchDebug } from '../../shared/logger';

const DEFAULT_FRAME_INTERVAL_MS = 500;
export const QR_SIZE = 260;

interface QrPayloadDisplayProps {
    uosPayloadHex: string;
    frameIntervalMs?: number;
}

export function QrPayloadDisplay({
    uosPayloadHex,
    frameIntervalMs = DEFAULT_FRAME_INTERVAL_MS,
}: QrPayloadDisplayProps) {
    const [frames, setFrames] = useState<string[]>([]);
    const [frameIndex, setFrameIndex] = useState(0);
    const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

    useEffect(() => {
        let cancelled = false;
        const payload = hexToU8a(uosPayloadHex);
        const rawFrames = createFrames(payload);

        Promise.all(
            rawFrames.map((frame) =>
                QRCode.toDataURL([{ data: frame, mode: 'byte' }], {
                    width: QR_SIZE,
                    margin: 1,
                    errorCorrectionLevel: 'L',
                }),
            ),
        )
            .then((urls) => {
                if (!cancelled) {
                    setFrames(urls);
                    setFrameIndex(0);
                }
            })
            .catch(catchDebug('[QrPayload]', 'QR frame generation failed'));

        return () => {
            cancelled = true;
        };
    }, [uosPayloadHex]);

    useEffect(() => {
        if (intervalRef.current) clearInterval(intervalRef.current);

        if (frames.length <= 1) return;

        intervalRef.current = setInterval(() => {
            setFrameIndex((prev) => (prev + 1) % frames.length);
        }, frameIntervalMs);

        return () => {
            if (intervalRef.current) clearInterval(intervalRef.current);
        };
    }, [frames, frameIntervalMs]);

    if (frames.length === 0) {
        return (
            <div class="u-flex u-items-center u-justify-center u-color-3" style={{ width: QR_SIZE, height: QR_SIZE }}>
                {i18n.t('common:qr.generating')}
            </div>
        );
    }

    return (
        <div class="u-flex u-flex-col u-items-center u-gap-2">
            <div class="u-r-lg u-flex u-items-center u-justify-center u-p-2" style={{ background: 'var(--qr-bg)' }}>
                <img
                    src={frames[frameIndex]}
                    alt="QR code for signing"
                    width={QR_SIZE}
                    height={QR_SIZE}
                    style={{ display: 'block' }}
                />
            </div>
            {frames.length > 1 && (
                <span class="u-text-xs u-color-3">
                    {i18n.t('common:qr.frame', { index: frameIndex + 1, total: frames.length })}
                </span>
            )}
        </div>
    );
}
