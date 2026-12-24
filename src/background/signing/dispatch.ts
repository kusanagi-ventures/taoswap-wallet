import type { ChainHandle, InclusionEvent, RawDecodedCall } from '../chain';
import { debug, errDetail } from '../../shared/logger';
import { resolvePapiModuleError } from '../chain/errors';

interface PapiDispatchResult {
    type: string;
    value?: PapiDispatchError | unknown;
}

interface PapiDispatchError {
    type: string;
    value?: { index?: number; error?: Uint8Array | string | number } | { toString(): string } | unknown;
}

export function decodeDispatchResult(raw: unknown, chain: Pick<ChainHandle, 'decodeModuleError'>): string | null {
    const candidate = raw as (PapiDispatchResult & { success?: unknown }) | undefined;
    if (!candidate) return null;
    const dr =
        typeof candidate.success === 'boolean'
            ? { type: candidate.success ? 'Ok' : 'Err', value: candidate.value }
            : candidate;

    if (dr.type === 'Err' || dr.type === 'Error') {
        const err = dr.value as PapiDispatchError | undefined;
        if (!err || typeof err !== 'object') return 'Inner call dispatch failed.';

        const errType = typeof err.type === 'string' ? err.type : '';

        if (errType === 'Module') {
            const resolved = resolvePapiModuleError(err.value);
            if (resolved) return resolved;

            try {
                const mod = err.value as { index?: number; error?: Uint8Array | string | number } | undefined;
                if (mod && typeof mod.index === 'number') {
                    const errorBytes = mod.error;
                    let errorIndex = 0;
                    if (errorBytes instanceof Uint8Array && errorBytes.length > 0) {
                        errorIndex = errorBytes[0];
                    } else if (typeof errorBytes === 'number') {
                        errorIndex = errorBytes;
                    } else if (typeof errorBytes === 'string') {
                        const cleaned = errorBytes.startsWith('0x') ? errorBytes.slice(2) : errorBytes;
                        errorIndex = parseInt(cleaned.slice(0, 2), 16) || 0;
                    }
                    return chain.decodeModuleError(errorIndex, mod.index);
                }
            } catch (e) {
                debug('[signing]', 'decodeModuleError failed (inner call)', errDetail(e));
            }
            return 'Inner call dispatch failed (unknown module error).';
        }

        if (errType === 'Token') {
            const tokenStr =
                typeof err.value === 'object' && err.value !== null
                    ? ((err.value as { type?: string }).type ?? String(err.value))
                    : String(err.value ?? 'Unknown');
            return `Token.${tokenStr}: insufficient or locked funds.`;
        }

        if (errType === 'BadOrigin') {
            return 'BadOrigin: the call origin is not authorized for this operation.';
        }

        if (errType === 'Arithmetic') {
            const arithStr =
                typeof err.value === 'object' && err.value !== null
                    ? ((err.value as { type?: string }).type ?? 'Overflow')
                    : String(err.value ?? 'Overflow');
            return `Arithmetic.${arithStr}: numeric overflow or underflow.`;
        }

        return `Inner call failed: ${errType || 'unknown error'}`;
    }

    return null;
}

export interface DispatchOutcome {
    outcome: 'success' | 'failure' | 'unknown';
    error?: string;
    /** A multisig approval does not execute its proposed inner call. */
    execution?: 'executed' | 'approval';
}

/** The pallets whose calls run the one they hold within the same extrinsic. */
const DISPATCHES_AT_ONCE: ReadonlySet<string> = new Set(['multisig', 'proxy', 'sudo', 'utility']);

/** Positive, extrinsic-scoped evidence. Absence of an error is never success. */
export function verifyDispatchOutcome(
    events: InclusionEvent[],
    extrinsicIndex: number | undefined,
    call: RawDecodedCall | undefined,
    chain: Pick<ChainHandle, 'decodeModuleError'>,
): DispatchOutcome {
    if (!Number.isSafeInteger(extrinsicIndex) || extrinsicIndex! < 0) return { outcome: 'unknown' };
    const scoped = events.filter((e) => e.phase?.isApplyExtrinsic && e.phase.asApplyExtrinsic === extrinsicIndex);
    let malformed = false;
    for (const { event } of scoped) {
        const { section, method, data } = event;
        if (section === 'system' && method === 'ExtrinsicFailed') {
            return {
                outcome: 'failure',
                error:
                    decodeDispatchResult({ type: 'Err', value: data.dispatch_error ?? data.dispatchError }, chain) ??
                    'ExtrinsicFailed',
            };
        }
        if (section === 'utility' && ['BatchInterrupted', 'ItemFailed', 'BatchCompletedWithErrors'].includes(method)) {
            return {
                outcome: 'failure',
                error: decodeDispatchResult({ type: 'Err', value: data.error }, chain) ?? method,
            };
        }
        if (
            (section === 'proxy' && method === 'ProxyExecuted') ||
            (section === 'multisig' && method === 'MultisigExecuted') ||
            (section === 'utility' && method === 'DispatchedAs')
        ) {
            const result = data.result ?? data[data.length - 1];
            const error = decodeDispatchResult(result, chain);
            if (error) return { outcome: 'failure', error };
            if (
                !result ||
                typeof result !== 'object' ||
                !((result as { success?: unknown }).success === true || (result as { type?: string }).type === 'Ok')
            )
                malformed = true;
        }
    }
    if (
        malformed ||
        !call ||
        !scoped.some(({ event }) => event.section === 'system' && event.method === 'ExtrinsicSuccess')
    )
        return { outcome: 'unknown' };
    const available = new Map<string, number>();
    for (const { event } of scoped) {
        const key = `${event.section}.${event.method}`;
        available.set(key, (available.get(key) ?? 0) + 1);
    }
    const take = (key: string): boolean => {
        const count = available.get(key) ?? 0;
        if (!count) return false;
        available.set(key, count - 1);
        return true;
    };
    let approval = false;
    const check = (node: RawDecodedCall): boolean => {
        const pallet = node.palletName.toLowerCase();
        // The safe derivation of a multisig has the same calls and events under names of its own.
        const method = pallet === 'multisig' ? node.methodName.replace(/_safe$/, '') : node.methodName;
        if (pallet === 'multisig') {
            if (method === 'as_multi_threshold_1' && node.innerCalls?.length !== 1) return false;
            if (method === 'cancel_as_multi') return take('multisig.MultisigCancelled');
            if (method === 'as_multi' || method === 'approve_as_multi') {
                if (!take('multisig.MultisigExecuted')) {
                    approval = take('multisig.NewMultisig') || take('multisig.MultisigApproval');
                    return approval;
                }
                // approve_as_multi only contains a hash; execution needs the cached call.
                if (!node.innerCalls?.length) return false;
            }
        }
        if (
            pallet === 'proxy' &&
            (method === 'proxy' || method === 'proxy_announced') &&
            (!take('proxy.ProxyExecuted') || node.innerCalls?.length !== 1)
        )
            return false;
        if (pallet === 'utility') {
            if (['batch', 'batch_all', 'force_batch'].includes(method)) {
                if (
                    !take('utility.BatchCompleted') ||
                    !Array.isArray(node.args.calls) ||
                    (Array.isArray(node.args.calls) && (node.innerCalls?.length ?? 0) !== node.args.calls.length)
                )
                    return false;
            } else if (method === 'dispatch_as') {
                if (node.innerCalls?.length !== 1) return false;
                if (!take('utility.DispatchedAs')) return false;
            } else if (!['as_derivative', 'with_weight'].includes(method) || node.innerCalls?.length !== 1)
                return false;
        }
        // Any other pallet stores the call it holds: this extrinsic has no event of it.
        return !DISPATCHES_AT_ONCE.has(pallet) || (node.innerCalls ?? []).every(check);
    };
    return check(call) ? { outcome: 'success', execution: approval ? 'approval' : 'executed' } : { outcome: 'unknown' };
}
