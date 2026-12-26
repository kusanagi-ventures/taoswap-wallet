// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/preact';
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

    it('names the branch each call of an if_else is, and the one that runs only if the other fails', () => {
        const call = (method: string): DecodedCallInfo => ({ section: 'balances', method, args: [] });
        const either: DecodedCallInfo = {
            section: 'utility',
            method: 'ifElse',
            args: [
                { name: 'main', value: '{}' },
                { name: 'fallback', value: '{}' },
            ],
            innerCalls: [call('transferAll'), call('burn')],
        };
        const { container } = render(<CallSummary call={either} />);
        const rows = [...container.querySelectorAll('.inner-call-row')].map((row) => row.textContent);
        expect(rows[0]).toMatch(/^Main: /);
        expect(rows[1]).toMatch(/^Fallback: /);
    });

    const child = (i: number) => `${i}%: 5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty`;
    const withChildren = (count: number): DecodedCallInfo => {
        const parts = Array.from({ length: count }, (_, i) => child(i + 1));
        return {
            section: 'subtensorModule',
            method: 'setChildren',
            args: [{ name: 'children', value: parts.join(', '), parts }],
        };
    };
    const linesIn = (container: Element) =>
        [...container.querySelectorAll('.arg-lines > span')].map((l) => l.textContent);

    it.each(['default', 'data-summary'] as const)(
        'prints every part of an argument, whole and on its line: %s',
        (as) => {
            const { container } = render(<CallSummary call={withChildren(40)} presentation={as} />);
            expect(linesIn(container)).toEqual(Array.from({ length: 40 }, (_, i) => child(i + 1)));
            expect(container.querySelector('.arg-lines button')).toBeNull();
        },
    );

    const copyButtons = (container: Element) =>
        [...container.querySelectorAll('button[aria-label^="Copy"]')].map((b) => b.getAttribute('aria-label'));

    it.each(['default', 'data-summary'] as const)('keeps the whole of an argument to copy: %s', (as) => {
        const { container } = render(
            <CallSummary call={withChildren(3)} presentation={as} excerpt={{ lines: 1, onShowAll: vi.fn() }} />,
        );
        expect(copyButtons(container)).toEqual(['Copy Children']);
    });

    it('cuts nothing of an order whose terms the wallet does not know', () => {
        const parts = Array.from({ length: 19 }, (_, i) => `terms.field_${i}: ${i}`);
        const args = [{ name: 'order', value: parts.join(', '), parts }];
        const order: DecodedCallInfo = { section: 'limitOrders', method: 'authorizeOrder', args };
        const { container } = render(<CallSummary call={order} excerpt={{ lines: 12, onShowAll: vi.fn() }} />);
        expect(linesIn(container)).toEqual(parts);
        expect(container.querySelector('.arg-lines button')).toBeNull();
    });

    it('gives each address of an order to copy', () => {
        const [validator, paid, first, second] = [
            '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
            '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy',
            '5HGjWAeFDfFCWPsjFQdVV2Msvz2XtMktvgocEZcCj68kUMaw',
            '5DZmXqC4kvbHyRbcHYPu3fhkWqpjQZ2BCLgVsAjG6dfYsFqp',
        ];
        const order = (relayers: string[] | null): DecodedCallInfo => ({
            section: 'limitOrders',
            method: 'authorizeOrder',
            args: [{ name: 'order', value: 'Authorized(…)' }],
            limitOrder: {
                type: 'StopLoss',
                signer: paid,
                netuid: 1,
                hotkey: validator,
                amount: { rao: '1' },
                limitPriceRao: '1',
                worstPriceRao: null,
                expiresAt: '1',
                feePpb: 1,
                feeRecipient: paid,
                relayers,
                allowsPartialFills: false,
                feedsLinkedOrder: false,
                nonce: '3',
                chainId: '964',
            },
        });
        const { container, rerender } = render(<CallSummary call={order([first, second])} />);
        expect(copyButtons(container)).toEqual([
            'Copy Signer',
            'Copy Validator',
            'Copy Fee goes to',
            'Copy Who can execute it',
        ]);
        expect(container.querySelector('.identicon')).toBeNull();
        rerender(<CallSummary call={order(null)} />);
        expect(copyButtons(container)).toEqual(['Copy Signer', 'Copy Validator', 'Copy Fee goes to']);
    });

    it.each(['default', 'data-summary'] as const)(
        'says how many parts an excerpt leaves out, and leads to them: %s',
        (as) => {
            const onShowAll = vi.fn();
            const excerpt = { lines: 12, onShowAll };
            const { container, rerender } = render(
                <CallSummary call={withChildren(40)} presentation={as} excerpt={excerpt} />,
            );
            expect(linesIn(container)).toEqual(Array.from({ length: 12 }, (_, i) => child(i + 1)));
            const rest = container.querySelector('.arg-lines button')!;
            expect(rest.textContent).toBe('28 more lines, in the details');
            fireEvent.click(rest);
            expect(onShowAll).toHaveBeenCalledTimes(1);
            rerender(<CallSummary call={withChildren(13)} presentation={as} excerpt={excerpt} />);
            expect(container.querySelector('.arg-lines button')?.textContent).toBe('1 more line, in the details');
            rerender(<CallSummary call={withChildren(12)} presentation={as} excerpt={excerpt} />);
            expect(linesIn(container)).toHaveLength(12);
            expect(container.querySelector('.arg-lines button')).toBeNull();
        },
    );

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
