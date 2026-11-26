/** Width-aware SS58 truncation: pure logic + ResizeObserver-driven rendering. */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/preact';
import { TruncatedAddress, truncateAddressToChars } from '../TruncatedAddress';

const ELLIPSIS = '\u2026';
// 48-char SS58-like address (deterministic, length matters for the math).
const ADDR = '5FWwAwGuvJrf9bD8H6F5pXKLuZ1iVxGcVdr2bq9k3mNpQrS';

describe('truncateAddressToChars (pure)', () => {
    it('returns the full address when it already fits', () => {
        expect(truncateAddressToChars(ADDR, ADDR.length)).toBe(ADDR);
        expect(truncateAddressToChars(ADDR, ADDR.length + 10)).toBe(ADDR);
    });

    it('returns the full address when width is unusable', () => {
        expect(truncateAddressToChars(ADDR, 0)).toBe(ADDR);
        expect(truncateAddressToChars('', 5)).toBe('');
    });

    it('middle-truncates with head and tail derived from the char budget', () => {
        // maxChars 21 -> budget 20 -> head 10, tail 10
        const out = truncateAddressToChars(ADDR, 21);
        expect(out).toBe(`${ADDR.slice(0, 10)}${ELLIPSIS}${ADDR.slice(-10)}`);
        expect(out.includes(ELLIPSIS)).toBe(true);
    });

    it('keeps wider forms for wider budgets and narrower for narrower', () => {
        const wide = truncateAddressToChars(ADDR, 31); // budget 30 -> head 15, tail 15
        const narrow = truncateAddressToChars(ADDR, 11); // budget 10 -> head 5, tail 5
        expect(wide).toBe(`${ADDR.slice(0, 15)}${ELLIPSIS}${ADDR.slice(-15)}`);
        expect(narrow).toBe(`${ADDR.slice(0, 5)}${ELLIPSIS}${ADDR.slice(-5)}`);
        expect(wide.length).toBeGreaterThan(narrow.length);
    });

    it('never drops below the minimum readable sides even for tiny widths', () => {
        // maxChars 5 -> budget clamped to 8 -> head 4, tail 4
        const out = truncateAddressToChars(ADDR, 5);
        expect(out).toBe(`${ADDR.slice(0, 4)}${ELLIPSIS}${ADDR.slice(-4)}`);
    });
});

describe('TruncatedAddress (rendering)', () => {
    let resizeCallback: ResizeObserverCallback | null = null;
    const CHAR_WIDTH = 7;

    beforeEach(() => {
        resizeCallback = null;
        vi.stubGlobal(
            'ResizeObserver',
            class {
                constructor(cb: ResizeObserverCallback) {
                    resizeCallback = cb;
                }
                observe() {}
                disconnect() {}
                unobserve() {}
            },
        );
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
            font: '',
            measureText: (text: string) => ({ width: text.length * CHAR_WIDTH }),
        } as unknown as CanvasRenderingContext2D);
    });

    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    function triggerResize(width: number): void {
        act(() => {
            resizeCallback?.([{ contentRect: { width } } as ResizeObserverEntry], {} as ResizeObserver);
        });
    }

    it('renders a width-fitted middle truncation after measurement', () => {
        const { container } = render(<TruncatedAddress address={ADDR} />);
        // width 91 / charWidth 7 = 13 chars (below the cap) -> budget 12 -> head 6, tail 6
        triggerResize(91);
        const span = container.querySelector('.truncated-address') as HTMLElement;
        expect(span.textContent).toBe(`${ADDR.slice(0, 6)}${ELLIPSIS}${ADDR.slice(-6)}`);
    });

    it('caps the displayed length on wide containers instead of filling the width', () => {
        const { container } = render(<TruncatedAddress address={ADDR} />);
        // width 700 / charWidth 7 = 100 chars, but the cap clamps to MAX_CHARS (15) -> head 7, tail 7
        triggerResize(700);
        const span = container.querySelector('.truncated-address') as HTMLElement;
        expect(span.textContent).toBe(`${ADDR.slice(0, 7)}${ELLIPSIS}${ADDR.slice(-7)}`);
    });

    it('shows more characters as the container grows', () => {
        const { container } = render(<TruncatedAddress address={ADDR} />);
        triggerResize(77); // 11 chars -> head 5, tail 5
        const span = container.querySelector('.truncated-address') as HTMLElement;
        const narrow = span.textContent ?? '';
        triggerResize(217); // 31 chars -> head 15, tail 15
        const wide = span.textContent ?? '';
        expect(wide.length).toBeGreaterThan(narrow.length);
    });

    it('does not expose the address via a native title tooltip', () => {
        const { container } = render(<TruncatedAddress address={ADDR} />);
        const span = container.querySelector('.truncated-address') as HTMLElement;
        expect(span.getAttribute('title')).toBeNull();
    });
});
