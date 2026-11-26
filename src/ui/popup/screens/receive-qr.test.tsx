// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { initLanguage } from '../../../i18n';
import { ReceiveQr } from './ReceiveQr';
import { walletState, selectedAddress } from '../../lib/store';
import type { AccountType } from '../../../shared/types';
const mocks = vi.hoisted(() => ({ send: vi.fn(), qr: vi.fn(), copy: vi.fn() }));
vi.mock('../../lib/api', () => ({ sendMessage: (...args: unknown[]) => mocks.send(...args) }));
vi.mock('qrcode', () => ({ default: { toCanvas: (...args: unknown[]) => mocks.qr(...args) } }));
const address = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
function account(profile: AccountType, accountAddress = address) {
    walletState.value = {
        ...walletState.value,
        accounts: [
            {
                id: 'receiver',
                address: accountAddress,
                label: 'Receiver',
                createdAt: '2026-10-30',
                signer: { kind: 'software' },
                cryptoType: profile,
            },
        ],
    };
    selectedAddress.value = accountAddress;
}
beforeAll(async () => {
    await initLanguage();
});
beforeEach(() => {
    vi.clearAllMocks();
    mocks.qr.mockResolvedValue(undefined);
    mocks.copy.mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: mocks.copy } });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.stubGlobal(
        'matchMedia',
        vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    );
});
afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});
describe('ReceiveQr canonical receiving form', () => {
    it('removes the previous bitmap throughout replacement-account derivation and failure', async () => {
        account('sr25519');
        mocks.qr.mockImplementation(async (canvas: HTMLCanvasElement, value: string) => {
            canvas.dataset.drawnAddress = value;
        });
        render(<ReceiveQr />);
        const oldCanvas = await screen.findByRole('img', { name: 'Receive' });
        await waitFor(() => expect(oldCanvas.getAttribute('data-drawn-address')).toBe(address));
        let reject!: (error: Error) => void;
        mocks.send.mockImplementation(
            () =>
                new Promise((_resolve, fail) => {
                    reject = fail;
                }),
        );
        await act(() => account('ed25519-hashed', '5FxP1CGMfQdetov1bgdmBiSPEe58LvpGfevEFyC6r54pQLVu'));
        await waitFor(() => expect(mocks.send).toHaveBeenCalled());
        expect(oldCanvas.isConnected).toBe(false);
        expect(screen.queryByRole('img', { name: 'Receive' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Copy Address' })).toBeNull();
        reject(new Error('accounts:recovery.invalid'));
        await screen.findByText('Operation failed');
        expect(screen.queryByRole('img', { name: 'Receive' })).toBeNull();
    });

    it.each(['success', 'failure'])(
        'isolates late drawing of a removed account after replacement %s',
        async (outcome) => {
            account('sr25519');
            let finishOld!: () => void;
            mocks.qr
                .mockImplementationOnce(
                    (canvas: HTMLCanvasElement) =>
                        new Promise<void>((resolve) => {
                            finishOld = () => {
                                canvas.dataset.drawnAddress = address;
                                resolve();
                            };
                        }),
                )
                .mockImplementation(async (canvas: HTMLCanvasElement, value: string) => {
                    canvas.dataset.drawnAddress = value;
                });
            render(<ReceiveQr />);
            await waitFor(() => expect(mocks.qr).toHaveBeenCalled());
            const oldCanvas = screen.getByRole('img', { name: 'Receive' });
            let resolve!: (value: string) => void;
            let reject!: (error: Error) => void;
            mocks.send.mockImplementation(
                () =>
                    new Promise<string>((done, fail) => {
                        resolve = done;
                        reject = fail;
                    }),
            );
            await act(() => account('falcon512-rotating', '5FxP1CGMfQdetov1bgdmBiSPEe58LvpGfevEFyC6r54pQLVu'));
            await waitFor(() => expect(mocks.send).toHaveBeenCalled());
            expect(oldCanvas.isConnected).toBe(false);
            if (outcome === 'failure') {
                reject(new Error('accounts:recovery.invalid'));
                await screen.findByText('Operation failed');
                await act(() => finishOld());
                expect(screen.queryByRole('img', { name: 'Receive' })).toBeNull();
                expect(screen.queryByRole('button', { name: 'Copy Address' })).toBeNull();
                return;
            }
            resolve('tao_next-account');
            await waitFor(() =>
                expect(screen.getByRole('img', { name: 'Receive' }).getAttribute('data-drawn-address')).toBe(
                    'tao_next-account',
                ),
            );
            await act(() => finishOld());
            const currentCanvas = screen.getByRole('img', { name: 'Receive' });
            expect(currentCanvas).not.toBe(oldCanvas);
            expect(currentCanvas.getAttribute('data-drawn-address')).toBe('tao_next-account');
            fireEvent.click(screen.getByRole('button', { name: 'Copy Address' }));
            await waitFor(() => expect(mocks.copy).toHaveBeenCalledWith('tao_next-account'));
        },
    );
    it('does not expose an SS58 fallback when descriptor derivation fails', async () => {
        account('falcon512-rotating');
        mocks.send.mockRejectedValue(new Error('accounts:recovery.invalid'));
        render(<ReceiveQr />);
        await screen.findByText('Operation failed');
        expect(mocks.qr).not.toHaveBeenCalled();
        expect(screen.queryByRole('button', { name: 'Copy Address' })).toBeNull();
    });
    it('never displays or copies an SS58 fallback while rotating descriptor is loading', async () => {
        account('ed25519-hashed');
        let resolve!: (value: string) => void;
        mocks.send.mockImplementation(
            () =>
                new Promise<string>((done) => {
                    resolve = done;
                }),
        );
        render(<ReceiveQr />);
        expect(mocks.qr).not.toHaveBeenCalled();
        expect(screen.queryByRole('button', { name: 'Copy Address' })).toBeNull();
        resolve('tao_canonical-receiving-descriptor');
        await waitFor(() =>
            expect(mocks.qr).toHaveBeenCalledWith(
                expect.anything(),
                'tao_canonical-receiving-descriptor',
                expect.anything(),
            ),
        );
        fireEvent.click(screen.getByRole('button', { name: 'Copy Address' }));
        await waitFor(() => expect(mocks.copy).toHaveBeenCalledWith('tao_canonical-receiving-descriptor'));
    });
    it.each(['sr25519', 'mldsa65-fixed', 'falcon512-fixed', 'falcon1024-fixed'] as const)(
        '%s uses SS58 without a background derivation',
        async (profile) => {
            account(profile);
            render(<ReceiveQr />);
            await waitFor(() => expect(mocks.qr).toHaveBeenCalledWith(expect.anything(), address, expect.anything()));
            expect(mocks.send).not.toHaveBeenCalled();
        },
    );
});
