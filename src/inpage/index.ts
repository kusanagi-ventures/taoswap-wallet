/**
 * Injects the wallet provider into web pages.
 */
import { createId, sleep } from '../shared/utils';
import type { WalletAccountPublic, PayloadSignResult, RawSignResult } from '../shared/types';

type PageRpcMethod =
    | 'wallet_enable'
    | 'wallet_getAccounts'
    | 'wallet_signRaw'
    | 'wallet_signPayload'
    | 'wallet_pollRequest'
    | 'wallet_notify_tx_submitted'
    | 'wallet_disconnect'
    | 'wallet_disconnectAccounts';

type SignRawRequest = {
    id?: number | string;
    address: string;
    data: string;
    type: 'bytes' | 'payload';
};

type SignPayloadRequest = {
    id?: number | string;
    address: string;
    blockHash: string;
    blockNumber: string | number;
    era: string;
    genesisHash: string;
    method: string;
    nonce: string | number;
    specVersion: string | number;
    tip: string | number;
    transactionVersion: string | number;
    version: number;
    signedExtensions?: string[];
    assetId?: string | null;
    metadataHash?: string | null;
    mode?: number;
    withSignedTransaction?: boolean;
};

type WalletNotifyTxSubmittedParams = {
    txHash: string;
    phase: 'submitted' | 'in_block' | 'finalized';
    address?: string;
    kind?: 'transfer' | 'staking' | 'other';
};

type InpageRequestMessage = {
    source: 'tao-wallet:inpage';
    target: 'tao-wallet:content';
    id: string;
    extId?: string;
    method: PageRpcMethod;
    params?: unknown;
};

type InpageResponseMessage = {
    source: 'tao-wallet:content';
    target: 'tao-wallet:inpage';
    id: string;
    extId?: string;
    success: boolean;
    result?: unknown;
    error?: string;
};

type PageRpcPendingResult = {
    status: 'pending';
    requestId: string;
};

type PageRpcApprovedResult<T = unknown> = {
    status: 'approved';
    result: T;
};

type PageRpcRejectedResult = {
    status: 'rejected';
    error: string;
};

type PageRpcErrorResult = {
    status: 'error';
    error: string;
};

type PageRpcResult<T = unknown> =
    PageRpcPendingResult | PageRpcApprovedResult<T> | PageRpcRejectedResult | PageRpcErrorResult;

type PendingEntry = {
    resolve: (value: unknown) => void;
    reject: (error: Error) => void;
    timeout: number;
};

const EXTENSION_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev_version';
/** The key in `injectedWeb3`, which a site that lists the wallets prints as their name. */
const PROVIDER_NAME = 'Taoswap';
/** The key that taoswap.org and the connections a site has saved ask for by name: answered, and left out of the lists. */
const FORMER_PROVIDER_NAME = 'taoswap-wallet';
const pending = new Map<string, PendingEntry>();

/**
 * The id of the extension instance this script was injected by. Two copies of
 * the wallet (store build + unpacked dev build) share the same postMessage
 * channel on every page; without this scoping both content scripts answer
 * every request and the page keeps whichever response lands first — a copy
 * with no vault then "wins" with "Wallet vault is not initialized." even
 * though the real wallet is healthy. Must be resolved at module top level:
 * document.currentScript is only set during synchronous execution.
 */
function resolveExtensionId(): string | null {
    const el = document.currentScript as HTMLScriptElement | null;
    const fromDataset = el?.dataset?.taoWalletExtId;
    if (fromDataset) return fromDataset;
    const match = /^chrome-extension:\/\/([a-p]{32})\//.exec(el?.src ?? '');
    return match ? match[1] : null;
}
const EXTENSION_ID = resolveExtensionId();

function isInpageResponse(value: unknown): value is InpageResponseMessage {
    if (!value || typeof value !== 'object') return false;

    const candidate = value as Record<string, unknown>;
    return (
        candidate.source === 'tao-wallet:content' &&
        candidate.target === 'tao-wallet:inpage' &&
        typeof candidate.id === 'string' &&
        typeof candidate.success === 'boolean'
    );
}

window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    if (event.origin !== window.location.origin) return;
    if (!isInpageResponse(event.data)) return;

    const response = event.data;
    // Another installed copy of the wallet answers the same channel — only
    // accept responses from the content script of the copy that injected us.
    if (EXTENSION_ID && response.extId !== EXTENSION_ID) return;
    const entry = pending.get(response.id);
    if (!entry) return;

    clearTimeout(entry.timeout);
    pending.delete(response.id);

    if (response.success) {
        entry.resolve(response.result);
        return;
    }

    entry.reject(new Error(response.error || 'Taoswap Wallet bridge error.'));
});

function sendToContent(method: PageRpcMethod, params?: unknown): Promise<unknown> {
    const id = createId('msg');

    const message: InpageRequestMessage = {
        source: 'tao-wallet:inpage',
        target: 'tao-wallet:content',
        id,
        ...(EXTENSION_ID ? { extId: EXTENSION_ID } : {}),
        method,
        params,
    };

    return new Promise((resolve, reject) => {
        const timeout = window.setTimeout(() => {
            pending.delete(id);
            reject(new Error('Taoswap Wallet request timeout.'));
        }, 30_000);

        pending.set(id, { resolve, reject, timeout });
        window.postMessage(message, window.location.origin);
    });
}

function assertPageRpcResult(value: unknown): PageRpcResult {
    if (!value || typeof value !== 'object') {
        throw new Error('Invalid response from Taoswap Wallet.');
    }

    const candidate = value as Record<string, unknown>;
    if (!('result' in candidate)) {
        throw new Error('Missing RPC result wrapper.');
    }

    return candidate.result as PageRpcResult;
}

async function rpc(method: PageRpcMethod, params?: unknown): Promise<PageRpcResult> {
    const raw = await sendToContent(method, params);
    return assertPageRpcResult(raw);
}

async function waitForApproval(requestId: string): Promise<unknown> {
    const timeoutAt = Date.now() + 10 * 60 * 1000;

    while (Date.now() < timeoutAt) {
        await sleep(900);
        const status = await rpc('wallet_pollRequest', { requestId });

        if (status.status === 'pending') continue;
        if (status.status === 'approved') return status.result;

        throw new Error(status.error || 'Taoswap Wallet request rejected.');
    }

    throw new Error('Approval request timeout.');
}

async function resolveRpc(method: PageRpcMethod, params?: unknown): Promise<unknown> {
    const initial = await rpc(method, params);

    if (initial.status === 'approved') return initial.result;
    if (initial.status === 'pending') return waitForApproval(initial.requestId);

    throw new Error(initial.error || 'Taoswap Wallet request failed.');
}

function createInjectedExtension() {
    const subscribers = new Set<(accounts: WalletAccountPublic[]) => void>();

    function notifySubscribers(accounts: WalletAccountPublic[]): void {
        for (const cb of subscribers) {
            try {
                cb(accounts);
            } catch (err) {
                console.warn('[tao-wallet:inpage]', 'subscriber callback threw', err);
            }
        }
    }

    return {
        version: EXTENSION_VERSION,
        name: PROVIDER_NAME,
        accounts: {
            async get(): Promise<WalletAccountPublic[]> {
                const result = await resolveRpc('wallet_getAccounts');
                return Array.isArray(result) ? (result as WalletAccountPublic[]) : [];
            },
            subscribe(cb: (accounts: WalletAccountPublic[]) => void): () => void {
                subscribers.add(cb);
                let active = true;

                const tick = async () => {
                    if (!active) return;

                    try {
                        const accounts = (await resolveRpc('wallet_getAccounts')) as WalletAccountPublic[];
                        cb(accounts);
                    } catch (err) {
                        console.warn('[tao-wallet:inpage]', 'accounts poll failed, sending empty', err);
                        cb([]);
                    }

                    if (active) {
                        window.setTimeout(tick, 10_000);
                    }
                };

                void tick();
                return () => {
                    active = false;
                    subscribers.delete(cb);
                };
            },
        },
        signer: {
            async signRaw(request: SignRawRequest): Promise<RawSignResult> {
                const result = await resolveRpc('wallet_signRaw', request);
                return result as RawSignResult;
            },
            async signPayload(request: SignPayloadRequest): Promise<PayloadSignResult> {
                const result = await resolveRpc('wallet_signPayload', request);
                return result as PayloadSignResult;
            },
            async notifyTxSubmitted(params: WalletNotifyTxSubmittedParams): Promise<void> {
                await resolveRpc('wallet_notify_tx_submitted', params);
            },
        },
        metadata: {
            get: async (): Promise<{ genesisHash: string; specVersion: number }[]> => [],
            provide: async (_definition: unknown): Promise<boolean> => false,
        },
        async disconnect(): Promise<void> {
            await resolveRpc('wallet_disconnect');
            notifySubscribers([]);
        },
        async disconnectAccounts(addresses: string[]): Promise<void> {
            await resolveRpc('wallet_disconnectAccounts', { addresses });
            const result = await resolveRpc('wallet_getAccounts');
            notifySubscribers(Array.isArray(result) ? (result as WalletAccountPublic[]) : []);
        },
    };
}

function installProvider(): void {
    type InjectedProvider = {
        version: string;
        enable: (appName?: string) => Promise<ReturnType<typeof createInjectedExtension>>;
        connect: (appName?: string) => Promise<ReturnType<typeof createInjectedExtension>>;
    };

    type WindowWithInjected = Window & {
        injectedWeb3?: Record<string, InjectedProvider>;
    };

    const target = window as WindowWithInjected;

    const wallets = (target.injectedWeb3 ??= {});

    // Another copy of the wallet already claimed the canonical key: register
    // under an instance-scoped key so dApps that enumerate injectedWeb3 can
    // still reach THIS copy instead of silently talking to the other one.
    const freeKey = (name: string): string | null => {
        if (!wallets[name]) return name;
        const scoped = EXTENSION_ID && `${name}/${EXTENSION_ID.slice(0, 8)}`;
        return scoped && !wallets[scoped] ? scoped : null;
    };
    const injectionKey = freeKey(PROVIDER_NAME);
    if (!injectionKey) return;

    let pendingWalletEnable: Promise<unknown> | null = null;

    const doEnable = (appName?: string): Promise<unknown> => {
        if (!pendingWalletEnable) {
            pendingWalletEnable = resolveRpc('wallet_enable', { appName }).finally(() => {
                pendingWalletEnable = null;
            });
        }
        return pendingWalletEnable;
    };

    const provider: InjectedProvider = {
        version: EXTENSION_VERSION,
        enable: async (appName?: string) => {
            await doEnable(appName);
            return createInjectedExtension();
        },
        connect: async (appName?: string) => {
            await doEnable(appName);
            return createInjectedExtension();
        },
    };

    wallets[injectionKey] = provider;
    const formerKey = freeKey(FORMER_PROVIDER_NAME);
    if (formerKey) {
        Object.defineProperty(wallets, formerKey, { value: provider, configurable: true, writable: true });
    }

    // Compatibility signal used by extension-dapp discovery helpers.
    window.dispatchEvent(new Event('wallet#initialized'));
}

installProvider();

export {};
