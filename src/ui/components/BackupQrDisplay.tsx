/**
 * Shows a wallet backup as a looping series of QR codes for TAOApp on a phone to collect.
 *
 * Separate from `QrPayloadDisplay` (the UOS signing frames) because the transfer contract needs
 * what that display does not give: text frames in byte mode, one QR version for the whole series
 * and an integer number of pixels per module, so every frame is the same crisp size. The frame
 * format itself lives in `domain/qr-transfer` (see docs/technical/qr-transfer.md).
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import QRCode from 'qrcode';
import { encodeQrTransferFrames } from '../../domain/qr-transfer';
import {
    QR_TRANSFER_CHUNK_BYTES,
    QR_TRANSFER_ERROR_CORRECTION,
    QR_TRANSFER_FRAME_INTERVAL_MS,
    QR_TRANSFER_MODULE_PX,
    QR_TRANSFER_QUIET_ZONE_MODULES,
    QR_TRANSFER_REDUCED_MOTION_INTERVAL_MS,
} from '../../shared/constants';
import { debug, errDetail } from '../../shared/logger';
import { useTranslation } from '../../i18n/useTranslation';
import { Spinner } from './ui';

/** Why the backup cannot be shown: it cannot be split into frames, or a frame cannot be drawn. */
export type BackupQrFailure = 'encode' | 'render';

interface BackupQrDisplayProps {
    /** The serialised backup envelope. */
    message: string;
    /** Called once when the backup cannot be shown as QR codes. */
    onError: (failure: BackupQrFailure) => void;
    /** Bytes per frame; the whole wallet uses the default, a single account a smaller one. */
    chunkBytes?: number;
}

/** The system's reduced-motion setting, where the window can report it. */
function reducedMotionQuery(): MediaQueryList | null {
    return typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
}

/** Frames are ASCII text; byte mode is forced so every frame encodes at the same density. */
function byteSegment(frame: string): QRCode.QRCodeSegment[] {
    return [{ data: new TextEncoder().encode(frame), mode: 'byte' }];
}

export function BackupQrDisplay({ message, onError, chunkBytes = QR_TRANSFER_CHUNK_BYTES }: BackupQrDisplayProps) {
    const { t } = useTranslation('settings');
    const [frames, setFrames] = useState<string[]>([]);
    const [frameIndex, setFrameIndex] = useState(0);
    const [hidden, setHidden] = useState(() => document.hidden);
    const [reducedMotion, setReducedMotion] = useState(() => reducedMotionQuery()?.matches ?? false);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const onErrorRef = useRef(onError);
    onErrorRef.current = onError;
    const failed = useRef(false);

    const fail = (failure: BackupQrFailure) => {
        if (failed.current) return;
        failed.current = true;
        onErrorRef.current(failure);
    };

    useEffect(() => {
        let cancelled = false;
        encodeQrTransferFrames(message, chunkBytes)
            .then((next) => {
                if (cancelled) return;
                setFrames(next);
                setFrameIndex(0);
            })
            .catch((err) => {
                debug('[BackupQr]', 'frame encoding failed', errDetail(err));
                if (!cancelled) fail('encode');
            });
        return () => {
            cancelled = true;
        };
    }, [message, chunkBytes]);

    // One version for the whole series, so the code never resizes. In byte mode the version
    // only grows with length, so the longest frame decides it — one encoding, not one per frame.
    const version = useMemo(() => {
        if (frames.length === 0) return 0;
        const longest = frames.reduce((a, b) => (b.length > a.length ? b : a));
        return QRCode.create(byteSegment(longest), { errorCorrectionLevel: QR_TRANSFER_ERROR_CORRECTION }).version;
    }, [frames]);

    // A hidden window shows nothing, so the loop stops instead of running unseen.
    useEffect(() => {
        const onVisibility = () => setHidden(document.hidden);
        document.addEventListener('visibilitychange', onVisibility);
        return () => document.removeEventListener('visibilitychange', onVisibility);
    }, []);

    // Reduced motion slows the loop instead of stopping it: the transfer still has to complete.
    useEffect(() => {
        const query = reducedMotionQuery();
        if (!query) return;
        const onChange = () => setReducedMotion(query.matches);
        query.addEventListener('change', onChange);
        return () => query.removeEventListener('change', onChange);
    }, []);

    useEffect(() => {
        if (frames.length <= 1 || hidden) return;
        const timer = setInterval(
            () => setFrameIndex((index) => (index + 1) % frames.length),
            reducedMotion ? QR_TRANSFER_REDUCED_MOTION_INTERVAL_MS : QR_TRANSFER_FRAME_INTERVAL_MS,
        );
        return () => clearInterval(timer);
    }, [frames, hidden, reducedMotion]);

    useEffect(() => {
        const canvas = canvasRef.current;
        const frame = frames[frameIndex];
        if (!canvas || !frame || version === 0) return;
        QRCode.toCanvas(canvas, byteSegment(frame), {
            version,
            errorCorrectionLevel: QR_TRANSFER_ERROR_CORRECTION,
            margin: QR_TRANSFER_QUIET_ZONE_MODULES,
            scale: QR_TRANSFER_MODULE_PX,
        }).catch((err) => {
            debug('[BackupQr]', 'QR render failed', errDetail(err));
            fail('render');
        });
    }, [frames, frameIndex, version]);

    if (frames.length === 0) {
        return (
            <div class="u-flex u-justify-center u-p-2">
                <Spinner />
            </div>
        );
    }

    return (
        <div class="u-flex u-flex-col u-gap-2">
            {/* Never shrunk or centred by flex: a clipped edge would cut a finder pattern. A code
                wider than the window scrolls instead. */}
            <div class="u-flex-shrink-0 u-overflow-auto u-p-2 u-r-lg" style={{ background: 'var(--qr-bg)' }}>
                {/* Pixelated: each module stays an exact square of whole CSS pixels. */}
                <canvas
                    ref={canvasRef}
                    role="img"
                    aria-label={t('transfer.qrImageLabel')}
                    style={{ imageRendering: 'pixelated', display: 'block', margin: '0 auto' }}
                />
            </div>
            {/* How many parts there are, not which one is on screen: frames change faster than
                anyone can read a counter, and the phone takes them in any order anyway. */}
            <span class="u-text-xs u-color-3 u-text-center" data-testid="backup-qr-parts">
                {t('transfer.parts', { count: frames.length })}
            </span>
        </div>
    );
}
