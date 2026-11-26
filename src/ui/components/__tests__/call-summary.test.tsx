// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/preact';
import { initLanguage } from '../../../i18n';
import type { DecodedCallInfo } from '../../../shared/messages';
import { CallSummary } from '../CallSummary';

beforeAll(async () => {
    await initLanguage();
});

afterEach(cleanup);

describe('CallSummary', () => {
    it('returns flat shared rows without legacy layout wrappers for data summaries', () => {
        const call: DecodedCallInfo = {
            section: 'balances',
            method: 'transfer',
            args: [{ name: 'value', value: '1000000000' }],
        };

        const { container } = render(<CallSummary call={call} hideHeaderBadge presentation="data-summary" />);

        expect(container.querySelectorAll(':scope > .data-summary__row')).toHaveLength(1);
        expect(container.querySelector('.data-summary__label')).not.toBeNull();
        expect(container.querySelector('.call-summary')).toBeNull();
        expect(container.querySelector('.call-summary__args')).toBeNull();
    });

    it('keeps default arg label styling outside detail sheets', () => {
        const call: DecodedCallInfo = {
            section: 'balances',
            method: 'transfer',
            args: [{ name: 'value', value: '1000000000' }],
        };

        const { container } = render(<CallSummary call={call} />);

        const label = container.querySelector('.call-summary__arg-label');
        expect(label).not.toBeNull();
        expect(container.querySelector('.data-summary__row')).toBeNull();
    });
});
