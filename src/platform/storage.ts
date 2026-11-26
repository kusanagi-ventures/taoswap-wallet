/**
 * Chrome extension API wrapper: storage.
 */
import { webext } from './browser';

export async function getLocalStorageValue<T>(key: string): Promise<T | null> {
    const data = await webext.storage.local.get(key);
    const value = data[key] as T | undefined;
    return value ?? null;
}

export async function setLocalStorageValue<T>(key: string, value: T): Promise<void> {
    await webext.storage.local.set({ [key]: value });
}

export async function removeLocalStorageValue(key: string): Promise<void> {
    await webext.storage.local.remove(key);
}

export async function clearLocalStorage(): Promise<void> {
    await webext.storage.local.clear();
}

// chrome.storage.session — memory-backed, survives SW restarts within a browser session,
// never written to disk, cleared on browser close. Available since Chrome 102 / Firefox 115.
// Falls back to no-op if not available (pre-102 browsers), which degrades to pure in-memory.

/** Minimal shape we use from `chrome.storage.session` (optional in older typings / browsers). */
type SessionStorageArea = {
    get(k: string): Promise<Record<string, unknown>>;
    set(items: Record<string, unknown>): Promise<void>;
    remove(k: string): Promise<void>;
    clear?: () => Promise<void>;
};

type ChromeStorageWithOptionalSession = {
    session?: SessionStorageArea;
};

function getSessionArea(): SessionStorageArea | null {
    const storage = webext.storage as unknown as ChromeStorageWithOptionalSession;
    return storage.session ?? null;
}

export async function getSessionStorageValue<T>(key: string): Promise<T | null> {
    const session = getSessionArea();
    if (!session) return null;
    const data = await session.get(key);
    return (data[key] as T | undefined) ?? null;
}

export async function setSessionStorageValue<T>(key: string, value: T): Promise<void> {
    const session = getSessionArea();
    if (!session) return;
    await session.set({ [key]: value });
}

export async function setSessionStorageValues(values: Readonly<Record<string, unknown>>): Promise<void> {
    const session = getSessionArea();
    if (!session) return;
    await session.set({ ...values });
}

export async function removeSessionStorageValue(key: string): Promise<void> {
    const session = getSessionArea();
    if (!session) return;
    await session.remove(key);
}

export async function clearSessionStorage(): Promise<void> {
    const session = getSessionArea();
    if (!session?.clear) return;
    await session.clear();
}
