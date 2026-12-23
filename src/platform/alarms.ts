/**
 * Chrome extension API wrapper: alarms.
 */
import { webext } from './browser';

export async function scheduleAlarm(name: string, delayInMinutes: number): Promise<void> {
    await webext.alarms.clear(name);

    const clampedDelay = Math.max(1, delayInMinutes);
    await webext.alarms.create(name, { delayInMinutes: clampedDelay });
}

/** Alarms outlive the worker that armed them. */
export async function isAlarmArmed(name: string): Promise<boolean> {
    return Boolean(await webext.alarms.get(name));
}

export async function clearAlarm(name: string): Promise<void> {
    await webext.alarms.clear(name);
}
