/**
 * Ledger transport layer in the service worker: service.
 */
import { LedgerGeneric } from '@polkadot/hw-ledger';
import type { HexString } from '@polkadot/util/types';
import { BITTENSOR_SS58_PREFIX, LEDGER_APPROVAL_TIMEOUT_MS } from '../../shared/constants';
import { debug, errDetail } from '../../shared/logger';
import { detectLedgerCapabilities } from '../../shared/ledger-capabilities';
import {
    classifyLedgerError,
    LEDGER_ERROR,
    LedgerError,
    LEDGER_ERROR_ENGLISH,
    type LedgerErrorCode,
    isLedgerRetryableCode,
} from '../../shared/ledger-errors';
import type { LedgerIsAppOpenResult } from '../../shared/messages';
import type { LedgerAccountCandidate, LedgerCapabilities, LedgerConnectedDevice } from '../../shared/types';

const LEDGER_VENDOR_ID = 0x2c97;
const LEDGER_LOCK_NAME = 'tao-wallet-ledger-lock';
const DEFAULT_ACCOUNT_BATCH_SIZE = 3;
const DEFAULT_LEDGER_ADDRESS_OFFSET = 0;
const LEDGER_SLIP44 = 0x00000162; // Polkadot/Bittensor path convention used by polkadot-js extension.
const LEDGER_CHAIN: 'bittensor' = 'bittensor';
const LEDGER_RETRY_COUNT = 3;
const LEDGER_ALREADY_OPEN_RETRY_COUNT = 2;
const LEDGER_RETRY_DELAY_MS = 200;
const LEDGER_OP_TIMEOUT_MS = 20_000;
const LEDGER_MAX_RECOVERY_FAILURES = 2;
const LEDGER_RECOVERY_GRACE_MS = 200;

type LedgerFetchMode = 'sequential' | 'by_index';
type LedgerTransportType = 'hid' | 'webusb';
type LedgerOperationName = 'is_app_open' | 'fetch_accounts' | 'sign_raw' | 'sign_payload';
type LedgerLifecycleState = 'idle' | 'running' | 'recovering' | 'poisoned';

export interface LedgerFetchRequest {
    mode: LedgerFetchMode;
    count?: number;
    startAccountIndex?: number;
    accountIndices?: number[];
    addressOffset?: number;
    existingAddresses?: Set<string>;
    watchOnlyAddresses?: Set<string>;
}

function delay(ms: number): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, ms);
    });
}

function ensureLedgerNavigatorSupport(): void {
    if (typeof navigator === 'undefined') {
        throw new Error('Ledger API unavailable in this runtime.');
    }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, opName: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const timeoutId = setTimeout(
            () => reject(new Error(`${opName} timed out after ${Math.round(timeoutMs / 1000)}s`)),
            timeoutMs,
        );
        promise.then(
            (value) => {
                clearTimeout(timeoutId);
                resolve(value);
            },
            (error) => {
                clearTimeout(timeoutId);
                reject(error);
            },
        );
    });
}

function toDerivationPath(accountIndex: number, addressOffset: number): string {
    return `m/44'/${LEDGER_SLIP44}'/${accountIndex}'/0'/${addressOffset}'`;
}

export interface LedgerDeviceVerify {
    expectedPublicKeyHex: string;
    deviceName?: string;
}

function normalizeHex(input: string): HexString {
    if (input.startsWith('0x')) return input as HexString;
    return `0x${input}` as HexString;
}

function parseVersion(version: [number, number, number]): string {
    return `${version[0]}.${version[1]}.${version[2]}`;
}

function isLikelyLedgerDevice(device: { vendorId?: number; productName?: string | null }): boolean {
    if (device.vendorId === LEDGER_VENDOR_ID) return true;
    const name = (device.productName ?? '').toLowerCase();
    return name.includes('ledger') || name.includes('nano');
}

export class LedgerService {
    private client: LedgerGeneric | null = null;
    private currentTransport: LedgerTransportType | null = null;
    private preferredTransport: LedgerTransportType | null = null;
    private operationChain: Promise<void> = Promise.resolve();
    private lifecycleState: LedgerLifecycleState = 'idle';
    private recoveryFailures = 0;
    private operationCounter = 0;
    private signingInProgress = false;
    private lastAppOpenResult: LedgerIsAppOpenResult | null = null;

    getCapabilities(): LedgerCapabilities {
        return detectLedgerCapabilities();
    }

    setPreferredTransport(transport: LedgerTransportType | null): void {
        this.preferredTransport = transport;
        this.trace('preferred_transport', { transport });
    }

    async listAuthorizedDevices(): Promise<LedgerConnectedDevice[]> {
        ensureLedgerNavigatorSupport();
        const devices: LedgerConnectedDevice[] = [];

        if (navigator.hid && typeof navigator.hid.getDevices === 'function') {
            const hidDevices = await navigator.hid.getDevices();
            for (const device of hidDevices) {
                if (!isLikelyLedgerDevice(device)) continue;
                devices.push({
                    vendorId: device.vendorId,
                    productId: device.productId,
                    productName: device.productName || 'Ledger Device',
                    opened: device.opened,
                });
            }
        }

        if (navigator.usb && typeof navigator.usb.getDevices === 'function') {
            const usbDevices = await navigator.usb.getDevices();
            for (const device of usbDevices) {
                if (!isLikelyLedgerDevice(device)) continue;
                devices.push({
                    vendorId: device.vendorId,
                    productId: device.productId,
                    productName: device.productName || 'Ledger Device',
                    opened: device.opened,
                });
            }
        }

        return devices;
    }

    async isPolkadotAppOpen(): Promise<LedgerIsAppOpenResult> {
        if (this.signingInProgress && this.lastAppOpenResult) {
            return this.lastAppOpenResult;
        }

        return this.runOperation(
            'is_app_open',
            async () => {
                const ledger = await this.getClient();
                const result = await withTimeout(ledger.getVersion(), LEDGER_OP_TIMEOUT_MS, 'ledger getVersion');
                const locked = Boolean(result.isLocked);
                const appState: LedgerIsAppOpenResult = {
                    open: !locked,
                    deviceLocked: locked,
                    version: parseVersion(result.version),
                };
                this.lastAppOpenResult = appState;
                return appState;
            },
            { retryOnBusy: false },
        );
    }

    async fetchAccounts(request: LedgerFetchRequest): Promise<LedgerAccountCandidate[]> {
        return this.runOperation('fetch_accounts', async () => {
            const ledger = await this.getClient();
            const addressOffset = request.addressOffset ?? DEFAULT_LEDGER_ADDRESS_OFFSET;
            const accountIndices = this.resolveRequestedIndices(request);
            const candidates: LedgerAccountCandidate[] = [];

            for (const accountIndex of accountIndices) {
                const address = await withTimeout(
                    ledger.getAddress(BITTENSOR_SS58_PREFIX, false, accountIndex, addressOffset),
                    LEDGER_OP_TIMEOUT_MS,
                    'ledger getAddress',
                );
                candidates.push({
                    address: address.address,
                    publicKeyHex: normalizeHex(address.publicKey),
                    derivationPath: toDerivationPath(accountIndex, addressOffset),
                    accountIndex,
                    addressOffset,
                    exists: request.existingAddresses?.has(address.address) ?? false,
                    watchOnly: request.watchOnlyAddresses?.has(address.address) ?? false,
                });
            }

            return candidates;
        });
    }

    private async verifyConnectedDevice(
        ledger: LedgerGeneric,
        accountIndex: number,
        addressOffset: number,
        verify: LedgerDeviceVerify,
    ): Promise<void> {
        const { publicKey } = await withTimeout(
            ledger.getAddress(BITTENSOR_SS58_PREFIX, false, accountIndex, addressOffset),
            LEDGER_OP_TIMEOUT_MS,
            'ledger getAddress',
        );
        const connectedPk = normalizeHex(publicKey);
        const expectedPk = normalizeHex(verify.expectedPublicKeyHex);
        if (connectedPk !== expectedPk) {
            const deviceLabel = verify.deviceName
                ? `Please connect your ${verify.deviceName} and retry.`
                : 'Please connect the device that holds this account.';
            throw new LedgerError({
                code: LEDGER_ERROR.WRONG_DEVICE,
                message: `Wrong Ledger device. ${deviceLabel}`,
                retryable: true,
            });
        }
    }

    async signRaw(
        payload: Uint8Array,
        accountIndex: number,
        addressOffset: number,
        verify?: LedgerDeviceVerify,
    ): Promise<HexString> {
        return this.runOperation('sign_raw', async () => {
            const ledger = await this.getClient();
            if (verify) {
                await this.verifyConnectedDevice(ledger, accountIndex, addressOffset, verify);
            }
            const signature = await withTimeout(
                ledger.signRaw(payload, accountIndex, addressOffset),
                LEDGER_APPROVAL_TIMEOUT_MS,
                'ledger signRaw',
            );
            return normalizeHex(signature.signature);
        });
    }

    async signPayloadWithMetadata(
        payload: Uint8Array,
        metadataProof: Uint8Array,
        accountIndex: number,
        addressOffset: number,
        verify?: LedgerDeviceVerify,
    ): Promise<HexString> {
        return this.runOperation('sign_payload', async () => {
            const ledger = await this.getClient();
            if (verify) {
                await this.verifyConnectedDevice(ledger, accountIndex, addressOffset, verify);
            }
            const signature = await withTimeout(
                ledger.signWithMetadata(payload, accountIndex, addressOffset, {
                    metadata: Buffer.from(metadataProof),
                }),
                LEDGER_APPROVAL_TIMEOUT_MS,
                'ledger signWithMetadata',
            );
            return normalizeHex(signature.signature);
        });
    }

    async clearClient(): Promise<void> {
        await this.destroyClient('manual_clear');
    }

    async destroyClient(reason: string): Promise<void> {
        this.trace('client_destroy', { reason });
        this.client = null;
        this.currentTransport = null;
        try {
            await this.forceReleaseDeviceHandles();
        } catch (err) {
            debug('[ledger]', 'force release device handles failed', errDetail(err));
        }
    }

    async forceReleaseDeviceHandles(): Promise<void> {
        ensureLedgerNavigatorSupport();
        this.trace('force_release_start', {});

        if (navigator.hid && typeof navigator.hid.getDevices === 'function') {
            const hidDevices = await navigator.hid.getDevices();
            for (const device of hidDevices) {
                if (device.vendorId !== LEDGER_VENDOR_ID) continue;
                if (!device.opened || typeof device.close !== 'function') continue;
                try {
                    await device.close();
                } catch (err) {
                    debug('[ledger]', 'HID device close failed', errDetail(err));
                }
            }
        }

        if (navigator.usb && typeof navigator.usb.getDevices === 'function') {
            const usbDevices = await navigator.usb.getDevices();
            for (const device of usbDevices) {
                if (device.vendorId !== LEDGER_VENDOR_ID) continue;
                if (!device.opened || typeof device.close !== 'function') continue;
                try {
                    await device.close();
                } catch (err) {
                    debug('[ledger]', 'WebUSB device close failed', errDetail(err));
                }
            }
        }

        this.trace('force_release_end', {});
    }

    private resolveRequestedIndices(request: LedgerFetchRequest): number[] {
        if (request.mode === 'by_index') {
            const indices = Array.isArray(request.accountIndices)
                ? request.accountIndices
                      .map((value) => Number(value))
                      .filter((value) => Number.isInteger(value) && value >= 0)
                : [];
            return [...new Set(indices)].slice(0, 20);
        }

        const start = Math.max(0, Number(request.startAccountIndex ?? 0));
        const count = Math.max(1, Math.min(20, Number(request.count ?? DEFAULT_ACCOUNT_BATCH_SIZE)));
        return Array.from({ length: count }, (_, i) => start + i);
    }

    private async getClient(): Promise<LedgerGeneric> {
        const nextTransport = await this.pickTransport();
        if (!this.client || this.currentTransport !== nextTransport) {
            // Use Polkadot generic app compatibility path. Bittensor accounts still derive via SLIP44=354.
            this.client = new LedgerGeneric(nextTransport, LEDGER_CHAIN, LEDGER_SLIP44);
            this.currentTransport = nextTransport;
        }
        return this.client;
    }

    private async pickTransport(): Promise<LedgerTransportType> {
        ensureLedgerNavigatorSupport();
        if (this.preferredTransport === 'hid' && navigator.hid && typeof navigator.hid.getDevices === 'function') {
            return 'hid';
        }
        if (this.preferredTransport === 'webusb' && navigator.usb && typeof navigator.usb.getDevices === 'function') {
            return 'webusb';
        }
        if (navigator.hid && typeof navigator.hid.getDevices === 'function') {
            const hidDevices = await navigator.hid.getDevices();
            if (
                hidDevices.some((device: { vendorId: number; productName?: string | null }) =>
                    isLikelyLedgerDevice(device),
                )
            ) {
                return 'hid';
            }
        }

        if (navigator.usb && typeof navigator.usb.getDevices === 'function') {
            const usbDevices = await navigator.usb.getDevices();
            if (
                usbDevices.some((device: { vendorId: number; productName?: string | null }) =>
                    isLikelyLedgerDevice(device),
                )
            ) {
                return 'webusb';
            }
        }

        throw new Error('No authorized Ledger device found. Connect and authorize the device first.');
    }

    private async runOperation<T>(
        operationName: LedgerOperationName,
        op: () => Promise<T>,
        options: { retryOnBusy?: boolean } = {},
    ): Promise<T> {
        const opId = this.nextOperationId(operationName);
        let resolveNext!: () => void;
        const next = new Promise<void>((resolve) => {
            resolveNext = resolve;
        });
        const prev = this.operationChain;
        this.operationChain = prev.then(() => next);

        try {
            await prev;
            this.assertNotPoisoned(opId, operationName);
            this.lifecycleState = 'running';
            if (operationName === 'sign_raw' || operationName === 'sign_payload') {
                this.signingInProgress = true;
            }
            this.trace('operation_start', { opId, operationName });
            const result = await this.withRecoveryPolicy(
                operationName,
                opId,
                async () => {
                    if (!navigator.locks) {
                        return op();
                    }
                    return navigator.locks.request(LEDGER_LOCK_NAME, async () => op());
                },
                options.retryOnBusy ?? true,
            );
            this.trace('operation_success', { opId, operationName });
            return result;
        } catch (error) {
            const wrapped = this.toLedgerOperationError(error, opId, operationName);
            this.trace('operation_fail', {
                opId,
                operationName,
                code: wrapped.code,
                message: wrapped.message,
            });
            throw wrapped;
        } finally {
            this.signingInProgress = false;
            if (this.lifecycleState !== 'poisoned') {
                this.lifecycleState = 'idle';
            }
            try {
                await this.destroyClient('operation_finalize');
            } finally {
                resolveNext();
            }
        }
    }

    private async withRecoveryPolicy<T>(
        operationName: LedgerOperationName,
        opId: string,
        action: () => Promise<T>,
        retryOnBusy: boolean,
    ): Promise<T> {
        let attempt = 0;

        while (true) {
            try {
                return await action();
            } catch (error) {
                attempt += 1;
                const wrapped = this.toLedgerOperationError(error, opId, operationName);
                const shouldRetry = this.shouldRetry(wrapped.code, attempt, retryOnBusy);
                this.trace('operation_attempt_fail', {
                    opId,
                    operationName,
                    attempt,
                    code: wrapped.code,
                    retryOnBusy,
                    shouldRetry,
                });

                if (!shouldRetry) {
                    if (wrapped.code === LEDGER_ERROR.DISCONNECTED) {
                        await this.destroyClient('disconnected_terminal');
                    }
                    throw wrapped;
                }

                await this.recoverClient(wrapped.code, opId, operationName, attempt);
                await delay(this.retryDelayFor(wrapped.code, attempt));
            }
        }
    }

    private async recoverClient(
        code: LedgerErrorCode,
        opId: string,
        operationName: LedgerOperationName,
        attempt: number,
    ): Promise<void> {
        if (!isLedgerRetryableCode(code)) return;

        this.lifecycleState = 'recovering';
        this.trace('recovery_start', { opId, operationName, attempt, code });

        try {
            switch (code) {
                case LEDGER_ERROR.DEVICE_ALREADY_OPEN:
                    await this.destroyClient('device_already_open');
                    break;
                case LEDGER_ERROR.DISCONNECTED:
                    await this.destroyClient('device_disconnected');
                    break;
                case LEDGER_ERROR.DEVICE_BUSY:
                    // Keep current client and do a timed retry.
                    break;
                case LEDGER_ERROR.TRANSPORT_LOCKED:
                    await this.destroyClient('transport_locked');
                    break;
                case LEDGER_ERROR.APP_NOT_OPEN:
                case LEDGER_ERROR.USER_REJECTED:
                case LEDGER_ERROR.UNKNOWN:
                default:
                    break;
            }

            this.recoveryFailures = 0;
            await delay(LEDGER_RECOVERY_GRACE_MS);
            this.trace('recovery_success', { opId, operationName, attempt, code });
        } catch (error) {
            this.recoveryFailures += 1;
            const wrapped = this.toLedgerOperationError(error, opId, operationName);
            this.trace('recovery_fail', {
                opId,
                operationName,
                attempt,
                code,
                recoveryFailures: this.recoveryFailures,
                errorCode: wrapped.code,
            });

            if (this.recoveryFailures >= LEDGER_MAX_RECOVERY_FAILURES) {
                this.lifecycleState = 'poisoned';
                throw new LedgerError({
                    code: LEDGER_ERROR.TRANSPORT_LOCKED,
                    opId,
                    operation: operationName,
                    retryable: false,
                    causeMessage: wrapped.message,
                    message: 'Ledger service entered a poisoned recovery state. Reconnect device and retry.',
                });
            }

            throw wrapped;
        } finally {
            if (this.lifecycleState !== 'poisoned') {
                this.lifecycleState = 'running';
            }
        }
    }

    private shouldRetry(code: LedgerErrorCode, attempt: number, retryOnBusy: boolean): boolean {
        switch (code) {
            case LEDGER_ERROR.DEVICE_BUSY:
                return retryOnBusy && attempt < LEDGER_RETRY_COUNT;
            case LEDGER_ERROR.TRANSPORT_LOCKED:
                return attempt < LEDGER_RETRY_COUNT;
            case LEDGER_ERROR.DEVICE_ALREADY_OPEN:
                return attempt < LEDGER_ALREADY_OPEN_RETRY_COUNT;
            case LEDGER_ERROR.DISCONNECTED:
                return attempt < LEDGER_RETRY_COUNT;
            case LEDGER_ERROR.APP_NOT_OPEN:
            case LEDGER_ERROR.USER_REJECTED:
            case LEDGER_ERROR.UNKNOWN:
            default:
                return false;
        }
    }

    private retryDelayFor(code: LedgerErrorCode, attempt: number): number {
        switch (code) {
            case LEDGER_ERROR.TRANSPORT_LOCKED:
                return LEDGER_RETRY_DELAY_MS * (attempt + 1);
            case LEDGER_ERROR.DEVICE_ALREADY_OPEN:
                return 500 * attempt;
            case LEDGER_ERROR.DISCONNECTED:
                return LEDGER_RETRY_DELAY_MS * 2 * attempt;
            case LEDGER_ERROR.DEVICE_BUSY:
                return LEDGER_RETRY_DELAY_MS * attempt;
            case LEDGER_ERROR.APP_NOT_OPEN:
            case LEDGER_ERROR.USER_REJECTED:
            case LEDGER_ERROR.UNKNOWN:
            default:
                return LEDGER_RETRY_DELAY_MS;
        }
    }

    private toLedgerOperationError(error: unknown, opId: string, operationName: LedgerOperationName): LedgerError {
        if (error instanceof LedgerError) {
            return error;
        }

        const code = classifyLedgerError(error);
        const mappedMessage =
            code === LEDGER_ERROR.UNKNOWN
                ? error instanceof Error
                    ? error.message
                    : typeof (error as { message?: unknown })?.message === 'string'
                      ? (error as { message: string }).message
                      : LEDGER_ERROR_ENGLISH[code]
                : LEDGER_ERROR_ENGLISH[code];
        return new LedgerError({
            code,
            opId,
            operation: operationName,
            retryable: isLedgerRetryableCode(code),
            causeMessage: error instanceof Error ? error.message : String(error),
            message: mappedMessage,
        });
    }

    private assertNotPoisoned(opId: string, operationName: LedgerOperationName): void {
        if (this.lifecycleState !== 'poisoned') return;
        throw new LedgerError({
            code: LEDGER_ERROR.TRANSPORT_LOCKED,
            opId,
            operation: operationName,
            retryable: false,
            message: 'Ledger service is in poisoned state. Reconnect Ledger and retry.',
        });
    }

    private nextOperationId(operationName: LedgerOperationName): string {
        this.operationCounter += 1;
        return `${operationName}-${Date.now()}-${this.operationCounter}`;
    }

    private trace(event: string, payload: Record<string, unknown>): void {
        debug('[ledger-service]', {
            event,
            lifecycleState: this.lifecycleState,
            ts: Date.now(),
            ...payload,
        });
    }
}

export const ledgerService = new LedgerService();
