/**
 * Ambient particle network animation for Unlock and device-interaction screens.
 *
 * Renders a full-size canvas behind content. Particles drift slowly;
 * when two particles are within CONNECTION_DISTANCE px, a connecting
 * line fades in. Colors adapt to the active theme via CSS variable.
 *
 * Particle count scales proportionally to the wallet's rendered surface
 * (CSS pixels), calibrated to the canonical popup tokens (--popup-w/--popup-h),
 * bounded by MIN_PARTICLES and MAX_PARTICLES.
 *
 * Occasionally, random particles receive a subtle colored "tint pulse" using
 * one of the account-type accent hues (decorative only, not a state signal).
 */
import { useRef, useEffect } from 'preact/hooks';

const REFERENCE_WIDTH_FALLBACK = 380;
const REFERENCE_HEIGHT_FALLBACK = 600;
const BASE_PARTICLE_COUNT = 29;
const AREA_SCALE_EXPONENT = 0.6;
const MIN_PARTICLES = 20;
const MAX_PARTICLES = 80;
const CONNECTION_DISTANCE = 100;
const PARTICLE_RADIUS = 1.5;
const BREATH_AMPLITUDE = 0.7;
const BREATH_PERIOD_MIN = 3;
const BREATH_PERIOD_MAX = 5;
const MAX_VELOCITY = 0.3;
const LINE_MAX_OPACITY = 0.21;
const PARTICLE_OPACITY = 0.54;
const LINE_WIDTH = 0.5;

const PULSE_RADIUS = 2;
const PULSE_OPACITY = 0.8;
const PULSE_DURATION_MS = 800;
const PULSE_SPAWN_INTERVAL_MS = 1500;
const MAX_ACTIVE_PULSES = 3;

const ACCENT_TOKENS = ['--ledger', '--vault', '--multisig', '--proxy', '--watch', '--accent'] as const;
const MAX_ACTIVE_TINTS = 3;
const TINT_SPAWN_INTERVAL_MS = 2200;
const TINT_SPAWN_CHANCE = 0.4;
const TINT_MIN_DURATION_MS = 1600;
const TINT_MAX_DURATION_MS = 2800;
const TINT_MAX_OPACITY = 0.75;
const TINT_GLOW_BLUR = 6;
const TINT_RADIUS_BOOST = 1.2;

interface Particle {
    x: number;
    y: number;
    vx: number;
    vy: number;
    breathPhase: number;
    breathSpeed: number;
}

interface Pulse {
    fromIdx: number;
    toIdx: number;
    startTime: number;
}

interface Tint {
    particleIdx: number;
    color: string;
    startTime: number;
    duration: number;
}

/** Symmetric fade envelope: 0 at the edges, ramps to a 1.0 plateau across the middle. */
export function envelopeFade(t: number): number {
    if (t <= 0 || t >= 1) return 0;
    if (t < 0.2) return t / 0.2;
    if (t > 0.8) return (1 - t) / 0.2;
    return 1;
}

/** Particle count scaled proportionally to the wallet surface, bounded by MIN/MAX. */
export function computeParticleCount(surfaceArea: number, referenceArea: number): number {
    if (surfaceArea <= 0 || referenceArea <= 0) return MIN_PARTICLES;
    return Math.max(
        MIN_PARTICLES,
        Math.min(
            MAX_PARTICLES,
            Math.round(BASE_PARTICLE_COUNT * Math.pow(surfaceArea / referenceArea, AREA_SCALE_EXPONENT)),
        ),
    );
}

/** Deterministic spawn gate for tint pulses (roll is injected for testability). */
export function canSpawnTint(args: {
    now: number;
    lastSpawn: number;
    activeCount: number;
    particleCount: number;
    paletteSize: number;
    roll: number;
}): boolean {
    return (
        args.particleCount > 0 &&
        args.paletteSize > 0 &&
        args.activeCount < MAX_ACTIVE_TINTS &&
        args.now - args.lastSpawn > TINT_SPAWN_INTERVAL_MS &&
        args.roll < TINT_SPAWN_CHANCE
    );
}

export function ParticleNetwork() {
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const parent = canvas.parentElement;
        if (!parent) return;

        let width = 0;
        let height = 0;
        let particles: Particle[] = [];
        let pulses: Pulse[] = [];
        let tints: Tint[] = [];
        let lastPulseSpawn = 0;
        let lastTintSpawn = 0;
        let frameId = 0;
        let color = '';
        let accentColors: string[] = [];

        const readColors = () => {
            const root = getComputedStyle(document.documentElement);
            color = root.getPropertyValue('--text-4').trim();
            accentColors = ACCENT_TOKENS.map((v) => root.getPropertyValue(v).trim()).filter(Boolean);
        };
        readColors();

        const readReferenceArea = () => {
            const root = getComputedStyle(document.documentElement);
            const rawW = parseFloat(root.getPropertyValue('--popup-w'));
            const rawH = parseFloat(root.getPropertyValue('--popup-h'));
            const refW = Number.isFinite(rawW) && rawW > 0 ? rawW : REFERENCE_WIDTH_FALLBACK;
            const refH = Number.isFinite(rawH) && rawH > 0 ? rawH : REFERENCE_HEIGHT_FALLBACK;
            return refW * refH;
        };

        const referenceArea = readReferenceArea();
        const getTargetCount = (w: number, h: number) => computeParticleCount(w * h, referenceArea);

        const themeObserver = new MutationObserver(readColors);
        themeObserver.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['data-theme'],
        });
        const mql = window.matchMedia('(prefers-color-scheme: dark)');
        mql.addEventListener('change', readColors);

        const reduceMotionMql = window.matchMedia('(prefers-reduced-motion: reduce)');
        let reducedMotion = reduceMotionMql.matches;

        const makeParticle = (): Particle => ({
            x: Math.random() * width,
            y: Math.random() * height,
            vx: (Math.random() - 0.5) * MAX_VELOCITY * 2,
            vy: (Math.random() - 0.5) * MAX_VELOCITY * 2,
            breathPhase: Math.random() * Math.PI * 2,
            breathSpeed:
                (Math.PI * 2) / ((BREATH_PERIOD_MIN + Math.random() * (BREATH_PERIOD_MAX - BREATH_PERIOD_MIN)) * 1000),
        });

        const initParticles = () => {
            particles = Array.from({ length: getTargetCount(width, height) }, makeParticle);
        };

        let resizeRaf = 0;

        // Backing store is scaled for crisp rendering on high-DPI displays; drawing uses CSS pixels.
        const applyCanvasSize = (w: number, h: number) => {
            width = w;
            height = h;
            const ratio = window.devicePixelRatio || 1;
            canvas.width = Math.round(w * ratio);
            canvas.height = Math.round(h * ratio);
            ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        };

        const resizeObserver = new ResizeObserver((entries) => {
            const rect = entries[0].contentRect;
            const newW = rect.width;
            const newH = rect.height;
            if (newW === width && newH === height) return;
            cancelAnimationFrame(resizeRaf);
            resizeRaf = requestAnimationFrame(() => {
                applyCanvasSize(newW, newH);
                for (const p of particles) {
                    if (p.x > width) p.x = width;
                    if (p.y > height) p.y = height;
                }
                const target = getTargetCount(width, height);
                while (particles.length < target) particles.push(makeParticle());
                if (particles.length > target) particles.length = target;
                if (particles.length === 0) initParticles();
                if (reducedMotion) renderStatic();
            });
        });
        resizeObserver.observe(parent);

        const activeConnections: [number, number][] = [];

        const drawScene = (time: number, animate: boolean) => {
            ctx.clearRect(0, 0, width, height);

            if (animate) {
                for (const p of particles) {
                    p.x += p.vx;
                    p.y += p.vy;
                    if (p.x < 0 || p.x > width) p.vx *= -1;
                    if (p.y < 0 || p.y > height) p.vy *= -1;
                }
            }

            activeConnections.length = 0;
            ctx.lineWidth = LINE_WIDTH;
            ctx.strokeStyle = color;
            for (let i = 0; i < particles.length; i++) {
                for (let j = i + 1; j < particles.length; j++) {
                    const dx = particles[i].x - particles[j].x;
                    const dy = particles[i].y - particles[j].y;
                    const dist = Math.sqrt(dx * dx + dy * dy);
                    if (dist < CONNECTION_DISTANCE) {
                        ctx.globalAlpha = LINE_MAX_OPACITY * (1 - dist / CONNECTION_DISTANCE);
                        ctx.beginPath();
                        ctx.moveTo(particles[i].x, particles[i].y);
                        ctx.lineTo(particles[j].x, particles[j].y);
                        ctx.stroke();
                        activeConnections.push([i, j]);
                    }
                }
            }

            if (
                animate &&
                activeConnections.length > 0 &&
                pulses.length < MAX_ACTIVE_PULSES &&
                time - lastPulseSpawn > PULSE_SPAWN_INTERVAL_MS
            ) {
                const [a, b] = activeConnections[Math.floor(Math.random() * activeConnections.length)];
                pulses.push({ fromIdx: a, toIdx: b, startTime: time });
                lastPulseSpawn = time;
            }

            if (animate && pulses.length > 0) {
                ctx.fillStyle = color;
                pulses = pulses.filter((pulse) => {
                    const elapsed = time - pulse.startTime;
                    if (elapsed > PULSE_DURATION_MS) return false;
                    const from = particles[pulse.fromIdx];
                    const to = particles[pulse.toIdx];
                    if (!from || !to) return false;
                    const t = elapsed / PULSE_DURATION_MS;
                    const px = from.x + (to.x - from.x) * t;
                    const py = from.y + (to.y - from.y) * t;
                    const fade = envelopeFade(t);
                    ctx.globalAlpha = PULSE_OPACITY * fade;
                    ctx.beginPath();
                    ctx.arc(px, py, PULSE_RADIUS, 0, Math.PI * 2);
                    ctx.fill();
                    return true;
                });
            }

            ctx.fillStyle = color;
            for (const p of particles) {
                const r = animate
                    ? PARTICLE_RADIUS + Math.sin(time * p.breathSpeed + p.breathPhase) * BREATH_AMPLITUDE
                    : PARTICLE_RADIUS;
                ctx.globalAlpha = PARTICLE_OPACITY;
                ctx.beginPath();
                ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
                ctx.fill();
            }

            if (
                animate &&
                canSpawnTint({
                    now: time,
                    lastSpawn: lastTintSpawn,
                    activeCount: tints.length,
                    particleCount: particles.length,
                    paletteSize: accentColors.length,
                    roll: Math.random(),
                })
            ) {
                tints.push({
                    particleIdx: Math.floor(Math.random() * particles.length),
                    color: accentColors[Math.floor(Math.random() * accentColors.length)],
                    startTime: time,
                    duration: TINT_MIN_DURATION_MS + Math.random() * (TINT_MAX_DURATION_MS - TINT_MIN_DURATION_MS),
                });
                lastTintSpawn = time;
            }

            if (animate && tints.length > 0) {
                tints = tints.filter((tint) => {
                    const elapsed = time - tint.startTime;
                    if (elapsed > tint.duration) return false;
                    const p = particles[tint.particleIdx];
                    if (!p) return false;
                    const fade = envelopeFade(elapsed / tint.duration);
                    const r =
                        PARTICLE_RADIUS +
                        Math.sin(time * p.breathSpeed + p.breathPhase) * BREATH_AMPLITUDE +
                        TINT_RADIUS_BOOST * fade;
                    ctx.fillStyle = tint.color;
                    ctx.shadowColor = tint.color;
                    ctx.shadowBlur = TINT_GLOW_BLUR * fade;
                    ctx.globalAlpha = TINT_MAX_OPACITY * fade;
                    ctx.beginPath();
                    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
                    ctx.fill();
                    return true;
                });
                ctx.shadowBlur = 0;
            }

            ctx.globalAlpha = 1;
        };

        const draw = (time: number) => {
            if (!color) {
                frameId = requestAnimationFrame(draw);
                return;
            }
            drawScene(time, true);
            frameId = requestAnimationFrame(draw);
        };

        // Reduced motion: paint a single static frame instead of running the animation loop.
        const renderStatic = () => {
            cancelAnimationFrame(frameId);
            if (!color) {
                frameId = requestAnimationFrame(renderStatic);
                return;
            }
            drawScene(performance.now(), false);
        };

        const start = () => {
            cancelAnimationFrame(frameId);
            if (reducedMotion) {
                renderStatic();
            } else {
                frameId = requestAnimationFrame(draw);
            }
        };

        const onReducedMotionChange = () => {
            reducedMotion = reduceMotionMql.matches;
            start();
        };
        reduceMotionMql.addEventListener('change', onReducedMotionChange);

        start();

        return () => {
            cancelAnimationFrame(frameId);
            cancelAnimationFrame(resizeRaf);
            resizeObserver.disconnect();
            themeObserver.disconnect();
            mql.removeEventListener('change', readColors);
            reduceMotionMql.removeEventListener('change', onReducedMotionChange);
        };
    }, []);

    return (
        <canvas
            ref={canvasRef}
            class="u-z-base"
            style={{
                position: 'absolute',
                inset: 0,
                pointerEvents: 'none',
            }}
        />
    );
}
