/**
 * Reusable animated overlay: ParticleNetwork background + centered icon with
 * breathing glow. Used for device-interaction screens (Vault QR scan, etc.).
 *
 * Usage:
 *   <DeviceAnimation icon={<VaultIcon size={40} />} color="var(--vault)" />
 *   <DeviceAnimation icon={<LedgerIcon size={40} />} color="var(--ledger)" status="success" />
 */
import type { ComponentChildren } from 'preact';
import { ParticleNetwork } from './ParticleNetwork';

interface DeviceAnimationProps {
    icon: ComponentChildren;
    /** Accent color for the glow ring (CSS value). */
    color?: string;
    /** Controls the glow behavior: active = breathing, success = static green, error = static red. */
    status?: 'active' | 'success' | 'error';
    /** Height of the animation area. Defaults to 280. */
    height?: number;
}

const STATUS_STYLES: Record<string, { ring: string; bg: string; shadow: string }> = {
    active: {
        ring: 'var(--device-anim-color, var(--accent))',
        bg: 'var(--device-anim-bg, var(--accent-soft))',
        shadow: '0 0 40px var(--device-anim-color, var(--accent))',
    },
    success: {
        ring: 'var(--success)',
        bg: 'var(--success-soft)',
        shadow: '0 0 30px var(--success)',
    },
    error: {
        ring: 'var(--danger)',
        bg: 'var(--danger-soft)',
        shadow: '0 0 30px var(--danger)',
    },
};

export function DeviceAnimation({ icon, color, status = 'active', height = 280 }: DeviceAnimationProps) {
    const s = STATUS_STYLES[status] ?? STATUS_STYLES.active;
    const isActive = status === 'active';

    return (
        <div
            class="device-anim u-relative u-w-full u-overflow-hidden u-r-lg"
            style={{
                height,
                ...(color
                    ? {
                          ['--device-anim-color' as string]: color,
                      }
                    : {}),
            }}
        >
            <ParticleNetwork />
            <div class="u-relative u-z-above u-w-full u-h-full u-flex-center">
                <div
                    class={isActive ? 'device-anim__icon device-anim__icon--breathing' : 'device-anim__icon'}
                    style={{
                        width: 80,
                        height: 80,
                        borderRadius: '50%',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        background: s.bg,
                        border: `2px solid ${s.ring}`,
                        boxShadow: s.shadow,
                        color: s.ring,
                        transition: 'all 0.5s ease',
                    }}
                >
                    {icon}
                </div>
            </div>
        </div>
    );
}
