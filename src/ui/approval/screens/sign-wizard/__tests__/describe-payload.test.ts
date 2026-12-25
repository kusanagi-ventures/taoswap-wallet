import { describe, expect, it, beforeAll } from 'vitest';
import { initChainUtilsFromMetadata, buildTransactionDescription } from '../../../../../background/chain-utils';

const SIGNER = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const palletIndices: Record<string, number> = {
    Balances: 0x05,
    SubtensorModule: 0x07,
    Utility: 0x0b,
    Proxy: 0x10,
    MevShield: 0x1e,
};

const palletMap: Record<number, string> = { 0x05: 'Balances', 0x07: 'SubtensorModule', 0x0b: 'Utility' };
const callMap: Record<string, string> = {
    '0x0500': 'transfer',
    '0x0503': 'transferKeepAlive',
    '0x0b00': 'batch',
    '0x0b02': 'batchAll',
    '0x0b04': 'forceBatch',
};

const mockChain = {
    getPalletIndex: (name: string) => palletIndices[name] ?? -1,
    decodeCall: (hex: string) => {
        const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
        const b0 = parseInt(clean.slice(0, 2), 16);
        const key = '0x' + clean.slice(0, 4);
        return {
            palletName: palletMap[b0] ?? `pallet${b0}`,
            methodName: callMap[key] ?? `call${parseInt(clean.slice(2, 4), 16)}`,
            args: {},
        };
    },
} as never;

beforeAll(() => {
    initChainUtilsFromMetadata(mockChain);
});

describe('buildTransactionDescription', () => {
    const ADD_STAKE_LIMIT_HEX =
        '0x0758d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d120000ca9a3b000000000065cd1d0000000001';
    const BATCH_ALL_ADD_STAKE_HEX =
        '0x0b02040702d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d010000ca9a3b00000000';

    it('returns batchLabel for utility.batchAll (0x0b02)', () => {
        const result = buildTransactionDescription('0x0b02' + '04' + 'aa'.repeat(20), mockChain, SIGNER);
        expect(result.batchLabel).toBe('Batch all');
        expect(result.transfer).toBeNull();
        expect(result.staking).toBeNull();
        expect(result.mevShield).toBe(false);
    });

    it('returns batchLabel for utility.batch (0x0b00)', () => {
        const result = buildTransactionDescription('0x0b00' + '04' + 'aa'.repeat(20), mockChain, SIGNER);
        expect(result.batchLabel).toBe('Batch');
    });

    it('returns batchLabel for utility.forceBatch (0x0b04)', () => {
        const result = buildTransactionDescription('0x0b04' + '04' + 'aa'.repeat(20), mockChain, SIGNER);
        expect(result.batchLabel).toBe('Force batch');
    });

    it('returns transfer info for balances.transferKeepAlive', () => {
        const transferHex =
            '0x0503' + '00d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d' + '070010a5d4e8';
        const result = buildTransactionDescription(transferHex, mockChain, SIGNER);
        expect(result.batchLabel).toBeNull();
        expect(result.transfer).not.toBeNull();
        expect(result.transfer!.amountTao).toBeDefined();
    });

    it('returns mevShield true for MevShield.submitEncrypted', () => {
        const result = buildTransactionDescription('0x1e01' + 'ab'.repeat(32), mockChain, SIGNER);
        expect(result.mevShield).toBe(true);
        expect(result.transfer).toBeNull();
        expect(result.staking).toBeNull();
    });

    it('returns staking details for direct staking calls', () => {
        const result = buildTransactionDescription(ADD_STAKE_LIMIT_HEX, mockChain, SIGNER);
        expect(result.batchLabel).toBeNull();
        expect(result.staking).toMatchObject({
            callName: 'addStakeLimit',
            netuid: 18,
            amountRao: '1000000000',
        });
    });

    it('returns staking details for utility.batchAll wrapping a staking call', () => {
        const result = buildTransactionDescription(BATCH_ALL_ADD_STAKE_HEX, mockChain, SIGNER);
        expect(result.batchLabel).toBe('Batch all');
        expect(result.staking).toMatchObject({
            callName: 'addStake',
            netuid: 1,
            amountRao: '1000000000',
        });
    });

    it('returns staking details for proxy.proxy wrapping a staking call', () => {
        const realAccount = '11'.repeat(32);
        const proxyCall = '0x1000' + '00' + realAccount + '01' + '00' + ADD_STAKE_LIMIT_HEX.slice(2);
        const result = buildTransactionDescription(proxyCall, mockChain, SIGNER);
        expect(result.batchLabel).toBeNull();
        expect(result.staking).toMatchObject({
            callName: 'addStakeLimit',
            netuid: 18,
            amountRao: '1000000000',
        });
    });

    it('returns empty description for unknown call', () => {
        const result = buildTransactionDescription('0xff01' + 'aa'.repeat(10), mockChain, SIGNER);
        expect(result.transfer).toBeNull();
        expect(result.staking).toBeNull();
        expect(result.mevShield).toBe(false);
        expect(result.batchLabel).toBeNull();
    });
});
