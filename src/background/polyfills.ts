/**
 * Service worker module: polyfills.
 */
import { Buffer } from 'buffer';

const globalShim = globalThis as unknown as Record<string, unknown>;

if (!globalShim.Buffer) {
    globalShim.Buffer = Buffer;
}

if (!globalShim.window) {
    globalShim.window = globalThis;
}

if (!globalShim.global) {
    globalShim.global = globalThis;
}
