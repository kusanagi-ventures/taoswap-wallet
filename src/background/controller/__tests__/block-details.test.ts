import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../shared/logger', () => ({
    debug: vi.fn(),
    errDetail: (e: unknown) => String(e),
}));

vi.mock('../../chain', () => ({
    getChainHandle: vi.fn(),
    RPC_METHODS: {
        state_getMetadata: 'state_getMetadata',
        state_call: 'state_call',
        system_accountNextIndex: 'system_accountNextIndex',
    },
}));

const parseMetadataHex = vi.hoisted(() => vi.fn(() => ({ raw: new Uint8Array() })));
vi.mock('../../chain/metadata', () => ({ parseMetadataHex }));

const mockDecoder = vi.fn();
vi.mock('@polkadot-api/tx-utils', () => ({
    getExtrinsicDecoder: vi.fn(() => mockDecoder),
}));

vi.mock('@polkadot-api/utils', () => ({
    fromHex: vi.fn((hex: string) => {
        const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
        const bytes = new Uint8Array(clean.length / 2);
        for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
        return bytes;
    }),
    toHex: vi.fn(
        (bytes: Uint8Array) =>
            '0x' +
            Array.from(bytes)
                .map((b) => b.toString(16).padStart(2, '0'))
                .join(''),
    ),
}));

vi.mock('@polkadot/util-crypto', () => ({
    blake2AsHex: vi.fn(() => '0xtxhash01'),
    encodeAddress: vi.fn((raw: unknown) => '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY'),
}));

vi.mock('@polkadot/util', async (importOriginal) => {
    const original = (await importOriginal()) as Record<string, unknown>;
    return {
        ...original,
        stringCamelCase: vi.fn((s: string) => {
            return s.replace(/[-_](.)/g, (_, c) => c.toUpperCase()).replace(/^./, (c) => c.toLowerCase());
        }),
    };
});

vi.mock('../extrinsic', () => ({
    serializeArgValue: vi.fn((v: unknown): string => {
        if (v == null) return '';
        if (typeof v !== 'object') return String(v);
        const obj = v as Record<string, unknown>;
        if ('type' in obj && typeof obj.type === 'string') {
            if (obj.value == null) return obj.type;
            if (typeof obj.value !== 'object') return String(obj.value);
            const inner = Object.entries(obj.value as Record<string, unknown>)
                .map(([k, val]) => `${k}: ${String(val)}`)
                .join(', ');
            return `${obj.type}(${inner})`;
        }
        return Object.entries(obj)
            .map(([k, val]) => `${k}: ${String(val)}`)
            .join(', ');
    }),
}));

vi.mock('../../../shared/codec', () => ({
    toBytes: vi.fn((raw: unknown) => {
        if (raw instanceof Uint8Array) return raw;
        if (raw && typeof raw === 'object') {
            const keys = Object.keys(raw)
                .map(Number)
                .filter((k) => !isNaN(k));
            if (keys.length === 0) return null;
            keys.sort((a, b) => a - b);
            return new Uint8Array(keys.map((k) => (raw as Record<number, number>)[k]));
        }
        return null;
    }),
}));

import { getChainHandle } from '../../chain';
import {
    getBlockDetails,
    extractFeeRao,
    isSystemEvent,
    formatExtrinsicId,
    resolveOutcome,
    summarizeEventData,
} from '../block-details';
import type { InclusionEvent } from '../../chain';

const BLOCK_HASH = '0xblock01';
const FEE_RAO = '1480426';

function makeEvent(section: string, method: string, phase: number, data: Record<string, unknown> = {}): InclusionEvent {
    return {
        phase: {
            isApplyExtrinsic: true,
            asApplyExtrinsic: phase,
        },
        event: { section, method, data: { ...data, length: Object.keys(data).length } },
    };
}

function feeEvent(phase: number): InclusionEvent {
    // Real PAPI shape: getBlockEvents exposes named snake_case fields from metadata.
    return makeEvent('transactionPayment', 'TransactionFeePaid', phase, {
        who: '5Who',
        actual_fee: FEE_RAO,
        tip: '0',
    });
}

function makeChain({
    events = [] as InclusionEvent[],
    blockNumber = 5123456,
    finalizedNumber = 5123460,
    timestamp = 1719800000000,
    blockExtrinsics = [] as string[],
    specVersion = 424,
} = {}) {
    const requestMock = vi.fn().mockImplementation(async (method: string, _params: unknown[]) => {
        if (method === 'chain_getBlock') {
            return {
                block: {
                    header: {
                        number: '0x' + blockNumber.toString(16),
                        parentHash: '0xparent',
                        extrinsicsRoot: '0xexroot',
                        stateRoot: '0xstate',
                    },
                    extrinsics: blockExtrinsics,
                },
            };
        }
        if (method === 'chain_getFinalizedHead') {
            return '0xfinal';
        }
        if (method === 'chain_getHeader') {
            return { number: '0x' + finalizedNumber.toString(16), hash: '0xfinal' };
        }
        if (method === 'state_getRuntimeVersion') {
            return { specVersion };
        }
        if (method === 'chain_getBlockHash') {
            return '0xblockhash';
        }
        return null;
    });

    return {
        endpoint: 'wss://test',
        genesisHash: '0xgenesis',
        specVersion,
        transactionVersion: 1,
        request: requestMock,
        getBlockEvents: vi.fn().mockResolvedValue(events),
        getStorage: vi.fn().mockResolvedValue(timestamp),
        getMetadataHex: vi.fn().mockReturnValue('0x0000'),
        decodeModuleError: vi.fn().mockReturnValue('balances.InsufficientBalance: Not enough balance.'),
        decodeCall: vi.fn(),
        decodeCallRecursive: vi.fn(),
        getPalletIndex: vi.fn().mockReturnValue(-1),
    } as any;
}

describe('pure helpers', () => {
    it('formatExtrinsicId builds `${blockNumber}-${index}`', () => {
        expect(formatExtrinsicId(5123456, 6)).toBe('5123456-6');
    });

    it('isSystemEvent is true only for the system section', () => {
        expect(isSystemEvent('system')).toBe(true);
        expect(isSystemEvent('balances')).toBe(false);
    });

    it('extractFeeRao reads the named actual_fee field from TransactionFeePaid', () => {
        expect(extractFeeRao([feeEvent(0)])).toBe(FEE_RAO);
    });

    it('extractFeeRao stringifies a bigint actual_fee (real PAPI decode type)', () => {
        const ev = makeEvent('transactionPayment', 'TransactionFeePaid', 0, {
            who: '5Who',
            actual_fee: BigInt(FEE_RAO),
            tip: 0n,
        });
        expect(extractFeeRao([ev])).toBe(FEE_RAO);
    });

    it('extractFeeRao returns undefined when no fee event present', () => {
        expect(extractFeeRao([makeEvent('system', 'ExtrinsicSuccess', 0)])).toBeUndefined();
    });

    it('summarizeEventData joins stringified items from object data', () => {
        const data = { '0': '5Who', '1': FEE_RAO, '2': '0', length: 3 };
        expect(summarizeEventData(data)).toBe(`5Who, ${FEE_RAO}, 0`);
    });

    it('summarizeEventData handles bigint values without throwing', () => {
        const data = { '0': '5Who', '1': BigInt('1000000000000'), length: 2 };
        expect(summarizeEventData(data)).toBe('5Who, 1000000000000');
    });

    it('summarizeEventData handles PAPI enum objects as readable strings', () => {
        const data = { '0': { type: 'Module', value: { index: 5 } }, length: 1 };
        const result = summarizeEventData(data);
        expect(result).toContain('Module');
        expect(result).toContain('5');
        expect(result).not.toContain('"');
    });

    it('resolveOutcome returns success when ExtrinsicSuccess present', () => {
        const chain = makeChain();
        expect(
            resolveOutcome(chain, [makeEvent('system', 'ExtrinsicSuccess', 0)], {
                palletName: 'System',
                methodName: 'remark',
                args: {},
            }),
        ).toEqual({ success: true, execution: 'executed' });
    });

    it('resolveOutcome decodes module error on ExtrinsicFailed', () => {
        const chain = makeChain();
        const out = resolveOutcome(chain, [
            makeEvent('system', 'ExtrinsicFailed', 0, { '0': { Module: { index: 0, error: 0 } } }),
        ]);
        expect(out.success).toBe(false);
        expect(out.errorText).toContain('balances.InsufficientBalance');
    });

    it('resolveOutcome decodes PAPI-format module error on ExtrinsicFailed', () => {
        const chain = makeChain();
        const out = resolveOutcome(chain, [
            makeEvent('system', 'ExtrinsicFailed', 0, {
                dispatch_error: { type: 'Module', value: { index: 0, error: 0 } },
            }),
        ]);
        expect(out.success).toBe(false);
        expect(out.errorText).toContain('balances.InsufficientBalance');
    });

    it('resolveOutcome decodes PAPI byte-object error on ExtrinsicFailed', () => {
        const chain = makeChain();
        const out = resolveOutcome(chain, [
            makeEvent('system', 'ExtrinsicFailed', 0, {
                dispatch_error: { type: 'Module', value: { index: 5, error: { 0: 3, 1: 0, 2: 0, 3: 0 } } },
            }),
        ]);
        expect(out.success).toBe(false);
        expect(chain.decodeModuleError).toHaveBeenCalledWith(3, 5);
    });
});

describe('getBlockDetails (controller entry)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    function makeCtx(overrides: any = {}) {
        return {
            requireInitialized: vi.fn(),
            vault: { unlockedState: overrides.unlockedState ?? null },
            lastNetwork: { rpcEndpoint: overrides.lastRpc ?? 'wss://last' },
        } as any;
    }

    it('uses payload.rpcEndpoint when provided', async () => {
        const chain = makeChain();
        (getChainHandle as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(chain);

        await getBlockDetails(makeCtx(), {
            blockHash: BLOCK_HASH,
            txHashes: [],
            rpcEndpoint: 'wss://explicit',
        });
        expect(getChainHandle).toHaveBeenCalledWith('wss://explicit');
    });

    it('falls back to the controller network when rpcEndpoint is absent', async () => {
        const chain = makeChain();
        (getChainHandle as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(chain);

        await getBlockDetails(makeCtx({ lastRpc: 'wss://fallback' }), {
            blockHash: BLOCK_HASH,
            txHashes: [],
        });
        expect(getChainHandle).toHaveBeenCalledWith('wss://fallback');
    });

    it('names no call when the metadata of the block cannot be trusted', async () => {
        mockDecoder.mockReturnValue({ callData: new Uint8Array([5, 0]), type: 'unsigned' });
        parseMetadataHex.mockImplementationOnce(() => {
            throw new Error('common:contradictoryNode');
        });
        const chain = makeChain({ blockExtrinsics: ['0xdeadbeef'] });
        (getChainHandle as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(chain);

        const { extrinsics } = await getBlockDetails(makeCtx(), { blockHash: BLOCK_HASH, txHashes: [] });
        expect(extrinsics).toMatchObject([{ section: 'unknown', method: 'unknown' }]);
        expect(mockDecoder).not.toHaveBeenCalled();
    });

    it('decodes extrinsics using getExtrinsicDecoder', async () => {
        // PAPI's dynamic builder decodes AccountId32 to an SS58 string, so the
        // real decoder output for MultiAddress::Id is { type: 'Id', value: '5...' }.
        const signerSs58 = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
        mockDecoder.mockReturnValue({
            len: 100,
            callData: new Uint8Array([5, 0]),
            call: {
                type: 'Balances',
                value: {
                    type: 'transfer_keep_alive',
                    value: { dest: '5Dest', value: BigInt(1000) },
                },
            },
            version: 4,
            type: 'signed',
            address: { type: 'Id', value: signerSs58 },
            signature: new Uint8Array(64),
            extra: {
                CheckNonce: 42,
                ChargeTransactionPayment: BigInt(0),
                CheckMortality: { type: 'Immortal' },
            },
        });

        const chain = makeChain({
            blockExtrinsics: ['0xdeadbeef'],
            events: [makeEvent('system', 'ExtrinsicSuccess', 0)],
        });
        (getChainHandle as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(chain);

        const result = await getBlockDetails(makeCtx(), {
            blockHash: BLOCK_HASH,
            txHashes: [],
        });

        expect(result.extrinsics).toHaveLength(1);
        const ext = result.extrinsics[0];
        expect(ext.found).toBe(true);
        expect(ext.section).toBe('balances');
        expect(ext.method).toBe('transferKeepAlive');
        expect(ext.signer).toBe(signerSs58);
        expect(ext.nonce).toBe(42);
        expect(ext.eraHex).toBe('0x00');
    });

    it('reconstructs the mortal era hex from the decoded CheckMortality variant', async () => {
        // Era::Mortal(period=64, phase=100) SCALE-encodes to u16 0x0645 →
        // bytes [0x45, 0x06] → metadata enum variant Mortal69 with u8 payload 6.
        mockDecoder.mockReturnValue({
            len: 100,
            callData: new Uint8Array([5, 0]),
            call: {
                type: 'Balances',
                value: { type: 'transfer_keep_alive', value: {} },
            },
            version: 4,
            type: 'signed',
            address: { type: 'Id', value: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY' },
            signature: new Uint8Array(64),
            extra: {
                CheckNonce: 7,
                CheckMortality: { type: 'Mortal69', value: 6 },
            },
        });

        const chain = makeChain({
            blockExtrinsics: ['0xdeadbeef'],
            events: [makeEvent('system', 'ExtrinsicSuccess', 0)],
        });
        (getChainHandle as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(chain);

        const result = await getBlockDetails(makeCtx(), {
            blockHash: BLOCK_HASH,
            txHashes: [],
        });

        expect(result.extrinsics[0].eraHex).toBe('0x4506');
    });

    it('falls back to encodeAddress when the decoded signer is raw bytes', async () => {
        mockDecoder.mockReturnValue({
            len: 100,
            callData: new Uint8Array([5, 0]),
            call: {
                type: 'Balances',
                value: { type: 'transfer_keep_alive', value: {} },
            },
            version: 4,
            type: 'signed',
            address: { type: 'Id', value: new Uint8Array(32) },
            signature: new Uint8Array(64),
            extra: { CheckNonce: 0 },
        });

        const chain = makeChain({
            blockExtrinsics: ['0xdeadbeef'],
            events: [makeEvent('system', 'ExtrinsicSuccess', 0)],
        });
        (getChainHandle as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(chain);

        const result = await getBlockDetails(makeCtx(), {
            blockHash: BLOCK_HASH,
            txHashes: [],
        });

        expect(result.extrinsics[0].signer).toBe('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY');
    });

    it('filters out empty/invalid tx hashes before resolving', async () => {
        mockDecoder.mockReturnValue({
            len: 10,
            callData: new Uint8Array([0, 0]),
            call: { type: 'System', value: { type: 'remark', value: {} } },
            version: 4,
            type: 'bare',
        });

        const chain = makeChain({ blockExtrinsics: ['0xaabb'] });
        (getChainHandle as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(chain);

        const result = await getBlockDetails(makeCtx(), {
            blockHash: BLOCK_HASH,
            txHashes: ['0xhash', '', null as any, undefined as any],
        });
        expect(result.extrinsics).toHaveLength(1);
    });
});
