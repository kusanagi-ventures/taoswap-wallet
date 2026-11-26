/**
 * Chrome extension API wrapper: alarms.
 */
import { webext } from './browser';

export async function scheduleAlarm(name: string, delayInMinutes: number): Promise<void> {
    await webext.alarms.clear(name);

    const clampedDelay = Math.max(1, delayInMinutes);
    await webext.alarms.create(name, { delayInMinutes: clampedDelay });
}

export async function clearAlarm(name: string): Promise<void> {
    await webext.alarms.clear(name);
}
