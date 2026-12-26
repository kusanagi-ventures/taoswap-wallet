/**
 * TruncatedAddress — single source of truth for width-aware SS58 address display.
 *
 * The address is middle-truncated (head…tail) to the widest form that fits the
 * available width, recomputed on container resize. Until a measurement is
 * available (or when measurement is impossible), it degrades gracefully to a
 * fixed middle truncation identical to the previous behaviour.
 */
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { truncateMiddle } from '../lib/format';

const ELLIPSIS = '\u2026';
/** Minimum characters kept on each side when truncating, for readability. */
const MIN_SIDE_CHARS = 4;
/** Fixed truncation used before/without measurement (matches legacy behaviour). */
const FALLBACK_HEAD = 8;
const FALLBACK_TAIL = 6;
/**
 * Upper bound on displayed glyphs. Wide containers must not stretch the address
 * to their full width; this keeps a compact, consistent form (≈ head 7 / tail 7
 * incl. ellipsis), close to the fallback's 8/6.
 */
export const MAX_CHARS = FALLBACK_HEAD + FALLBACK_TAIL + ELLIPSIS.length;
/** Representative monospace glyph used to derive per-character width. */
const MEASURE_SAMPLE_CHAR = '0';

/**
 * Middle-truncates an address to fit within `maxChars` glyphs.
 * Returns the full address when it already fits or when `maxChars` is unusable.
 */
export function truncateAddressToChars(address: string, maxChars: number): string {
    if (!address || maxChars <= 0 || address.length <= maxChars) return address;
    const budget = Math.max(MIN_SIDE_CHARS * 2, maxChars - ELLIPSIS.length);
    const head = Math.ceil(budget / 2);
    const tail = Math.floor(budget / 2);
    if (head + tail >= address.length) return address;
    return `${address.slice(0, head)}${ELLIPSIS}${address.slice(address.length - tail)}`;
}

let measureCanvas: HTMLCanvasElement | null = null;

/** Measures the width of a single monospace glyph for the element's font. */
function measureCharWidth(el: HTMLElement): number {
    if (typeof document === 'undefined') return 0;
    if (!measureCanvas) measureCanvas = document.createElement('canvas');
    const ctx = measureCanvas.getContext('2d');
    if (!ctx) return 0;
    const cs = getComputedStyle(el);
    ctx.font = cs.font && cs.font.trim().length > 0 ? cs.font : `${cs.fontSize} ${cs.fontFamily}`;
    return ctx.measureText(MEASURE_SAMPLE_CHAR).width;
}

export interface TruncatedAddressProps {
    address: string;
    class?: string;
}

export function TruncatedAddress({ address, class: className }: TruncatedAddressProps) {
    const ref = useRef<HTMLSpanElement>(null);
    const [display, setDisplay] = useState(() => truncateMiddle(address, FALLBACK_HEAD, FALLBACK_TAIL));

    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;

        const applyWidth = (width: number) => {
            const charWidth = width > 0 ? measureCharWidth(el) : 0;
            if (width <= 0 || charWidth <= 0) {
                setDisplay(truncateMiddle(address, FALLBACK_HEAD, FALLBACK_TAIL));
                return;
            }
            const fit = Math.floor(width / charWidth);
            setDisplay(truncateAddressToChars(address, Math.min(fit, MAX_CHARS)));
        };

        applyWidth(el.clientWidth);

        if (typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver((entries) => {
            const entry = entries[0];
            if (entry) applyWidth(entry.contentRect.width);
        });
        observer.observe(el);
        return () => observer.disconnect();
    }, [address]);

    const cls = className ? `truncated-address ${className}` : 'truncated-address';
    return (
        <span ref={ref} class={cls}>
            {display}
        </span>
    );
}
