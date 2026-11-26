import { describe, it, expect } from 'vitest';
import { resolvePapiModuleError } from '../errors';

describe('resolvePapiModuleError', () => {
    it('resolves PAPI nested enum structure', () => {
        const input = { type: 'SubtensorModule', value: { type: 'NotEnoughStake' } };
        expect(resolvePapiModuleError(input)).toBe('SubtensorModule.NotEnoughStake');
    });

    it('resolves System.InvalidSpecName format', () => {
        const input = { type: 'System', value: { type: 'InvalidSpecName' } };
        expect(resolvePapiModuleError(input)).toBe('System.InvalidSpecName');
    });

    it('returns null for raw struct (index + error bytes)', () => {
        const input = { index: 7, error: new Uint8Array([3, 0, 0, 0]) };
        expect(resolvePapiModuleError(input)).toBeNull();
    });

    it('returns null for undefined', () => {
        expect(resolvePapiModuleError(undefined)).toBeNull();
    });

    it('returns null for null', () => {
        expect(resolvePapiModuleError(null)).toBeNull();
    });

    it('returns null when value.type is missing', () => {
        const input = { type: 'System', value: {} };
        expect(resolvePapiModuleError(input)).toBeNull();
    });

    it('returns null when type is missing', () => {
        const input = { value: { type: 'Foo' } };
        expect(resolvePapiModuleError(input)).toBeNull();
    });
});
