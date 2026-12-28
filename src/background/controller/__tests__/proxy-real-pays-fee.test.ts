/**
 * Unit tests for the real-pays-fee opt-in wiring in the proxy creation flows
 * (createProxyOnChain / createPureProxyOnChain in controller/proxy.ts).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { KIND } from '../../../shared/types';
import { toHex } from '@polkadot-api/utils';
import { DEFAULT_NETWORK } from '../../../shared/constants';

const OPT_IN_CALL_DATA = new Uint8Array([0x1e, 0x0b]);

const buildCallMock = vi.fn((_pallet: string, method: string) => new TextEncoder().encode(method));
const buildBatchAllMock = vi.fn(() => new Uint8Array([0]));
const chainMock = { buildCall: buildCallMock, buildBatchAll: buildBatchAllMock };
const buildRealPaysFeeOptInCallDataMock = vi.fn();
const signAndSendExtrinsicMock = vi.fn();
const parsePureCreatedEventMock = vi.fn();

vi.mock('../../proxy-chain', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../proxy-chain')>()),
    fetchPureCreatedEventAtBlock: vi.fn(),
    parsePureCreatedEvent: (...args: unknown[]) => parsePureCreatedEventMock(...args),
    derivePureProxyAddress: vi.fn(),
    buildProxyCallDataOrAnnounce: vi.fn(),
    buildRealPaysFeeOptInCallData: (...args: unknown[]) => buildRealPaysFeeOptInCallDataMock(...args),
    queryChainProxies: vi.fn(),
    queryRealPaysFee: vi.fn(),
    estimateProxyTransferFee: vi.fn(),
    estimateCreateProxyFee: vi.fn(),
    estimateRevokeProxyFee: vi.fn(),
    estimateBatchRevokeProxyFee: vi.fn(),
    estimateCreatePureProxyFee: vi.fn(async (_rpc: string, controllerAddress: string) => ({
        partialFeeRao: '1',
        depositRao: '2',
        pureCreationQuote: {
            protected: false,
            genesisHash: DEFAULT_NETWORK.genesisHash,
            controllerAddress,
            callDataHex: toHex(new TextEncoder().encode('create_pure')),
            feeRao: '1',
            depositRao: '2',
            permanentDepositRao: '0',
        },
    })),
    estimateAddPureProxyTypeFee: vi.fn(),
    estimateRevokePureProxyTypesFee: vi.fn(),
    estimateKillPureProxyFee: vi.fn(),
}));

vi.mock('../../chain', async () => {
    const { PALLETS, CALLS } = await vi.importActual<typeof import('../../chain/pallets')>('../../chain/pallets');
    return {
        getChainHandle: vi.fn(async () => chainMock),
        PALLETS,
        CALLS,
    };
});

vi.mock('../../proxy-filter', () => ({
    getProxyFilterData: vi.fn(),
}));

vi.mock('../../signing/engine-papi', () => ({
    signAndSendExtrinsic: (...args: unknown[]) => signAndSendExtrinsicMock(...args),
}));

vi.mock('../tx-ops', () => ({
    buildProgressCallback: vi.fn(() => vi.fn()),
}));

vi.mock('../extrinsic', () => ({
    persistAnnouncementAfterSend: vi.fn(),
}));

import { createProxyOnChain, createPureProxyOnChain, type ProxyControllerContext } from '../proxy';

const REAL_ADDRESS = '5CT5jwBEAhveEjgiSCQbkaKcKcUyF3VJ8qNXM9rXsuQyn3Kd';
const DELEGATE_ADDRESS = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const PURE_ADDRESS = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';

function makeCtx(signerAddress: string): ProxyControllerContext {
    const state = {
        settings: { network: { ...DEFAULT_NETWORK } },
        accounts: [
            {
                id: 'acct_signer',
                label: 'Signer',
                address: signerAddress,
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: KIND.software },
            },
        ],
    };
    return {
        requireInitialized: vi.fn(),
        verifyAuthForTransaction: vi.fn(async () => undefined),
        createAdapterFromUnlockedState: vi.fn(() => ({ signingTimeoutMs: 1_000 })),
        createTxOperation: vi.fn(async () => ({ operationId: 'op_1' })),
        updateTxOperation: vi.fn(async () => undefined),
        scheduleChainSyncAfterWalletChange: vi.fn(),
        permissionCoordinator: { patchVaultAndRefreshProjection: vi.fn(async () => undefined) },
        vault: {
            requireUnlockedState: vi.fn(() => state),
            touchActivity: vi.fn(async () => undefined),
            patchAndPersistVault: vi.fn(async () => undefined),
            updatePureProxyCacheForAddress: vi.fn(async () => undefined),
        },
    } as unknown as ProxyControllerContext;
}

beforeEach(() => {
    buildCallMock.mockClear();
    buildBatchAllMock.mockClear();
    buildRealPaysFeeOptInCallDataMock.mockReset();
    buildRealPaysFeeOptInCallDataMock.mockReturnValue(OPT_IN_CALL_DATA);
    signAndSendExtrinsicMock.mockReset();
    signAndSendExtrinsicMock.mockResolvedValue({ txHash: '0xabc', events: [], blockNumber: '10' });
    parsePureCreatedEventMock.mockReset();
});

describe('createProxyOnChain real-pays-fee opt-in', () => {
    it('batches the opt-in for the delegate after add_proxy', async () => {
        await createProxyOnChain(makeCtx(REAL_ADDRESS), {
            realAddress: REAL_ADDRESS,
            delegateAddress: DELEGATE_ADDRESS,
            proxyType: 'Staking',
            delay: 0,
            withRealPaysFee: true,
            password: 'pass',
        });

        expect(buildRealPaysFeeOptInCallDataMock).toHaveBeenCalledWith(chainMock, DELEGATE_ADDRESS);
        expect(buildBatchAllMock).toHaveBeenCalledWith([new TextEncoder().encode('add_proxy'), OPT_IN_CALL_DATA]);
    });

    it('does not build the opt-in when it was not requested', async () => {
        await createProxyOnChain(makeCtx(REAL_ADDRESS), {
            realAddress: REAL_ADDRESS,
            delegateAddress: DELEGATE_ADDRESS,
            proxyType: 'Staking',
            delay: 0,
            withRealPaysFee: false,
            password: 'pass',
        });

        expect(buildRealPaysFeeOptInCallDataMock).not.toHaveBeenCalled();
        expect(buildBatchAllMock).not.toHaveBeenCalled();
    });
});

describe('createPureProxyOnChain real-pays-fee opt-in', () => {
    it('grants the opt-in for the controller from the new Pure Proxy through an Any proxy', async () => {
        parsePureCreatedEventMock.mockReturnValue({
            pure: PURE_ADDRESS,
            proxyType: 'Any',
            disambiguationIndex: 0,
            extrinsicIndex: 1,
        });

        await createPureProxyOnChain(makeCtx(DELEGATE_ADDRESS), {
            controllerAddress: DELEGATE_ADDRESS,
            proxyType: 'Any',
            delay: 0,
            realPaysFee: true,
            password: 'pass',
        });

        await vi.waitFor(() => expect(signAndSendExtrinsicMock).toHaveBeenCalledTimes(2));
        expect(buildRealPaysFeeOptInCallDataMock).toHaveBeenCalledWith(chainMock, DELEGATE_ADDRESS);
        expect(buildCallMock).toHaveBeenCalledWith('Proxy', 'proxy', {
            real: { Id: PURE_ADDRESS },
            force_proxy_type: 'Any',
            call: OPT_IN_CALL_DATA,
        });
        expect(signAndSendExtrinsicMock).toHaveBeenLastCalledWith(
            DEFAULT_NETWORK.rpcEndpoint,
            DELEGATE_ADDRESS,
            new TextEncoder().encode('proxy'),
            expect.anything(),
            expect.anything(),
            undefined,
            { time: expect.anything(), isNextStep: true },
        );
    });
});
