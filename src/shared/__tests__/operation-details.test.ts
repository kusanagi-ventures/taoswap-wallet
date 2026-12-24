import { describe, expect, it } from 'vitest';
import {
    OPERATION_DETAILS_QUERY_KEYS,
    buildOperationDetailsQuery,
    parseOperationDetailsParams,
    type OperationDetailsParams,
} from '../operation-details';

const BASE: OperationDetailsParams = {
    variant: 'single',
    txHash: '0xtx',
    blockHash: '0xblock',
    genesisHash: '0xgenesis',
    rpcEndpoint: 'wss://node:443',
};

describe('operation-details params (de)serialization', () => {
    it('round-trips a single-variant param set', () => {
        const query = buildOperationDetailsQuery(BASE);
        expect(parseOperationDetailsParams(query)).toEqual(BASE);
    });

    it('round-trips a nested (mevShield) param set with inner fields', () => {
        const params: OperationDetailsParams = {
            ...BASE,
            variant: 'mevShield',
            innerTxHash: '0xinner',
        };
        expect(parseOperationDetailsParams(buildOperationDetailsQuery(params))).toEqual(params);
    });

    it('round-trips a pureProxy param set carrying innerError', () => {
        const params: OperationDetailsParams = {
            ...BASE,
            variant: 'pureProxy',
            innerError: 'proxy.NotProxy: sender is not a proxy',
        };
        expect(parseOperationDetailsParams(buildOperationDetailsQuery(params))).toEqual(params);
    });

    it('keeps that the outcome of the inner transaction is unknown', () => {
        const params = { ...BASE, innerError: 'Not found.', innerUnknown: true };
        expect(parseOperationDetailsParams(buildOperationDetailsQuery(params))).toEqual(params);
    });

    it('uses stable short query keys', () => {
        const query = new URLSearchParams(buildOperationDetailsQuery(BASE));
        expect(query.get(OPERATION_DETAILS_QUERY_KEYS.variant)).toBe('single');
        expect(query.get(OPERATION_DETAILS_QUERY_KEYS.txHash)).toBe('0xtx');
        expect(query.get(OPERATION_DETAILS_QUERY_KEYS.blockHash)).toBe('0xblock');
    });

    it('returns null for an unknown variant', () => {
        const query = buildOperationDetailsQuery(BASE).replace('variant=single', 'variant=bogus');
        expect(parseOperationDetailsParams(query)).toBeNull();
    });

    it('returns null when a required field is missing', () => {
        expect(parseOperationDetailsParams('variant=single&tx=0xtx')).toBeNull();
    });

    it('returns null for an empty query', () => {
        expect(parseOperationDetailsParams('')).toBeNull();
    });
});
