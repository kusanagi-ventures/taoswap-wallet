/**
 * Bridges page postMessages to the extension background.
 */
import { DAPP_REQUEST_EXPIRED_ERROR, PAGE_RPC_METHODS } from '../shared/constants';
import { debug, errDetail } from '../shared/logger';
import { syncVerboseFromBackgroundResponse } from './verbose-sync';

type RuntimeApi = {
    id: string;
    getURL: (path: string) => string;
    sendMessage: (message: unknown) => Promise<unknown>;
};

type InpageRequestMessage = {
    source: 'tao-wallet:inpage';
    target: 'tao-wallet:content';
    id: string;
    extId?: string;
    method: string;
    params?: unknown;
};

type InpageResponseMessage = {
    source: 'tao-wallet:content';
    target: 'tao-wallet:inpage';
    id: string;
    extId: string;
    success: boolean;
    result?: unknown;
    error?: string;
};

type ContentMessage = {
    channel: 'tao-wallet';
    scope: 'content';
    action: 'page_rpc';
    payload: {
        origin: string;
        method: string;
        params?: unknown;
    };
};

function resolveRuntime(): RuntimeApi | null {
    if (
        typeof chrome === 'undefined' ||
        !chrome.runtime?.id ||
        !chrome.runtime?.getURL ||
        !chrome.runtime?.sendMessage
    ) {
        return null;
    }

    return {
        id: chrome.runtime.id,
        getURL: (path) => chrome.runtime.getURL(path),
        sendMessage: (message) => chrome.runtime.sendMessage(message),
    };
}

async function injectInpageScriptInline(runtime: RuntimeApi): Promise<void> {
    const inpageUrl = runtime.getURL('inpage.js');

    try {
        const source = await fetch(inpageUrl, { cache: 'no-store' }).then(async (response) => {
            if (!response.ok) {
                throw new Error(`Failed to fetch inpage bundle: ${response.status}`);
            }
            return response.text();
        });

        const script = document.createElement('script');
        script.textContent = `${source}\n//# sourceURL=${inpageUrl}`;
        script.dataset.taoWallet = 'inpage-inline';
        script.dataset.taoWalletExtId = runtime.id;

        const target = document.head || document.documentElement;
        target.appendChild(script);
        script.remove();
    } catch (err) {
        console.warn('[tao-wallet:content-script]', 'inject provider script failed', err);
    }
}

function injectInpageScript(runtime: RuntimeApi): void {
    const script = document.createElement('script');
    script.src = runtime.getURL('inpage.js');
    script.async = false;
    script.dataset.taoWallet = 'inpage';
    script.dataset.taoWalletExtId = runtime.id;

    script.onload = () => {
        script.remove();
    };

    script.onerror = () => {
        script.remove();
        void injectInpageScriptInline(runtime);
    };

    const target = document.head || document.documentElement;
    target.appendChild(script);
}

function isInpageRequest(value: unknown, runtimeId: string): value is InpageRequestMessage {
    if (!value || typeof value !== 'object') return false;

    const candidate = value as Record<string, unknown>;
    return (
        candidate.source === 'tao-wallet:inpage' &&
        candidate.target === 'tao-wallet:content' &&
        // Requests are addressed to one extension instance; answering a
        // request injected by another installed copy of the wallet races its
        // content script and surfaces the wrong wallet's state to the page.
        candidate.extId === runtimeId &&
        typeof candidate.id === 'string' &&
        typeof candidate.method === 'string' &&
        PAGE_RPC_METHODS.has(candidate.method as import('../shared/types').PageRpcMethod)
    );
}

const SAFE_DAPP_MESSAGES = new Set([
    'Wallet is locked.',
    'Wallet vault is not initialized.',
    'Origin is not authorized. Call enable() first.',
    'Too many signing requests. Try again later.',
    'User rejected request.',
    DAPP_REQUEST_EXPIRED_ERROR,
    'Request not found or expired.',
    'Background rejected request.',
    'User closed approval window.',
    'Multisig accounts cannot sign raw messages.',
    'WALLET_LOCKED',
]);

function sanitizeForPage(message: string): string {
    return SAFE_DAPP_MESSAGES.has(message) ? message : 'Request failed.';
}

function buildResponse(
    message: InpageRequestMessage,
    runtimeId: string,
    success: boolean,
    payload: unknown,
): InpageResponseMessage {
    return {
        source: 'tao-wallet:content',
        target: 'tao-wallet:inpage',
        id: message.id,
        extId: runtimeId,
        success,
        ...(success ? { result: payload } : { error: String(payload) }),
    };
}

const runtime = resolveRuntime();

if (runtime) {
    window.addEventListener('message', (event) => {
        if (event.source !== window) return;
        if (event.origin !== window.location.origin) return;
        if (!isInpageRequest(event.data, runtime.id)) return;

        const request = event.data;

        void (async () => {
            // Verbosity is synced from each background response below. The last known state is
            // retained across requests so that a failure before any response (e.g. the background
            // is unreachable) is still logged when verbose logging was previously enabled.
            try {
                const backgroundMessage: ContentMessage = {
                    channel: 'tao-wallet',
                    scope: 'content',
                    action: 'page_rpc',
                    payload: {
                        origin: window.location.origin,
                        method: request.method,
                        params: request.params,
                    },
                };

                const response = (await runtime.sendMessage(backgroundMessage)) as {
                    ok?: boolean;
                    data?: unknown;
                    error?: string;
                    verboseLogging?: boolean;
                };
                syncVerboseFromBackgroundResponse(response);

                if (!response?.ok) {
                    throw new Error(response?.error || 'Background rejected request.');
                }

                window.postMessage(buildResponse(request, runtime.id, true, response.data), window.location.origin);
            } catch (error) {
                debug('[content-script]', 'page RPC request failed', errDetail(error));
                const raw = error instanceof Error ? error.message : 'Unknown error.';
                window.postMessage(
                    buildResponse(request, runtime.id, false, sanitizeForPage(raw)),
                    window.location.origin,
                );
            }
        })();
    });

    injectInpageScript(runtime);
}

export {};
