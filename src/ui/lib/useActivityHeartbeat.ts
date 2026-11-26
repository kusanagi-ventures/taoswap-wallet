/**
 * Popup client utilities: useActivityHeartbeat.
 */
import { useEffect } from 'preact/hooks';
import { catchDebug } from '../../shared/logger';
import { sendMessage } from './api';

const THROTTLE_MS = 30_000;

export function useActivityHeartbeat(): void {
    useEffect(() => {
        let lastFiredAt = 0;

        const fire = () => {
            const now = Date.now();
            if (now - lastFiredAt < THROTTLE_MS) return;
            lastFiredAt = now;
            void sendMessage('touch_activity').catch(catchDebug('[heartbeat]', 'touch activity failed'));
        };

        const onVisibility = () => {
            if (!document.hidden) fire();
        };

        document.addEventListener('pointerdown', fire, { passive: true, capture: true });
        document.addEventListener('keydown', fire, { passive: true, capture: true });
        document.addEventListener('visibilitychange', onVisibility);

        return () => {
            document.removeEventListener('pointerdown', fire, { capture: true });
            document.removeEventListener('keydown', fire, { capture: true });
            document.removeEventListener('visibilitychange', onVisibility);
        };
    }, []);
}
