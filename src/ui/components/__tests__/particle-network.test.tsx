/** Tests for ParticleNetwork: pure functions, motion accessibility, DPI, and observable behavior. */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/preact';
import { ParticleNetwork, computeParticleCount, envelopeFade, canSpawnTint } from '../ParticleNetwork';

interface RafQueue {
    callbacks: Map<number, FrameRequestCallback>;
    flush: () => void;
}

let raf: RafQueue;
let resizeCallback: ResizeObserverCallback | null = null;
let reduceMotionMatches = false;

function mockMatchMedia(): void {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('prefers-reduced-motion') ? reduceMotionMatches : false,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        onchange: null,
        dispatchEvent: vi.fn(),
    }));
}

function triggerResize(width: number, height: number): void {
    resizeCallback?.([{ contentRect: { width, height } } as ResizeObserverEntry], {} as ResizeObserver);
    raf.flush();
}

beforeEach(() => {
    reduceMotionMatches = false;
    resizeCallback = null;

    let nextId = 1;
    raf = { callbacks: new Map(), flush: () => {} };
    raf.flush = () => {
        const pending = Array.from(raf.callbacks.entries());
        raf.callbacks.clear();
        for (const [, cb] of pending) cb(performance.now());
    };
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
        const id = nextId++;
        raf.callbacks.set(id, cb);
        return id;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => raf.callbacks.delete(id));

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

    const ctxStub = new Proxy(
        {},
        {
            get: () => () => undefined,
            set: () => true,
        },
    ) as unknown as CanvasRenderingContext2D;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctxStub as never);
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({
        getPropertyValue: () => '#ffffff',
    } as unknown as CSSStyleDeclaration);

    mockMatchMedia();
});

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('computeParticleCount', () => {
    const REF = 380 * 600;

    it('returns BASE_PARTICLE_COUNT at the canonical surface', () => {
        expect(computeParticleCount(REF, REF)).toBe(29);
    });

    it('grows with the surface, bounded by MIN and MAX', () => {
        const atRef = computeParticleCount(REF, REF);
        const atLarger = computeParticleCount(REF * 3, REF);
        expect(atRef).toBeGreaterThanOrEqual(20);
        expect(atLarger).toBeGreaterThan(atRef);
        expect(atLarger).toBeLessThanOrEqual(80);
    });

    it('never exceeds the MAX ceiling for very large surfaces', () => {
        expect(computeParticleCount(REF * 100, REF)).toBe(80);
    });

    it('returns MIN for tiny surfaces', () => {
        expect(computeParticleCount(REF * 0.01, REF)).toBe(20);
    });

    it('returns MIN for degenerate inputs', () => {
        expect(computeParticleCount(0, REF)).toBe(20);
        expect(computeParticleCount(-1, REF)).toBe(20);
        expect(computeParticleCount(REF, 0)).toBe(20);
        expect(computeParticleCount(REF, -1)).toBe(20);
    });
});

describe('envelopeFade', () => {
    it('returns 0 at the boundaries', () => {
        expect(envelopeFade(0)).toBe(0);
        expect(envelopeFade(1)).toBe(0);
    });

    it('returns 1 at the plateau (0.5)', () => {
        expect(envelopeFade(0.5)).toBe(1);
    });

    it('ramps linearly in the entry zone', () => {
        expect(envelopeFade(0.1)).toBeCloseTo(0.5);
        expect(envelopeFade(0.2)).toBeCloseTo(1);
    });

    it('ramps linearly in the exit zone', () => {
        expect(envelopeFade(0.9)).toBeCloseTo(0.5);
        expect(envelopeFade(0.8)).toBeCloseTo(1);
    });

    it('returns 0 outside [0, 1]', () => {
        expect(envelopeFade(-0.1)).toBe(0);
        expect(envelopeFade(1.1)).toBe(0);
    });
});

describe('canSpawnTint', () => {
    const base = {
        now: 10000,
        lastSpawn: 0,
        activeCount: 0,
        particleCount: 20,
        paletteSize: 6,
        roll: 0,
    };

    it('allows spawn when all conditions met', () => {
        expect(canSpawnTint(base)).toBe(true);
    });

    it('blocks when no particles', () => {
        expect(canSpawnTint({ ...base, particleCount: 0 })).toBe(false);
    });

    it('blocks when palette is empty', () => {
        expect(canSpawnTint({ ...base, paletteSize: 0 })).toBe(false);
    });

    it('blocks when active count is at capacity', () => {
        expect(canSpawnTint({ ...base, activeCount: 10 })).toBe(false);
    });

    it('blocks when interval has not elapsed', () => {
        expect(canSpawnTint({ ...base, now: 100, lastSpawn: 99 })).toBe(false);
    });

    it('blocks when roll exceeds chance threshold', () => {
        expect(canSpawnTint({ ...base, roll: 1 })).toBe(false);
    });
});

describe('ParticleNetwork motion accessibility', () => {
    it('does not run a perpetual animation loop when reduced motion is requested', () => {
        reduceMotionMatches = true;
        render(<ParticleNetwork />);

        const before = raf.callbacks.size;
        raf.flush();
        raf.flush();
        expect(before).toBe(0);
        expect(raf.callbacks.size).toBe(0);
    });

    it('runs a self-perpetuating animation loop when motion is allowed', () => {
        reduceMotionMatches = false;
        render(<ParticleNetwork />);

        expect(raf.callbacks.size).toBe(1);
        raf.flush();
        expect(raf.callbacks.size).toBe(1);
    });

    it('scales the canvas backing store by devicePixelRatio', () => {
        vi.stubGlobal('devicePixelRatio', 2);
        const { container } = render(<ParticleNetwork />);
        const canvas = container.querySelector('canvas') as HTMLCanvasElement;

        triggerResize(300, 200);

        expect(canvas.width).toBe(600);
        expect(canvas.height).toBe(400);
    });
});

describe('ParticleNetwork observable particle count', () => {
    it('renders computeParticleCount(surface, tokenRef) particles in the static frame', () => {
        reduceMotionMatches = true;

        const arcCalls: unknown[] = [];
        const ctxMock = new Proxy(
            {},
            {
                get(_target, prop) {
                    if (prop === 'arc') return (...args: unknown[]) => arcCalls.push(args);
                    return () => undefined;
                },
                set: () => true,
            },
        ) as unknown as CanvasRenderingContext2D;
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctxMock as never);

        vi.spyOn(window, 'getComputedStyle').mockReturnValue({
            getPropertyValue: (name: string) => {
                if (name === '--popup-w') return '380px';
                if (name === '--popup-h') return '600px';
                if (name === '--text-4') return '#aabbcc';
                return '';
            },
        } as unknown as CSSStyleDeclaration);

        mockMatchMedia();
        render(<ParticleNetwork />);

        triggerResize(380, 600);

        expect(arcCalls.length).toBe(computeParticleCount(380 * 600, 380 * 600));
    });

    it('uses fallback reference when tokens are non-parseable', () => {
        reduceMotionMatches = true;

        const arcCalls: unknown[] = [];
        const ctxMock = new Proxy(
            {},
            {
                get(_target, prop) {
                    if (prop === 'arc') return (...args: unknown[]) => arcCalls.push(args);
                    return () => undefined;
                },
                set: () => true,
            },
        ) as unknown as CanvasRenderingContext2D;
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctxMock as never);

        vi.spyOn(window, 'getComputedStyle').mockReturnValue({
            getPropertyValue: (name: string) => {
                if (name === '--popup-w') return 'invalid';
                if (name === '--popup-h') return '';
                if (name === '--text-4') return '#aabbcc';
                return '';
            },
        } as unknown as CSSStyleDeclaration);

        mockMatchMedia();
        render(<ParticleNetwork />);

        triggerResize(400, 700);

        expect(arcCalls.length).toBe(computeParticleCount(400 * 700, 380 * 600));
    });
});

describe('ParticleNetwork tint pulses', () => {
    it('uses an account accent color in animated frames when spawn conditions are met', () => {
        reduceMotionMatches = false;

        const fillStyles: string[] = [];
        const ctxMock = new Proxy(
            {},
            {
                get(_target, prop) {
                    if (prop === 'fill') return () => undefined;
                    if (prop === 'arc') return () => undefined;
                    if (prop === 'beginPath') return () => undefined;
                    if (prop === 'clearRect') return () => undefined;
                    if (prop === 'moveTo') return () => undefined;
                    if (prop === 'lineTo') return () => undefined;
                    if (prop === 'stroke') return () => undefined;
                    return () => undefined;
                },
                set(_target, prop, value) {
                    if (prop === 'fillStyle' && typeof value === 'string') {
                        fillStyles.push(value);
                    }
                    return true;
                },
            },
        ) as unknown as CanvasRenderingContext2D;
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctxMock as never);

        const VAULT_COLOR = '#bd7e95';
        vi.spyOn(window, 'getComputedStyle').mockReturnValue({
            getPropertyValue: (name: string) => {
                if (name === '--text-4') return '#aabbcc';
                if (name === '--popup-w') return '380px';
                if (name === '--popup-h') return '600px';
                if (name === '--vault') return VAULT_COLOR;
                if (name === '--ledger') return '#8086c4';
                if (name === '--multisig') return '#57a89a';
                if (name === '--proxy') return '#7e93ad';
                if (name === '--watch') return '#8a97a8';
                if (name === '--accent') return '#5b8db8';
                return '';
            },
        } as unknown as CSSStyleDeclaration);

        mockMatchMedia();

        let callIdx = 0;
        vi.spyOn(Math, 'random').mockImplementation(() => {
            callIdx++;
            return 0.5;
        });

        render(<ParticleNetwork />);
        triggerResize(380, 600);

        // Reset for the animated frame: low roll to pass canSpawnTint, then indices
        callIdx = 0;
        const tintSequence = [
            0.5, // pulse spawn connection selection
            0.1, // canSpawnTint roll (below TINT_SPAWN_CHANCE=0.4)
            0.0, // particleIdx: Math.floor(0 * count) = 0
            0.2, // color: Math.floor(0.2 * 6) = 1 → vault
            0.5, // duration
            ...Array.from({ length: 200 }, () => 0.9),
        ];
        vi.spyOn(Math, 'random').mockImplementation(() => {
            const val = tintSequence[callIdx % tintSequence.length];
            callIdx++;
            return val ?? 0.9;
        });

        fillStyles.length = 0;

        // Flush a frame at time 5000 (well past TINT_SPAWN_INTERVAL_MS from 0)
        const pending = Array.from(raf.callbacks.entries());
        raf.callbacks.clear();
        for (const [, cb] of pending) cb(5000);

        const accentColorSet = [VAULT_COLOR, '#8086c4', '#57a89a', '#7e93ad', '#8a97a8', '#5b8db8'];
        expect(fillStyles.some((s) => accentColorSet.includes(s))).toBe(true);
    });

    it('does not render tint colors under reduced motion', () => {
        reduceMotionMatches = true;

        const fillStyles: string[] = [];
        const ctxMock = new Proxy(
            {},
            {
                get(_target, prop) {
                    if (prop === 'fill') return () => undefined;
                    if (prop === 'arc') return () => undefined;
                    if (prop === 'beginPath') return () => undefined;
                    if (prop === 'clearRect') return () => undefined;
                    if (prop === 'moveTo') return () => undefined;
                    if (prop === 'lineTo') return () => undefined;
                    if (prop === 'stroke') return () => undefined;
                    return () => undefined;
                },
                set(_target, prop, value) {
                    if (prop === 'fillStyle' && typeof value === 'string') {
                        fillStyles.push(value);
                    }
                    return true;
                },
            },
        ) as unknown as CanvasRenderingContext2D;
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctxMock as never);

        const VAULT_COLOR = '#bd7e95';
        vi.spyOn(window, 'getComputedStyle').mockReturnValue({
            getPropertyValue: (name: string) => {
                if (name === '--text-4') return '#aabbcc';
                if (name === '--popup-w') return '380px';
                if (name === '--popup-h') return '600px';
                if (name === '--vault') return VAULT_COLOR;
                if (name === '--ledger') return '#8086c4';
                if (name === '--multisig') return '#57a89a';
                if (name === '--proxy') return '#7e93ad';
                if (name === '--watch') return '#8a97a8';
                if (name === '--accent') return '#5b8db8';
                return '';
            },
        } as unknown as CSSStyleDeclaration);

        mockMatchMedia();
        render(<ParticleNetwork />);
        triggerResize(380, 600);

        const accentColors = ['#bd7e95', '#8086c4', '#57a89a', '#7e93ad', '#8a97a8', '#5b8db8'];
        const hasAccentColor = fillStyles.some((s) => accentColors.includes(s));
        expect(hasAccentColor).toBe(false);
    });
});
