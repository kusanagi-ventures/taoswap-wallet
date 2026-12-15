const PROVIDER_NAME = 'taoswap-wallet';
const PROVIDER_EVENT = 'wallet#initialized';
const PROVIDER_WAIT_TIMEOUT_MS = 10_000;
const RPC_TIMEOUT_MS = 30_000;
const FINALIZATION_TIMEOUT_MS = 120_000;

const element = (id) => {
    const value = document.getElementById(id);
    if (!value) throw new Error(`Missing dApp UI element: ${id}`);
    return value;
};

const providerStatus = element('provider-status');
const requestOutput = element('request-output');
const responseOutput = element('response-output');
const submissionOutput = element('submission-output');
const errorOutput = element('error-output');
const signedTransactionInput = element('signed-transaction');

const state = {
    extension: null,
    disconnectedExtension: null,
    pending: null,
    pendingKind: null,
    rawResponse: null,
    lastRequest: null,
    lastSubmission: null,
    lastError: null,
};

const format = (value) => JSON.stringify(value, null, 2);

const errorMessage = (error) => (error instanceof Error ? error.message : String(error));

const render = () => {
    providerStatus.textContent = state.extension ? `Connected to ${PROVIDER_NAME}` : `Provider: ${PROVIDER_NAME}`;
    providerStatus.classList.toggle('ready', Boolean(state.extension));
    requestOutput.textContent = format(state.lastRequest);
    responseOutput.textContent = format(state.rawResponse);
    submissionOutput.textContent = format(state.lastSubmission);
    errorOutput.textContent = format(state.lastError);
};

const setError = (error) => {
    state.lastError = { message: errorMessage(error) };
    render();
};

const parseJsonObject = (raw, label) => {
    let value;
    try {
        value = JSON.parse(raw);
    } catch (error) {
        throw new Error(`${label} must be valid JSON: ${errorMessage(error)}`);
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error(`${label} must be a JSON object.`);
    }
    return value;
};

const waitForProvider = async () => {
    if (window.injectedWeb3?.[PROVIDER_NAME]) return;
    await new Promise((resolve, reject) => {
        const timeout = window.setTimeout(
            () => reject(new Error(`${PROVIDER_EVENT} timeout. Is the unpacked extension loaded?`)),
            PROVIDER_WAIT_TIMEOUT_MS,
        );
        window.addEventListener(
            PROVIDER_EVENT,
            () => {
                window.clearTimeout(timeout);
                resolve();
            },
            { once: true },
        );
    });
};

const start = (kind, operation) => {
    if (state.pending) throw new Error(`A ${state.pendingKind} request is already pending.`);
    state.pendingKind = kind;
    state.rawResponse = null;
    state.lastError = null;
    state.pending = Promise.resolve()
        .then(operation)
        .then((result) => {
            state.rawResponse = result;
            if (result?.signedTransaction) signedTransactionInput.value = result.signedTransaction;
            return result;
        })
        .finally(() => {
            state.pendingKind = null;
            render();
        });
    void state.pending.catch(setError);
    render();
};

const rpcRequest = (wsEndpoint, method, params = []) =>
    new Promise((resolve, reject) => {
        const socket = new WebSocket(wsEndpoint);
        const timeout = window.setTimeout(() => {
            socket.close();
            reject(new Error(`RPC ${method} timed out.`));
        }, RPC_TIMEOUT_MS);
        const finish = (result, error) => {
            window.clearTimeout(timeout);
            socket.close();
            if (error) reject(error);
            else resolve(result);
        };
        socket.addEventListener('open', () => {
            socket.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }));
        });
        socket.addEventListener('error', () => finish(null, new Error(`WebSocket connection failed: ${wsEndpoint}`)));
        socket.addEventListener('message', (event) => {
            const message = JSON.parse(event.data);
            if (message.id !== 1) return;
            if (message.error) finish(null, new Error(`RPC ${method} failed: ${format(message.error)}`));
            else finish(message.result);
        });
    });

window.testDapp = {
    async ready() {
        await waitForProvider();
        providerStatus.textContent = `Provider ready: ${PROVIDER_NAME}`;
        providerStatus.classList.add('ready');
    },
    startConnect(appName = 'Taoswap E2E dApp') {
        start('connect', async () => {
            await waitForProvider();
            state.extension = await window.injectedWeb3[PROVIDER_NAME].enable(appName);
            return { connected: true, provider: PROVIDER_NAME };
        });
    },
    async accounts() {
        if (!state.extension) throw new Error('dApp is not connected.');
        return state.extension.accounts.get();
    },
    async disconnect() {
        if (!state.extension) throw new Error('dApp is not connected.');
        await state.extension.disconnect();
        state.disconnectedExtension = state.extension;
        state.extension = null;
        return { disconnected: true };
    },
    async disconnectedAccounts() {
        if (!state.disconnectedExtension) throw new Error('dApp has not disconnected.');
        return state.disconnectedExtension.accounts.get();
    },
    startDisconnectedSignRaw(request) {
        if (!state.disconnectedExtension) throw new Error('dApp has not disconnected.');
        state.lastRequest = request;
        start('signRaw', () => state.disconnectedExtension.signer.signRaw(request));
    },
    startSignPayload(payload, mode) {
        if (!state.extension) throw new Error('dApp is not connected.');
        const request = { ...payload };
        if (mode === 'omit') delete request.withSignedTransaction;
        else if (mode === 'true' || mode === 'false') request.withSignedTransaction = mode === 'true';
        else throw new Error(`Unsupported withSignedTransaction mode: ${String(mode)}`);
        state.lastRequest = request;
        start('signPayload', () => state.extension.signer.signPayload(request));
    },
    startSignRaw(request) {
        if (!state.extension) throw new Error('dApp is not connected.');
        state.lastRequest = request;
        start('signRaw', () => state.extension.signer.signRaw(request));
    },
    async finish() {
        if (!state.pending) throw new Error('No dApp request is pending.');
        const pending = state.pending;
        try {
            return await pending;
        } finally {
            state.pending = null;
        }
    },
    async notifyTxSubmitted(params) {
        if (!state.extension) throw new Error('dApp is not connected.');
        await state.extension.signer.notifyTxSubmitted(params);
        return { notified: true };
    },
    rpc(wsEndpoint, method, params = []) {
        return rpcRequest(wsEndpoint, method, params);
    },
    async submitSignedTransaction(wsEndpoint, signedTransaction) {
        state.lastSubmission = null;
        render();
        if (typeof signedTransaction !== 'string' || !/^0x(?:[0-9a-f]{2})+$/i.test(signedTransaction)) {
            throw new Error('A valid byte-aligned signed transaction is required for submission.');
        }
        const submission = await new Promise((resolve, reject) => {
            const socket = new WebSocket(wsEndpoint);
            const timeout = window.setTimeout(() => {
                socket.close();
                reject(new Error('Transaction finalization timeout.'));
            }, FINALIZATION_TIMEOUT_MS);
            let subscriptionId = null;
            let finalizedBlockHash = null;
            const finish = (result, error) => {
                window.clearTimeout(timeout);
                socket.close();
                if (error) reject(error);
                else resolve(result);
            };
            socket.addEventListener('open', () => {
                socket.send(
                    JSON.stringify({
                        jsonrpc: '2.0',
                        id: 1,
                        method: 'author_submitAndWatchExtrinsic',
                        params: [signedTransaction],
                    }),
                );
            });
            socket.addEventListener('error', () =>
                finish(null, new Error(`WebSocket connection failed: ${wsEndpoint}`)),
            );
            socket.addEventListener('message', (event) => {
                const message = JSON.parse(event.data);
                if (message.id === 1) {
                    if (message.error) {
                        finish(null, new Error(`Transaction submission failed: ${format(message.error)}`));
                        return;
                    }
                    subscriptionId = message.result;
                    return;
                }
                if (message.id === 2) {
                    if (message.error) {
                        finish(null, new Error(`Finalized block lookup failed: ${format(message.error)}`));
                        return;
                    }
                    const extrinsicIndex = message.result.block.extrinsics.indexOf(signedTransaction);
                    if (extrinsicIndex < 0) {
                        finish(null, new Error('Finalized block did not contain the submitted transaction.'));
                        return;
                    }
                    finish({ blockHash: finalizedBlockHash, extrinsicIndex, signedTransaction });
                    return;
                }
                const status = message.params?.result;
                if (message.params?.subscription !== subscriptionId || !status) return;
                if (status.finalized) {
                    finalizedBlockHash = status.finalized;
                    socket.send(
                        JSON.stringify({
                            jsonrpc: '2.0',
                            id: 2,
                            method: 'chain_getBlock',
                            params: [status.finalized],
                        }),
                    );
                    return;
                }
                for (const terminal of ['invalid', 'dropped', 'usurped', 'finalityTimeout']) {
                    if (status[terminal] !== undefined) {
                        finish(null, new Error(`Transaction ${terminal}.`));
                        return;
                    }
                }
            });
        });
        state.lastSubmission = submission;
        render();
        return submission;
    },
    snapshot() {
        return {
            pendingKind: state.pendingKind,
            rawResponse: state.rawResponse,
            lastRequest: state.lastRequest,
            lastSubmission: state.lastSubmission,
            lastError: state.lastError,
            signedTransaction: signedTransactionInput.value,
        };
    },
};

const runUiAction = async (operation) => {
    state.lastError = null;
    state.rawResponse = null;
    render();
    try {
        const result = await operation();
        if (result !== undefined) state.rawResponse = result;
    } catch (error) {
        setError(error);
    } finally {
        render();
    }
};

element('connect').addEventListener('click', () => {
    void runUiAction(async () => {
        window.testDapp.startConnect(element('app-name').value.trim() || 'Taoswap E2E dApp');
        return window.testDapp.finish();
    });
});

element('accounts').addEventListener('click', () => {
    void runUiAction(() => window.testDapp.accounts());
});

element('check-endpoint').addEventListener('click', () => {
    void runUiAction(async () => ({
        endpoint: element('rpc-endpoint').value.trim(),
        finalizedHead: await window.testDapp.rpc(element('rpc-endpoint').value.trim(), 'chain_getFinalizedHead'),
    }));
});

element('disconnect').addEventListener('click', () => {
    void runUiAction(() => window.testDapp.disconnect());
});

element('sign-payload-button').addEventListener('click', () => {
    void runUiAction(async () => {
        const payload = parseJsonObject(element('sign-payload').value, 'Signer payload');
        window.testDapp.startSignPayload(payload, element('signed-transaction-mode').value);
        return window.testDapp.finish();
    });
});

element('sign-raw-button').addEventListener('click', () => {
    void runUiAction(async () => {
        window.testDapp.startSignRaw({
            address: element('raw-address').value.trim(),
            data: element('raw-data').value.trim(),
            type: element('raw-type').value,
        });
        return window.testDapp.finish();
    });
});

element('submit-transaction').addEventListener('click', () => {
    void runUiAction(() =>
        window.testDapp.submitSignedTransaction(
            element('rpc-endpoint').value.trim(),
            signedTransactionInput.value.trim(),
        ),
    );
});

element('notify').addEventListener('click', () => {
    void runUiAction(() =>
        window.testDapp.notifyTxSubmitted(parseJsonObject(element('notify-params').value, 'Notification params')),
    );
});

void waitForProvider()
    .then(() => {
        providerStatus.textContent = `Provider ready: ${PROVIDER_NAME}`;
        providerStatus.classList.add('ready');
    })
    .catch(setError);

render();
