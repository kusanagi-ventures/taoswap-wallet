/**
 * Unit tests for Savant query builders (src/shared/__tests__/savant.test.ts).
 */
import { describe, expect, it } from 'vitest';
import { buildSavantExplainQuery } from '../savant';

describe('buildSavantExplainQuery', () => {
    const TASK_LINE =
        'Explain this Bittensor extrinsic to a wallet user. Cover what it does, risks, and whether they should approve or sign.';

    it('produces a minimal prompt when contextLines is empty and language is en', () => {
        const result = buildSavantExplainQuery({
            contextLines: [],
            subject: '{"call":"transfer"}',
            language: 'en',
        });
        expect(result).toBe(`${TASK_LINE}\n\nSubject:\n{"call":"transfer"}`);
    });

    it('includes context lines when provided', () => {
        const result = buildSavantExplainQuery({
            contextLines: ['Source: dApp sign request', 'Network: Finney'],
            subject: '{}',
            language: 'en',
        });
        expect(result).toContain('Context:\n- Source: dApp sign request\n- Network: Finney');
        expect(result).toContain('Subject:\n{}');
        expect(result).not.toContain('Respond in');
    });

    it('appends language suffix for non-en languages', () => {
        const result = buildSavantExplainQuery({
            contextLines: [],
            subject: '{}',
            language: 'ru',
        });
        expect(result).toContain('Respond in Русский. Keep Bittensor/Substrate technical terms in English.');
    });

    it('uses nativeLabel for pt-BR', () => {
        const result = buildSavantExplainQuery({
            contextLines: [],
            subject: '{}',
            language: 'pt-BR',
        });
        expect(result).toContain('Respond in Português (BR).');
    });

    it('does not append suffix for unknown language codes', () => {
        const result = buildSavantExplainQuery({
            contextLines: [],
            subject: '{}',
            language: 'xx',
        });
        expect(result).not.toContain('Respond in');
    });

    it('assembles all parts in correct order', () => {
        const result = buildSavantExplainQuery({
            contextLines: ['Source: Send TAO', 'Amount: 1.5 TAO'],
            subject: '{"extrinsic":"balances.transferKeepAlive"}',
            language: 'ko',
        });

        const lines = result.split('\n');
        const taskIdx = lines.indexOf(TASK_LINE);
        const contextIdx = lines.indexOf('Context:');
        const subjectIdx = lines.indexOf('Subject:');
        const langIdx = lines.findIndex((l) => l.startsWith('Respond in'));

        expect(taskIdx).toBe(0);
        expect(contextIdx).toBeGreaterThan(taskIdx);
        expect(subjectIdx).toBeGreaterThan(contextIdx);
        expect(langIdx).toBeGreaterThan(subjectIdx);
        expect(lines[langIdx]).toContain('한국어');
    });
});
