/**
 * Centralized logger with runtime verbosity control.
 *
 * `debug()` only emits when verbose mode is enabled via Developer Mode settings.
 * `error()` always emits regardless of verbosity.
 *
 * Verbosity is controlled by `setVerbose()`, driven by `isVerboseLoggingEnabled()`
 * (background controller on unlock/lock/settings change, and UI entry bundles
 * after `get_state` / `PopupState` updates). Without that sync, `debug()` in a
 * UI bundle stays off. Dependency logs (e.g. `@polkadot/*`) are not controlled here.
 */

let verbose = false;

export function setVerbose(flag: boolean): void {
    verbose = flag;
}

export function isVerbose(): boolean {
    return verbose;
}

/** Same rule as background `syncVerboseLogging`: both flags must be true. */
export function isVerboseLoggingEnabled(
    settings: { developerMode?: boolean; verboseLogging?: boolean } | undefined,
): boolean {
    return settings?.developerMode === true && settings?.verboseLogging === true;
}

export function debug(tag: string, data: Record<string, unknown>): void;
export function debug(tag: string, message: string, detail: unknown): void;
export function debug(tag: string, arg2: Record<string, unknown> | string, arg3?: unknown): void {
    if (!verbose) return;
    if (typeof arg2 === 'string') {
        console.log(tag, { message: arg2, detail: arg3 });
    } else {
        console.log(tag, arg2);
    }
}

export function error(tag: string, ...args: unknown[]): void {
    console.error(tag, ...args);
}

/** Extract a loggable detail from an unknown error. */
export function errDetail(err: unknown): unknown {
    return err instanceof Error ? err.message : err;
}

/**
 * Returns a `.catch()` handler that logs via `debug()` and optionally
 * executes a fallback. Use for `.catch()` chains where the resolved
 * value is `void`/`undefined`.  For chains that must return a specific
 * value (e.g. `false`, `null`), use inline `debug()` + `return` instead.
 */
export function catchDebug(tag: string, message: string, fallback?: (err: unknown) => void): (err: unknown) => void {
    return (err: unknown) => {
        debug(tag, message, errDetail(err));
        fallback?.(err);
    };
}
