/**
 * Full-screen Matrix Rain overlay using the TAO currency symbol and hex characters.
 * Activated by Konami Code, auto-closes after a timeout or on click.
 * Shows a centered "CORTEX / WITH / heart" bitmap made of accent-coloured TAO symbols during the first wave.
 */
import { useEffect, useRef } from 'preact/hooks';
import { createPortal } from 'preact/compat';

const AUTO_CLOSE_MS = 10_000;
const FADE_OUT_MS = 1000;
const FRAME_INTERVAL_MS = 50;
const FONT_SIZE = 14;
const DROP_RESET_THRESHOLD = 0.975;
const OVERLAY_Z_INDEX = 10001;
const TAU_CHAR = '\u03c4';
const HEX_CHARS = '0123456789ABCDEF';
const ALL_CHARS = TAU_CHAR + HEX_CHARS;
const TAU_GLOW_BLUR = 8;
const FALLBACK_FONT = 'monospace';

const BITMAP_CELL = 10;
const BITMAP_PERSIST_FRAMES = 20;
const BITMAP_GAP_COLS = 1;
const BITMAP_GAP_ROWS = 2;
const BITMAP_GLOW_BLUR = 12;
const BITMAP_DROP_JITTER = 4;

const GLYPHS: Record<string, number[][]> = {
    C: [
        [0, 1, 1, 1, 0],
        [1, 0, 0, 0, 1],
        [1, 0, 0, 0, 0],
        [1, 0, 0, 0, 0],
        [1, 0, 0, 0, 0],
        [1, 0, 0, 0, 1],
        [0, 1, 1, 1, 0],
    ],
    O: [
        [0, 1, 1, 1, 0],
        [1, 0, 0, 0, 1],
        [1, 0, 0, 0, 1],
        [1, 0, 0, 0, 1],
        [1, 0, 0, 0, 1],
        [1, 0, 0, 0, 1],
        [0, 1, 1, 1, 0],
    ],
    R: [
        [1, 1, 1, 1, 0],
        [1, 0, 0, 0, 1],
        [1, 0, 0, 0, 1],
        [1, 1, 1, 1, 0],
        [1, 0, 1, 0, 0],
        [1, 0, 0, 1, 0],
        [1, 0, 0, 0, 1],
    ],
    T: [
        [1, 1, 1, 1, 1],
        [0, 0, 1, 0, 0],
        [0, 0, 1, 0, 0],
        [0, 0, 1, 0, 0],
        [0, 0, 1, 0, 0],
        [0, 0, 1, 0, 0],
        [0, 0, 1, 0, 0],
    ],
    E: [
        [1, 1, 1, 1, 1],
        [1, 0, 0, 0, 0],
        [1, 0, 0, 0, 0],
        [1, 1, 1, 1, 0],
        [1, 0, 0, 0, 0],
        [1, 0, 0, 0, 0],
        [1, 1, 1, 1, 1],
    ],
    X: [
        [1, 0, 0, 0, 1],
        [0, 1, 0, 1, 0],
        [0, 0, 1, 0, 0],
        [0, 0, 1, 0, 0],
        [0, 0, 1, 0, 0],
        [0, 1, 0, 1, 0],
        [1, 0, 0, 0, 1],
    ],
    W: [
        [1, 0, 0, 0, 1],
        [1, 0, 0, 0, 1],
        [1, 0, 0, 0, 1],
        [1, 0, 1, 0, 1],
        [1, 0, 1, 0, 1],
        [1, 1, 0, 1, 1],
        [1, 0, 0, 0, 1],
    ],
    I: [
        [1, 1, 1, 1, 1],
        [0, 0, 1, 0, 0],
        [0, 0, 1, 0, 0],
        [0, 0, 1, 0, 0],
        [0, 0, 1, 0, 0],
        [0, 0, 1, 0, 0],
        [1, 1, 1, 1, 1],
    ],
    H: [
        [1, 0, 0, 0, 1],
        [1, 0, 0, 0, 1],
        [1, 0, 0, 0, 1],
        [1, 1, 1, 1, 1],
        [1, 0, 0, 0, 1],
        [1, 0, 0, 0, 1],
        [1, 0, 0, 0, 1],
    ],
};

const GLYPH_WIDTH = 5;
const GLYPH_HEIGHT = 7;

const HEART_GLYPH: number[][] = [
    [0, 0, 1, 1, 0, 1, 1, 0, 0],
    [0, 1, 1, 1, 1, 1, 1, 1, 0],
    [1, 1, 1, 1, 1, 1, 1, 1, 1],
    [1, 1, 1, 1, 1, 1, 1, 1, 1],
    [0, 1, 1, 1, 1, 1, 1, 1, 0],
    [0, 0, 1, 1, 1, 1, 1, 0, 0],
    [0, 0, 0, 1, 1, 1, 0, 0, 0],
    [0, 0, 0, 0, 1, 0, 0, 0, 0],
];

const HEART_WIDTH = 9;
const HEART_HEIGHT = 8;

const BITMAP_LINES: { text: string; isHeart: boolean }[] = [
    { text: 'CORTEX', isHeart: false },
    { text: 'WITH', isHeart: false },
    { text: '', isHeart: true },
];

interface BitmapLayout {
    mask: Set<string>;
    startRow: number;
    endRow: number;
}

function computeBitmapLayout(canvasWidth: number, canvasHeight: number): BitmapLayout {
    const totalCols = Math.floor(canvasWidth / BITMAP_CELL);
    const totalRows = Math.floor(canvasHeight / BITMAP_CELL);
    const mask = new Set<string>();

    const lineWidths: number[] = BITMAP_LINES.map((line) =>
        line.isHeart ? HEART_WIDTH : line.text.length * GLYPH_WIDTH + (line.text.length - 1) * BITMAP_GAP_COLS,
    );
    const lineHeights: number[] = BITMAP_LINES.map((line) => (line.isHeart ? HEART_HEIGHT : GLYPH_HEIGHT));

    const blockHeight = lineHeights.reduce((sum, h) => sum + h, 0) + (BITMAP_LINES.length - 1) * BITMAP_GAP_ROWS;
    const firstRow = Math.floor((totalRows - blockHeight) / 2);
    let row = firstRow;

    for (let li = 0; li < BITMAP_LINES.length; li++) {
        const line = BITMAP_LINES[li];
        const startCol = Math.floor((totalCols - lineWidths[li]) / 2);

        if (line.isHeart) {
            for (let r = 0; r < HEART_HEIGHT; r++) {
                for (let c = 0; c < HEART_WIDTH; c++) {
                    if (HEART_GLYPH[r][c]) {
                        mask.add(`${startCol + c},${row + r}`);
                    }
                }
            }
            row += HEART_HEIGHT;
        } else {
            let col = startCol;
            for (let ci = 0; ci < line.text.length; ci++) {
                const glyph = GLYPHS[line.text[ci]];
                if (!glyph) {
                    col += GLYPH_WIDTH + BITMAP_GAP_COLS;
                    continue;
                }
                for (let r = 0; r < GLYPH_HEIGHT; r++) {
                    for (let c = 0; c < GLYPH_WIDTH; c++) {
                        if (glyph[r][c]) {
                            mask.add(`${col + c},${row + r}`);
                        }
                    }
                }
                col += GLYPH_WIDTH + BITMAP_GAP_COLS;
            }
            row += GLYPH_HEIGHT;
        }

        if (li < BITMAP_LINES.length - 1) row += BITMAP_GAP_ROWS;
    }

    return { mask, startRow: firstRow, endRow: row };
}

interface MatrixRainCanvasProps {
    open: boolean;
    onClose: () => void;
}

export function MatrixRainCanvas({ open, onClose }: MatrixRainCanvasProps) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose;

    useEffect(() => {
        if (!open) return;

        const canvas = canvasRef.current;
        if (!canvas) return;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        canvas.width = window.innerWidth;
        canvas.height = window.innerHeight;

        const rootStyle = getComputedStyle(document.documentElement);
        const monoFont = rootStyle.getPropertyValue('--font-mono').trim() || FALLBACK_FONT;
        const tauColor = rootStyle.getPropertyValue('--matrix-tau').trim();
        const hexColor = rootStyle.getPropertyValue('--matrix-code').trim();
        const fadeColor = rootStyle.getPropertyValue('--matrix-fade').trim();

        const columns = Math.floor(canvas.width / FONT_SIZE);
        const drops: number[] = Array.from({ length: columns }, () => 1);

        const bitmap = computeBitmapLayout(canvas.width, canvas.height);
        const bitmapCols = Math.floor(canvas.width / BITMAP_CELL);
        const bitmapDrops: number[] = Array.from(
            { length: bitmapCols },
            () => bitmap.startRow - Math.floor(Math.random() * BITMAP_DROP_JITTER),
        );
        const revealed: { x: number; y: number }[] = [];
        let allDropsFinished = false;
        let persistCounter = 0;

        const draw = () => {
            ctx.shadowBlur = 0;
            ctx.fillStyle = fadeColor;
            ctx.fillRect(0, 0, canvas.width, canvas.height);

            ctx.font = `${FONT_SIZE}px ${monoFont}`;

            for (let i = 0; i < drops.length; i++) {
                const char = ALL_CHARS[Math.floor(Math.random() * ALL_CHARS.length)];
                const isTau = char === TAU_CHAR;

                if (isTau) {
                    ctx.fillStyle = tauColor;
                    ctx.shadowColor = tauColor;
                    ctx.shadowBlur = TAU_GLOW_BLUR;
                } else {
                    ctx.fillStyle = hexColor;
                    ctx.shadowColor = 'transparent';
                    ctx.shadowBlur = 0;
                }

                ctx.fillText(char, i * FONT_SIZE, drops[i] * FONT_SIZE);

                if (drops[i] * FONT_SIZE > canvas.height && Math.random() > DROP_RESET_THRESHOLD) {
                    drops[i] = 0;
                }
                drops[i]++;
            }

            ctx.shadowBlur = 0;

            if (!allDropsFinished) {
                let finished = true;
                for (let c = 0; c < bitmapDrops.length; c++) {
                    if (bitmapDrops[c] < bitmap.endRow) {
                        bitmapDrops[c]++;
                        finished = false;
                        if (bitmap.mask.has(`${c},${bitmapDrops[c]}`)) {
                            revealed.push({
                                x: c * BITMAP_CELL,
                                y: bitmapDrops[c] * BITMAP_CELL,
                            });
                        }
                    }
                }
                if (finished) allDropsFinished = true;
            } else {
                persistCounter++;
            }

            if (revealed.length > 0 && persistCounter <= BITMAP_PERSIST_FRAMES) {
                ctx.font = `${BITMAP_CELL}px ${monoFont}`;
                ctx.fillStyle = tauColor;
                ctx.shadowColor = tauColor;
                ctx.shadowBlur = BITMAP_GLOW_BLUR;
                for (const pos of revealed) {
                    ctx.fillText(TAU_CHAR, pos.x, pos.y);
                }
                ctx.shadowBlur = 0;
            }
        };

        const animInterval = setInterval(draw, FRAME_INTERVAL_MS);
        const fadeTimer = setTimeout(() => {
            if (canvas) canvas.style.opacity = '0';
        }, AUTO_CLOSE_MS);
        const autoCloseTimer = setTimeout(() => onCloseRef.current(), AUTO_CLOSE_MS + FADE_OUT_MS);

        return () => {
            clearInterval(animInterval);
            clearTimeout(fadeTimer);
            clearTimeout(autoCloseTimer);
        };
    }, [open]);

    if (!open) return null;

    return createPortal(
        <canvas
            ref={canvasRef}
            onClick={onClose}
            style={{
                position: 'fixed',
                inset: 0,
                zIndex: OVERLAY_Z_INDEX,
                cursor: 'pointer',
                opacity: 1,
                transition: `opacity ${FADE_OUT_MS}ms ease-out`,
            }}
        />,
        document.body,
    );
}
