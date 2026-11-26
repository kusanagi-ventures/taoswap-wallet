/**
 * Ambient particle network animation for the docs home page.
 *
 * Ported from src/ui/components/ParticleNetwork.tsx (Preact) to a
 * framework-agnostic module. Takes a canvas, returns a cleanup function.
 *
 * Particles drift slowly; when two are within CONNECTION_DISTANCE px,
 * a connecting line fades in. Pulses travel along active connections.
 * Color adapts to light/dark via the --docs-particle-color CSS variable.
 */

const POPUP_AREA = 360 * 600;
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

export function startParticles(canvas: HTMLCanvasElement): () => void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return () => {};

    let width = 0;
    let height = 0;
    let particles: Particle[] = [];
    let pulses: Pulse[] = [];
    let lastPulseSpawn = 0;
    let animId = 0;
    let color = '';

    const readColor = () => {
        color = getComputedStyle(document.documentElement).getPropertyValue('--docs-particle-color').trim();
    };
    readColor();

    const themeObserver = new MutationObserver(readColor);
    themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['class'],
    });
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    mql.addEventListener('change', readColor);

    const getTargetCount = (w: number, h: number) => {
        const area = w * h;
        if (area <= 0) return MIN_PARTICLES;
        return Math.max(
            MIN_PARTICLES,
            Math.min(MAX_PARTICLES, Math.round(BASE_PARTICLE_COUNT * Math.pow(area / POPUP_AREA, AREA_SCALE_EXPONENT))),
        );
    };

    const makeParticle = (): Particle => ({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * MAX_VELOCITY * 2,
        vy: (Math.random() - 0.5) * MAX_VELOCITY * 2,
        breathPhase: Math.random() * Math.PI * 2,
        breathSpeed:
            (Math.PI * 2) / ((BREATH_PERIOD_MIN + Math.random() * (BREATH_PERIOD_MAX - BREATH_PERIOD_MIN)) * 1000),
    });

    const resize = () => {
        const newW = window.innerWidth;
        const newH = window.innerHeight;
        if (newW === width && newH === height) return;
        width = newW;
        height = newH;
        canvas.width = width;
        canvas.height = height;
        for (const p of particles) {
            if (p.x > width) p.x = width;
            if (p.y > height) p.y = height;
        }
        const target = getTargetCount(width, height);
        while (particles.length < target) particles.push(makeParticle());
        if (particles.length > target) particles.length = target;
        if (particles.length === 0) {
            particles = Array.from({ length: getTargetCount(width, height) }, makeParticle);
        }
    };

    window.addEventListener('resize', resize);
    resize();

    const activeConnections: [number, number][] = [];

    const draw = (time: number) => {
        ctx.clearRect(0, 0, width, height);
        if (!color) {
            animId = requestAnimationFrame(draw);
            return;
        }

        for (const p of particles) {
            p.x += p.vx;
            p.y += p.vy;
            if (p.x < 0 || p.x > width) p.vx *= -1;
            if (p.y < 0 || p.y > height) p.vy *= -1;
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
            activeConnections.length > 0 &&
            pulses.length < MAX_ACTIVE_PULSES &&
            time - lastPulseSpawn > PULSE_SPAWN_INTERVAL_MS
        ) {
            const [a, b] = activeConnections[Math.floor(Math.random() * activeConnections.length)];
            pulses.push({ fromIdx: a, toIdx: b, startTime: time });
            lastPulseSpawn = time;
        }

        if (pulses.length > 0) {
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
                const fade = t < 0.2 ? t / 0.2 : t > 0.8 ? (1 - t) / 0.2 : 1;
                ctx.globalAlpha = PULSE_OPACITY * fade;
                ctx.beginPath();
                ctx.arc(px, py, PULSE_RADIUS, 0, Math.PI * 2);
                ctx.fill();
                return true;
            });
        }

        ctx.fillStyle = color;
        for (const p of particles) {
            const r = PARTICLE_RADIUS + Math.sin(time * p.breathSpeed + p.breathPhase) * BREATH_AMPLITUDE;
            ctx.globalAlpha = PARTICLE_OPACITY;
            ctx.beginPath();
            ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
            ctx.fill();
        }

        ctx.globalAlpha = 1;
        animId = requestAnimationFrame(draw);
    };
    animId = requestAnimationFrame(draw);

    return () => {
        cancelAnimationFrame(animId);
        window.removeEventListener('resize', resize);
        themeObserver.disconnect();
        mql.removeEventListener('change', readColor);
    };
}
