/**
 * Unit tests for ledger-service-pure (src/background/__tests__/ledger-service-pure.test.ts).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LedgerService } from '../ledger/service';
import { LEDGER_ERROR } from '../../shared/ledger-errors';

const getAddressMock = vi.fn();
const getVersionMock = vi.fn();
const signRawMock = vi.fn();

vi.mock('@polkadot/hw-ledger', () => ({
    LedgerGeneric: vi.fn().mockImplementation(function MockLedgerGeneric() {
        return {
            getAddress: getAddressMock,
            getVersion: getVersionMock,
            signRaw: signRawMock,
            signWithMetadata: vi.fn(),
        };
    }),
}));

function setNavigatorDevices(params: { hid?: unknown[]; usb?: unknown[]; withLocks?: boolean }): void {
    Object.defineProperty(globalThis, 'navigator', {
        value: {
            hid: { getDevices: vi.fn(async () => params.hid ?? []) },
            usb: { getDevices: vi.fn(async () => params.usb ?? []) },
            ...(params.withLocks
                ? { locks: { request: vi.fn(async (_name: string, fn: () => Promise<unknown>) => fn()) } }
                : {}),
        },
        configurable: true,
    });
}

describe('LedgerService pure and deterministic logic', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('listAuthorizedDevices matches Ledger vendorId and product name heuristics', async () => {
        setNavigatorDevices({
            hid: [
                { vendorId: 0x2c97, productId: 1, productName: 'Unknown', opened: true },
                { vendorId: 1234, productId: 2, productName: 'Ledger Nano S', opened: false },
                { vendorId: 9999, productId: 3, productName: 'Not Ledger', opened: false },
            ],
        });
        const service = new LedgerService();
        const devices = await service.listAuthorizedDevices();

        expect(devices).toHaveLength(3);
        expect(devices[0].vendorId).toBe(0x2c97);
    });

    it('isPolkadotAppOpen returns parsed version string', async () => {
        setNavigatorDevices({
            hid: [{ vendorId: 0x2c97, productId: 1, productName: 'Ledger', opened: true }],
        });
        getVersionMock.mockResolvedValueOnce({ isLocked: false, version: [2, 1, 0] });
        const service = new LedgerService();

        const result = await service.isPolkadotAppOpen();
        expect(result).toEqual({ open: true, deviceLocked: false, version: '2.1.0' });
    });

    it('isPolkadotAppOpen reports deviceLocked when getVersion says locked', async () => {
        setNavigatorDevices({
            hid: [{ vendorId: 0x2c97, productId: 1, productName: 'Ledger', opened: true }],
        });
        getVersionMock.mockResolvedValueOnce({ isLocked: true, version: [1, 0, 0] });
        const service = new LedgerService();

        const result = await service.isPolkadotAppOpen();
        expect(result).toEqual({ open: false, deviceLocked: true, version: '1.0.0' });
    });

    it('fetchAccounts generates derivation path and normalizes publicKey hex', async () => {
        setNavigatorDevices({
            hid: [{ vendorId: 0x2c97, productId: 1, productName: 'Ledger', opened: true }],
        });
        getAddressMock.mockResolvedValueOnce({
            address: '5LedgerAddr',
            publicKey: 'aabbcc',
        });
        const service = new LedgerService();

        const accounts = await service.fetchAccounts({
            mode: 'sequential',
            startAccountIndex: 5,
            count: 1,
            addressOffset: 2,
        });

        expect(accounts[0].derivationPath).toBe("m/44'/354'/5'/0'/2'");
        expect(accounts[0].publicKeyHex).toBe('0xaabbcc');
    });

    it('signRaw normalizes signature hex prefix', async () => {
        setNavigatorDevices({
            hid: [{ vendorId: 0x2c97, productId: 1, productName: 'Ledger', opened: true }],
        });
        signRawMock.mockResolvedValueOnce({ signature: 'deadbeef' });
        const service = new LedgerService();

        const signature = await service.signRaw(new Uint8Array([1, 2]), 0, 0);
        expect(signature).toBe('0xdeadbeef');
    });

    it('signRaw throws LEDGER_WRONG_DEVICE when connected device has different public key', async () => {
        setNavigatorDevices({
            hid: [{ vendorId: 0x2c97, productId: 1, productName: 'Ledger', opened: true }],
        });
        const wrongPk = `${'ff'.repeat(32)}`;
        const expectedPk = `0x${'11'.repeat(32)}`;
        getAddressMock.mockResolvedValueOnce({ address: '5Wrong', publicKey: wrongPk });
        const service = new LedgerService();

        await expect(
            service.signRaw(new Uint8Array([1]), 0, 0, {
                expectedPublicKeyHex: expectedPk,
                deviceName: 'Nano S Plus',
            }),
        ).rejects.toMatchObject({
            code: LEDGER_ERROR.WRONG_DEVICE,
            message: expect.stringContaining('Nano S Plus'),
        });
    });

    it('signRaw throws generic message when deviceName is not provided', async () => {
        setNavigatorDevices({
            hid: [{ vendorId: 0x2c97, productId: 1, productName: 'Ledger', opened: true }],
        });
        const wrongPk = `${'ff'.repeat(32)}`;
        const expectedPk = `0x${'11'.repeat(32)}`;
        getAddressMock.mockResolvedValueOnce({ address: '5Wrong', publicKey: wrongPk });
        const service = new LedgerService();

        await expect(
            service.signRaw(new Uint8Array([1]), 0, 0, {
                expectedPublicKeyHex: expectedPk,
            }),
        ).rejects.toThrow('connect the device that holds this account');
    });

    it('signRaw proceeds when connected device matches expected public key', async () => {
        setNavigatorDevices({
            hid: [{ vendorId: 0x2c97, productId: 1, productName: 'Ledger', opened: true }],
        });
        const pk = `${'11'.repeat(32)}`;
        getAddressMock.mockResolvedValueOnce({ address: '5Correct', publicKey: pk });
        signRawMock.mockResolvedValueOnce({ signature: 'aabb' });
        const service = new LedgerService();

        const signature = await service.signRaw(new Uint8Array([1]), 0, 0, {
            expectedPublicKeyHex: `0x${pk}`,
        });
        expect(signature).toBe('0xaabb');
    });

    it('gives up on a device that never says which account it holds, and answers the next request', async () => {
        vi.useFakeTimers();
        try {
            setNavigatorDevices({
                hid: [{ vendorId: 0x2c97, productId: 1, productName: 'Ledger', opened: true }],
            });
            getAddressMock.mockReturnValueOnce(new Promise(() => {}));
            getVersionMock.mockResolvedValueOnce({ isLocked: false, version: [2, 1, 0] });
            const service = new LedgerService();

            const outcomes = Promise.allSettled([
                service.signRaw(new Uint8Array([1]), 0, 0, { expectedPublicKeyHex: `0x${'11'.repeat(32)}` }),
                service.isPolkadotAppOpen(),
            ]);
            await vi.advanceTimersByTimeAsync(20_000);

            await expect(outcomes).resolves.toMatchObject([
                { status: 'rejected', reason: { message: 'ledger getAddress timed out after 20s' } },
                { status: 'fulfilled', value: { open: true } },
            ]);
            expect(signRawMock).not.toHaveBeenCalled();
        } finally {
            vi.useRealTimers();
        }
    });

    it('resolveRequestedIndices handles by_index mode with dedupe/filter/limit', () => {
        const service = new LedgerService() as unknown as {
            resolveRequestedIndices: (req: unknown) => number[];
        };
        const indices = service.resolveRequestedIndices({
            mode: 'by_index',
            accountIndices: [1, 2, 2, -1, 3.5, 0, 1],
        });
        expect(indices).toEqual([1, 2, 0]);
    });

    it('resolveRequestedIndices handles sequential mode bounds', () => {
        const service = new LedgerService() as unknown as {
            resolveRequestedIndices: (req: unknown) => number[];
        };
        const indices = service.resolveRequestedIndices({
            mode: 'sequential',
            startAccountIndex: -5,
            count: 3,
        });
        expect(indices).toEqual([0, 1, 2]);
    });

    it('shouldRetry returns expected values per code', () => {
        const service = new LedgerService() as unknown as {
            shouldRetry: (code: string, attempt: number, retryOnBusy: boolean) => boolean;
        };
        expect(service.shouldRetry(LEDGER_ERROR.DISCONNECTED, 1, true)).toBe(true);
        expect(service.shouldRetry(LEDGER_ERROR.USER_REJECTED, 1, true)).toBe(false);
        expect(service.shouldRetry(LEDGER_ERROR.DEVICE_BUSY, 1, true)).toBe(true);
        expect(service.shouldRetry(LEDGER_ERROR.TRANSPORT_LOCKED, 1, true)).toBe(true);
        expect(service.shouldRetry(LEDGER_ERROR.UNKNOWN, 1, true)).toBe(false);
    });

    it('retryDelayFor scales by code and attempt', () => {
        const service = new LedgerService() as unknown as {
            retryDelayFor: (code: string, attempt: number) => number;
        };
        expect(service.retryDelayFor(LEDGER_ERROR.DEVICE_BUSY, 1)).toBe(200);
        expect(service.retryDelayFor(LEDGER_ERROR.TRANSPORT_LOCKED, 2)).toBe(600);
        expect(service.retryDelayFor(LEDGER_ERROR.DISCONNECTED, 2)).toBe(800);
        expect(service.retryDelayFor(LEDGER_ERROR.DEVICE_ALREADY_OPEN, 2)).toBe(1000);
    });

    it('resolveRequestedIndices caps sequential count to 20', () => {
        const service = new LedgerService() as unknown as {
            resolveRequestedIndices: (req: unknown) => number[];
        };
        const indices = service.resolveRequestedIndices({
            mode: 'sequential',
            startAccountIndex: 0,
            count: 100,
        });
        expect(indices).toHaveLength(20);
        expect(indices[19]).toBe(19);
    });

    it('resolveRequestedIndices caps by_index list to 20', () => {
        const service = new LedgerService() as unknown as {
            resolveRequestedIndices: (req: unknown) => number[];
        };
        const many = Array.from({ length: 30 }, (_, i) => i);
        const indices = service.resolveRequestedIndices({ mode: 'by_index', accountIndices: many });
        expect(indices).toHaveLength(20);
        expect(indices[0]).toBe(0);
        expect(indices[19]).toBe(19);
    });
});
