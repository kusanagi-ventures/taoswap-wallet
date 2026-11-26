/**
 * Unit tests for multisig-controller (src/background/controller/__tests__/multisig-controller.test.ts).
 */
import { describe, expect, it, vi } from 'vitest';
import { WalletController } from '..';
import * as multisigOps from '../multisig';
import { KIND, type VaultUnlockedState } from '../../../shared/types';
import { WALLET_MANAGED_PURE_PROXY_TYPE } from '../../../domain/proxy';

vi.mock('../../../platform/browser', () => ({
    webext: {
        storage: {
            local: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
            session: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
        },
        alarms: { create: vi.fn(), clear: vi.fn() },
        windows: { create: vi.fn() },
        runtime: { getURL: vi.fn(), onConnect: { addListener: vi.fn() } },
    },
}));

vi.mock('../../../platform/alarms', () => ({
    scheduleAlarm: vi.fn(async () => undefined),
    clearAlarm: vi.fn(async () => undefined),
}));

vi.mock('../../../platform/windows', () => ({
    openApprovalWindow: vi.fn(async () => 1),
    focusApprovalWindow: vi.fn(async () => true),
    closeApprovalWindow: vi.fn(async () => undefined),
}));

vi.mock('../../../platform/storage', () => ({
    getLocalStorageValue: vi.fn(async () => null),
    setLocalStorageValue: vi.fn(async () => undefined),
    removeLocalStorageValue: vi.fn(async () => undefined),
    getSessionStorageValue: vi.fn(async () => null),
    setSessionStorageValue: vi.fn(async () => undefined),
    setSessionStorageValues: vi.fn(async () => undefined),
    clearSessionStorage: vi.fn(async () => undefined),
}));

vi.mock('../../proxy-chain', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return {
        ...actual,
        queryChainProxies: vi.fn(async () => []),
    };
});

vi.mock('../../multisig-service', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return {
        ...actual,
        getMultisigDepositInfo: vi.fn(async () => ({ depositBase: 0n, depositFactor: 0n })),
    };
});

vi.mock('../../balance', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return {
        ...actual,
        fetchBalances: vi.fn(async () => ({})),
    };
});

function makeUnlockedState(): VaultUnlockedState {
    return {
        version: 1,
        updatedAt: '2026-01-01T00:00:00.000Z',
        settings: {
            autoLockMinutes: 15,
            network: {
                name: 'Local',
                rpcEndpoint: 'ws://127.0.0.1:9944',
                genesisHash: '0x00',
                chainId: 'local',
            },
        },
        accounts: [
            {
                id: 'acc_signer_a',
                label: 'Signer A',
                address: `0x${'11'.repeat(32)}`,
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: KIND.software },
            },
            {
                id: 'acc_signer_b',
                label: 'Signer B',
                address: `0x${'22'.repeat(32)}`,
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: KIND.software },
            },
            {
                id: 'acc_multisig',
                label: 'Treasury',
                address: `0x${'99'.repeat(32)}`,
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: {
                    kind: KIND.multisig,
                    signatories: [`0x${'11'.repeat(32)}`, `0x${'22'.repeat(32)}`, `0x${'44'.repeat(32)}`],
                    threshold: 2,
                },
            },
            {
                id: 'acc_qr_signer',
                label: 'QR Vault',
                address: `0x${'44'.repeat(32)}`,
                createdAt: '2026-01-01T00:00:00.000Z',
                cryptoType: 'sr25519',
                signer: { kind: KIND.qr_signer, publicKeyHex: `0x${'44'.repeat(32)}` },
            },
            {
                id: 'acc_pure',
                label: 'My Pure',
                address: `0x${'55'.repeat(32)}`,
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: {
                    kind: KIND.pure_proxy,
                },
            },
        ],
        permissions: {},
        proxyRelationships: [],
        pendingAnnouncements: [],
        pendingOperations: [],
        pureProxyMetas: [],
        multisigCallDataCache: {},
        announcementCallDataCache: {},
    };
}

function setupController(): WalletController {
    const controller = new WalletController();
    (controller as unknown as { initialized: boolean }).initialized = true;
    controller.vault.unlockedState = makeUnlockedState();
    controller.vault.encryptedVault = {
        version: 1,
        updatedAt: '2026-01-01T00:00:00.000Z',
        kdf: { algorithm: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt: 'AA==' },
        cipher: { algorithm: 'AES-GCM', iv: 'AA==' },
        ciphertext: 'AA==',
    };
    vi.spyOn(controller.vault, 'unlockWithPasswordAndLockout').mockResolvedValue({
        vault: {} as never,
        session: {} as never,
    });
    return controller;
}

describe('multisig controller methods', () => {
    it('deriveMultisigPreview returns deterministic address', () => {
        const controller = setupController();
        const preview = controller.deriveMultisigPreview({
            signatories: [`0x${'11'.repeat(32)}`, `0x${'22'.repeat(32)}`],
            threshold: 2,
        });
        expect(preview.address).toMatch(/^5/);
    });

    it('startMultisigOperation rejects non-signatory initiator', async () => {
        const controller = setupController();
        await expect(
            controller.startMultisigOperation({
                multisigAddress: `0x${'99'.repeat(32)}`,
                signatoryAddress: `0x${'33'.repeat(32)}`,
                operationType: 'transfer',
                params: {
                    toAddress: `0x${'11'.repeat(32)}`,
                    amountRao: '1000000000',
                },
                password: 'StrongPass123!',
            }),
        ).rejects.toThrow('not a signatory');
    });

    it('startMultisigOperation skips auth for qr_signer signatory', async () => {
        const controller = setupController();
        const verifySpy = vi.spyOn(controller, 'verifyAuthForTransaction');
        await expect(
            controller.startMultisigOperation({
                multisigAddress: `0x${'99'.repeat(32)}`,
                signatoryAddress: `0x${'44'.repeat(32)}`,
                operationType: 'transfer',
                params: { toAddress: `0x${'11'.repeat(32)}`, amountRao: '1000000000' },
            }),
        ).rejects.toBeDefined();
        expect(verifySpy).not.toHaveBeenCalled();
    });

    it('approveMultisigOperation delegates to multisig module with correct payloads', async () => {
        const controller = setupController();
        const approveSpy = vi
            .spyOn(multisigOps, 'approveMultisigOperation')
            .mockResolvedValue({ operationId: 'txop_1' } as any);

        await controller.approveMultisigOperation({
            multisigAddress: `0x${'99'.repeat(32)}`,
            signatoryAddress: `0x${'11'.repeat(32)}`,
            callHash: '0x1234',
            timepoint: { height: 1, index: 1 },
            isFinalApproval: false,
            password: 'StrongPass123!',
        });

        await controller.approveMultisigOperation({
            multisigAddress: `0x${'99'.repeat(32)}`,
            signatoryAddress: `0x${'11'.repeat(32)}`,
            callHash: '0x1234',
            timepoint: { height: 1, index: 1 },
            isFinalApproval: true,
            innerCallHex: '0x050300',
            password: 'StrongPass123!',
        });

        expect(approveSpy).toHaveBeenCalledTimes(2);
        expect(approveSpy).toHaveBeenNthCalledWith(
            1,
            controller,
            expect.objectContaining({
                multisigAddress: `0x${'99'.repeat(32)}`,
                signatoryAddress: `0x${'11'.repeat(32)}`,
                callHash: '0x1234',
                timepoint: { height: 1, index: 1 },
                isFinalApproval: false,
            }),
        );
        expect(approveSpy).toHaveBeenNthCalledWith(
            2,
            controller,
            expect.objectContaining({
                multisigAddress: `0x${'99'.repeat(32)}`,
                signatoryAddress: `0x${'11'.repeat(32)}`,
                callHash: '0x1234',
                timepoint: { height: 1, index: 1 },
                isFinalApproval: true,
                innerCallHex: '0x050300',
            }),
        );
    });
});

describe('pure proxy type restriction on multisig operations', () => {
    it('createMultisigWithPureProxy rejects non-Any proxyType', async () => {
        const controller = setupController();
        await expect(
            controller.createMultisigWithPureProxy({
                signatories: [`0x${'11'.repeat(32)}`, `0x${'22'.repeat(32)}`],
                threshold: 2,
                controllerAddress: `0x${'11'.repeat(32)}`,
                proxyType: 'Staking',
                delay: 0,
                password: 'StrongPass123!',
            }),
        ).rejects.toThrow("Pure Proxy type must be 'Any'");
    });

    it('addPureProxyToExistingMultisig rejects non-Any proxyType', async () => {
        const controller = setupController();
        await expect(
            controller.addPureProxyToExistingMultisig({
                multisigAddress: `0x${'99'.repeat(32)}`,
                controllerAddress: `0x${'11'.repeat(32)}`,
                proxyType: 'Transfer',
                delay: 0,
                password: 'StrongPass123!',
            }),
        ).rejects.toThrow("Pure Proxy type must be 'Any'");
    });

    it('estimatePureProxySetupFee rejects non-Any proxyType', async () => {
        const controller = setupController();
        await expect(
            controller.estimatePureProxySetupFee({
                controllerAddress: `0x${'11'.repeat(32)}`,
                proxyType: 'NonTransfer',
                delay: 0,
            }),
        ).rejects.toThrow("Pure Proxy type must be 'Any'");
    });

    it('estimateAttachPureProxyFee rejects non-existent pure proxy', async () => {
        const controller = setupController();
        await expect(
            controller.estimateAttachPureProxyFee({
                controllerAddress: `0x${'11'.repeat(32)}`,
                pureProxyAddress: `0x${'ff'.repeat(32)}`,
                multisigAddress: `0x${'99'.repeat(32)}`,
            }),
        ).rejects.toThrow('Pure Proxy account not found');
    });

    it('estimateAttachPureProxyFee rejects non-pure-proxy account', async () => {
        const controller = setupController();
        await expect(
            controller.estimateAttachPureProxyFee({
                controllerAddress: `0x${'11'.repeat(32)}`,
                pureProxyAddress: `0x${'22'.repeat(32)}`,
                multisigAddress: `0x${'99'.repeat(32)}`,
            }),
        ).rejects.toThrow('Pure Proxy account not found');
    });

    it('estimateAttachPureProxyFee rejects when controller has no Any type', async () => {
        const { queryChainProxies } = await import('../../proxy-chain');
        (queryChainProxies as ReturnType<typeof vi.fn>).mockResolvedValueOnce([
            { delegate: `0x${'11'.repeat(32)}`, proxyType: 'Staking', delay: 0 },
        ]);
        const controller = setupController();
        await expect(
            controller.estimateAttachPureProxyFee({
                controllerAddress: `0x${'11'.repeat(32)}`,
                pureProxyAddress: `0x${'55'.repeat(32)}`,
                multisigAddress: `0x${'99'.repeat(32)}`,
            }),
        ).rejects.toThrow(`Controller must have '${WALLET_MANAGED_PURE_PROXY_TYPE}' proxy type to transfer ownership.`);
    });

    it('estimateAttachPureProxyFee rejects when controller has only Any with delay > 0', async () => {
        const { queryChainProxies } = await import('../../proxy-chain');
        (queryChainProxies as ReturnType<typeof vi.fn>).mockResolvedValueOnce([
            { delegate: `0x${'11'.repeat(32)}`, proxyType: 'Any', delay: 5 },
        ]);
        const controller = setupController();
        await expect(
            controller.estimateAttachPureProxyFee({
                controllerAddress: `0x${'11'.repeat(32)}`,
                pureProxyAddress: `0x${'55'.repeat(32)}`,
                multisigAddress: `0x${'99'.repeat(32)}`,
            }),
        ).rejects.toThrow(`Controller must have '${WALLET_MANAGED_PURE_PROXY_TYPE}' proxy type with delay = 0.`);
    });
});

describe('threshold validation', () => {
    it('deriveMultisigPreview accepts threshold=1', () => {
        const controller = setupController();
        const preview = controller.deriveMultisigPreview({
            signatories: [`0x${'11'.repeat(32)}`, `0x${'22'.repeat(32)}`],
            threshold: 1,
        });
        expect(preview.address).toMatch(/^5/);
    });

    it('deriveMultisigPreview rejects threshold=0', () => {
        const controller = setupController();
        expect(() =>
            controller.deriveMultisigPreview({
                signatories: [`0x${'11'.repeat(32)}`, `0x${'22'.repeat(32)}`],
                threshold: 0,
            }),
        ).toThrow('Threshold must be between 1 and 2.');
    });

    it('addMultisigAccount accepts threshold=1', async () => {
        const controller = setupController();
        vi.spyOn(controller.vault, 'patchAndPersistVault').mockResolvedValue(undefined);
        await expect(
            controller.addMultisigAccount({
                signatories: [`0x${'11'.repeat(32)}`, `0x${'22'.repeat(32)}`],
                threshold: 1,
                label: 'T1 Multisig',
            }),
        ).resolves.not.toThrow();
    });

    it('addMultisigAccount rejects threshold=0', async () => {
        const controller = setupController();
        await expect(
            controller.addMultisigAccount({
                signatories: [`0x${'11'.repeat(32)}`, `0x${'22'.repeat(32)}`],
                threshold: 0,
                label: 'Bad Multisig',
            }),
        ).rejects.toThrow('Threshold must be between 1 and 2.');
    });
});

describe('getAllMultisigPendingOps', () => {
    it('delegates to getAllMultisigPendingOps in multisig module', async () => {
        const controller = setupController();
        const msAddr = `0x${'99'.repeat(32)}`;
        const mockOps = {
            [msAddr]: [{ callHash: '0xaa', approvals: [], when: { height: 1, index: 0 }, depositor: '0x11' }],
        };
        const spy = vi.spyOn(multisigOps, 'getAllMultisigPendingOps').mockResolvedValue(mockOps as any);

        const result = await controller.getAllMultisigPendingOps({ multisigAddresses: [msAddr] });
        expect(spy).toHaveBeenCalledWith(controller, { multisigAddresses: [msAddr] });
        expect(result).toBe(mockOps);
    });

    it('returns empty map for non-multisig addresses', async () => {
        const controller = setupController();
        const spy = vi.spyOn(multisigOps, 'getAllMultisigPendingOps').mockResolvedValue({});

        const result = await controller.getAllMultisigPendingOps({ multisigAddresses: ['5Unknown'] });
        expect(spy).toHaveBeenCalled();
        expect(result).toEqual({});
    });
});
