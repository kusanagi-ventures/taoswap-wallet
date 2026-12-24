// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/preact';
import { initLanguage } from '../../../i18n';
import { FINNEY_GENESIS_HASH } from '../../../shared/constants';
import { buildOperationDetailsQuery, type OperationDetailsParams } from '../../../shared/operation-details';
import type { BlockDetailsResult } from '../../../shared/messages';

const { sendMessageMock } = vi.hoisted(() => ({ sendMessageMock: vi.fn() }));

vi.mock('../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../shared/logger', () => ({
    debug: vi.fn(),
    errDetail: vi.fn((e: unknown) => String(e)),
    catchDebug: vi.fn((_tag: string, _msg: string, fb?: (err: unknown) => void) => (err: unknown) => fb?.(err)),
    isVerboseLoggingEnabled: vi.fn(() => false),
    setVerbose: vi.fn(),
}));

import { OperationDetailsPage } from '../OperationDetailsPage';

const PARAMS: OperationDetailsParams = {
    variant: 'single',
    txHash: '0xtx1234567890',
    blockHash: '0xblock1234567890',
    genesisHash: FINNEY_GENESIS_HASH,
    rpcEndpoint: 'wss://entrypoint-finney.opentensor.ai:443',
};

const RESULT: BlockDetailsResult = {
    blockNumber: 42,
    blockHash: PARAMS.blockHash,
    parentHash: '0xparent',
    extrinsicsRoot: '0xextroot',
    stateRoot: '0xstateroot',
    specVersion: 424,
    timestampMs: 1_700_000_000_000,
    extrinsicsCount: 3,
    eventsCount: 9,
    finalized: true,
    extrinsics: [
        {
            found: true,
            hash: PARAMS.txHash,
            index: 2,
            extrinsicId: '42-2',
            section: 'balances',
            method: 'transferKeepAlive',
            success: true,
            signer: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
            nonce: 7,
            tip: '0',
            feeRao: '1480426',
            eraHex: '0x00',
            decodedCall: {
                section: 'balances',
                method: 'transferKeepAlive',
                args: [{ name: 'dest', value: '5abc' }],
            },
            events: [
                {
                    section: 'balances',
                    method: 'Transfer',
                    dataSummary: 'from: 5abc, amount: 7',
                    dataJson: { from: '5abc', amount: '7' },
                    phase: 'applyExtrinsic',
                    phaseIndex: 1,
                    isSystem: false,
                },
                {
                    section: 'system',
                    method: 'ExtrinsicSuccess',
                    dataSummary: '',
                    phase: 'applyExtrinsic',
                    phaseIndex: 1,
                    isSystem: true,
                },
            ],
        },
    ],
};

function setSearch(params: OperationDetailsParams | null): void {
    const search = params ? `?${buildOperationDetailsQuery(params)}` : '?variant=bogus';
    window.history.replaceState({}, '', search);
}

beforeAll(async () => {
    await initLanguage();
});

afterEach(() => {
    sendMessageMock.mockReset();
    cleanup();
});

describe('OperationDetailsPage', () => {
    it('shows the invalid-params state when the URL lacks valid operation details', () => {
        setSearch(null);
        sendMessageMock.mockResolvedValue({});
        const { container } = render(<OperationDetailsPage />);
        expect(container.textContent).toContain('Missing operation details');
        expect(sendMessageMock).not.toHaveBeenCalledWith('get_block_details', expect.anything());
    });

    it('renders the block, status, and transaction once data resolves', async () => {
        setSearch(PARAMS);
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'get_block_details') return Promise.resolve(RESULT);
            return Promise.resolve({ accounts: [] });
        });

        const { container } = render(<OperationDetailsPage />);

        await waitFor(() => {
            expect(container.textContent).toContain('Operation succeeded');
        });
        expect(container.textContent).toContain('#42');
        expect(container.textContent).toContain('#2 balances.transferKeepAlive');
        const extrinsic = container.querySelector('.collapsible-section.explorer-extrinsic');
        expect(extrinsic).not.toBeNull();
        const childGroup = extrinsic!.querySelector('.explorer-extrinsic__children');
        expect(childGroup).not.toBeNull();
        expect(childGroup!.textContent).toContain('Events');
        expect(childGroup!.textContent).toContain('System events');
        expect(childGroup!.textContent).toContain('Advanced');
        expect(sendMessageMock).toHaveBeenCalledWith('get_block_details', {
            blockHash: PARAMS.blockHash,
            txHashes: [],
            rpcEndpoint: PARAMS.rpcEndpoint,
        });
    });

    it('says failed for a shielded operation whose envelope succeeded', async () => {
        setSearch({ ...PARAMS, variant: 'mevShield', innerTxHash: '0xinner', innerError: 'NotEnoughStake' });
        sendMessageMock.mockImplementation((action: string) =>
            Promise.resolve(action === 'get_block_details' ? RESULT : { accounts: [] }),
        );
        const { container } = render(<OperationDetailsPage />);
        await waitFor(() => expect(container.textContent).toContain('Operation failed'));
        expect(container.textContent).not.toContain('Operation succeeded');
    });

    it('neither failed nor succeeded for a shielded operation nobody could read', async () => {
        setSearch({
            ...PARAMS,
            variant: 'mevShield',
            innerTxHash: '0xinner',
            innerError: 'Not found.',
            innerUnknown: true,
        });
        sendMessageMock.mockImplementation((action: string) =>
            Promise.resolve(action === 'get_block_details' ? RESULT : { accounts: [] }),
        );
        const { container } = render(<OperationDetailsPage />);
        await waitFor(() => expect(container.textContent).toContain('Status unavailable'));
        expect(container.textContent).not.toContain('Operation failed');
        expect(container.textContent).not.toContain('Operation succeeded');
    });

    it.each(['executed', 'approval'] as const)(
        'renders actual authorization and exact generation for %s',
        async (execution) => {
            setSearch(PARAMS);
            sendMessageMock.mockImplementation((action: string) =>
                Promise.resolve(
                    action === 'get_block_details'
                        ? {
                              ...RESULT,
                              extrinsics: RESULT.extrinsics.map((ext) => ({
                                  ...ext,
                                  authorizationProfile: 'mldsa65-rotating',
                                  authorizationGeneration: '18446744073709551615',
                                  execution,
                              })),
                          }
                        : { accounts: [] },
                ),
            );
            const { container } = render(<OperationDetailsPage />);
            await waitFor(() => expect(container.textContent).toContain('mldsa65-rotating'));
            expect(container.textContent).toContain('18446744073709551615');
            if (execution === 'approval') {
                expect(container.textContent).toContain('Approved, not executed');
                expect(container.textContent).not.toContain('Operation succeeded');
            }
        },
    );

    it('shows unknown rather than failure without execution evidence', async () => {
        setSearch(PARAMS);
        sendMessageMock.mockImplementation((action: string) =>
            Promise.resolve(
                action === 'get_block_details'
                    ? { ...RESULT, extrinsics: RESULT.extrinsics.map((ext) => ({ ...ext, success: undefined })) }
                    : { accounts: [] },
            ),
        );
        const { container } = render(<OperationDetailsPage />);
        await waitFor(() => expect(container.textContent).toContain('Unknown'));
        expect(container.textContent).not.toContain('Operation failed');
    });

    it('shows the error state when the block cannot be read', async () => {
        setSearch(PARAMS);
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'get_block_details') return Promise.reject(new Error('RPC unreachable'));
            return Promise.resolve({ accounts: [] });
        });

        const { container } = render(<OperationDetailsPage />);

        await waitFor(() => {
            expect(container.textContent).toContain("Couldn't load on-chain data");
        });
        expect(container.textContent).toContain('RPC unreachable');
    });

    it('shows the wallet account label for the signer while the copy button copies the address', async () => {
        setSearch(PARAMS);
        const writeText = vi.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'get_block_details') return Promise.resolve(RESULT);
            if (action === 'get_state') {
                return Promise.resolve({
                    accounts: [{ address: RESULT.extrinsics[0].signer, label: 'My Hotkey' }],
                });
            }
            return Promise.resolve({ accounts: [] });
        });

        const { container } = render(<OperationDetailsPage />);

        await waitFor(() => {
            expect(container.textContent).toContain('My Hotkey');
        });
        const signerRow = Array.from(container.querySelectorAll('.detail-row')).find((row) =>
            row.textContent?.includes('My Hotkey'),
        );
        expect(signerRow).toBeDefined();
        signerRow!.querySelector('button')!.click();
        await waitFor(() => {
            expect(writeText).toHaveBeenCalledWith(RESULT.extrinsics[0].signer);
        });
    });

    it('shows the raw signer address when it is not a wallet account', async () => {
        setSearch(PARAMS);
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'get_block_details') return Promise.resolve(RESULT);
            if (action === 'get_state') return Promise.resolve({ accounts: [] });
            return Promise.resolve({ accounts: [] });
        });

        const { container } = render(<OperationDetailsPage />);

        await waitFor(() => {
            expect(container.textContent).toContain('Operation succeeded');
        });
        expect(container.textContent).not.toContain('My Hotkey');
        expect(container.textContent).toContain(
            `${RESULT.extrinsics[0].signer!.slice(0, 10)}...${RESULT.extrinsics[0].signer!.slice(-10)}`,
        );
    });

    it('renders the raw JSON panel without escaped-JSON strings', async () => {
        setSearch(PARAMS);
        sendMessageMock.mockImplementation((action: string) => {
            if (action === 'get_block_details') return Promise.resolve(RESULT);
            return Promise.resolve({ accounts: [] });
        });

        const { container } = render(<OperationDetailsPage />);

        await waitFor(() => {
            expect(container.querySelector('.json-panel__pre')).not.toBeNull();
        });
        expect(container.querySelector('.json-panel__pre')?.className).toContain('json-code');
        const json = container.querySelector('.json-panel__pre')!.textContent ?? '';
        expect(json).not.toContain('\\"');
        expect(json).toContain('"from": "5abc"');
    });
});
