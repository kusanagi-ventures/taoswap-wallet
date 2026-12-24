// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../i18n';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import type { DecodedCallInfo } from '../../../shared/messages';

beforeAll(async () => {
    await initLanguage();
});

vi.mock('../BottomSheet', () => ({
    BottomSheet: ({
        open,
        children,
        title,
        subtitle,
        footer,
        contentClassName,
    }: {
        open: boolean;
        children: any;
        title: string;
        subtitle?: string;
        footer?: any;
        contentClassName?: string;
    }) =>
        open ? (
            <div data-testid="bottom-sheet" data-title={title} data-subtitle={subtitle}>
                {subtitle && <div data-testid="sheet-subtitle">{subtitle}</div>}
                <div data-testid="sheet-content" class={contentClassName}>
                    {children}
                </div>
                {footer && <div data-testid="sheet-footer">{footer}</div>}
            </div>
        ) : null,
}));

vi.mock('../SegmentedControl', () => ({
    SegmentedControl: ({ options, value, onChange }: any) => (
        <div data-testid="segmented-control">
            {options.map((o: any) => (
                <button key={o.value} data-active={o.value === value} onClick={() => onChange(o.value)}>
                    {o.label}
                </button>
            ))}
        </div>
    ),
}));

vi.mock('../CallSummary', () => ({
    CallSummary: ({
        call,
        hideHeaderBadge,
        presentation,
    }: {
        call: DecodedCallInfo;
        hideHeaderBadge?: boolean;
        presentation?: string;
    }) => (
        <div
            data-testid="call-summary"
            data-hide-header-badge={hideHeaderBadge ? 'true' : 'false'}
            data-presentation={presentation}
        >
            {call.section}.{call.method}
        </div>
    ),
}));

vi.mock('../InnerCallsSheet', () => ({
    InnerCallsSheet: ({ root, count }: { root: DecodedCallInfo; count: number }) => (
        <div data-testid="inner-calls-sheet" data-count={count}>
            {root.section}.{root.method}
        </div>
    ),
}));

vi.mock('../../../shared/logger', () => ({
    debug: vi.fn(),
    errDetail: vi.fn((e: unknown) => String(e)),
    catchDebug: vi.fn((_ctx: string, _msg: string, cb?: (err: unknown) => void) => (err: unknown) => {
        cb?.(err);
    }),
}));

import { OperationDetailsSheet } from '../OperationDetailsSheet';
import type { OperationDetailsSheetProps } from '../OperationDetailsSheet';
import { formatProxyBadge } from '../../../domain/proxy';

afterEach(cleanup);

const BASE_PROPS: OperationDetailsSheetProps = {
    open: true,
    onClose: vi.fn(),
    title: 'Test Details',
    rows: [
        { label: 'Fee', value: '0.001 TAO' },
        { label: 'Network', value: 'Bittensor' },
    ],
    jsonData: { fee: '0.001', network: 'Bittensor' },
};

describe('OperationDetailsSheet', () => {
    it('renders rows in details view', () => {
        render(<OperationDetailsSheet {...BASE_PROPS} />);
        expect(screen.getByText('Fee')).toBeDefined();
        expect(screen.getByText('0.001 TAO')).toBeDefined();
        expect(screen.getByText('Network')).toBeDefined();
        expect(screen.getByText('Bittensor')).toBeDefined();
    });

    it('adds scoped hooks for the content surface and Close button', () => {
        render(<OperationDetailsSheet {...BASE_PROPS} />);
        expect(screen.getByTestId('sheet-content').className).toContain('operation-details-sheet__content');
        expect(screen.getByRole('button', { name: 'Close' }).className).toContain('operation-details-sheet__close');
    });

    it('maps danger rows to the shared semantic tone', () => {
        const props = {
            ...BASE_PROPS,
            rows: [{ label: 'Tip', value: '5 TAO', danger: true }],
        };
        render(<OperationDetailsSheet {...props} />);
        const valueSpan = screen.getByText('5 TAO');
        expect(valueSpan.className).toContain('data-summary__value--danger');
        expect(valueSpan.className).not.toContain('u-color-');
    });

    it('shows copy button when copyValue is set', () => {
        const props = {
            ...BASE_PROPS,
            rows: [{ label: 'Address', value: '5Gxyz...', copyValue: '5GxyzFullAddress', mono: true }],
        };
        const { container } = render(<OperationDetailsSheet {...props} />);
        const copyBtn = container.querySelector('[aria-label="Copy Address"]');
        expect(copyBtn).not.toBeNull();
    });

    it('toggles between details and JSON via SegmentedControl', () => {
        render(<OperationDetailsSheet {...BASE_PROPS} />);

        expect(screen.getByText('Fee')).toBeDefined();
        expect(screen.queryByTestId('bottom-sheet')!.querySelector('pre')).toBeNull();

        const jsonBtn = screen.getByText('Show JSON');
        fireEvent.click(jsonBtn);

        const pre = screen.queryByTestId('bottom-sheet')!.querySelector('pre');
        expect(pre).not.toBeNull();
        expect(pre!.textContent).toContain('"fee"');
    });

    it('renders HighlightedJsonBlock with correct data in JSON tab', () => {
        render(<OperationDetailsSheet {...BASE_PROPS} />);
        fireEvent.click(screen.getByText('Show JSON'));

        const pre = screen.queryByTestId('bottom-sheet')!.querySelector('pre');
        expect(pre!.textContent).toContain('"network"');
        expect(pre!.textContent).toContain('"Bittensor"');
    });

    it('shows loading state for decoded call', () => {
        render(<OperationDetailsSheet {...BASE_PROPS} decodedCallLoading />);
        expect(screen.getByText('Decoding\u2026')).toBeDefined();
    });

    it('shows error for decoded call', () => {
        render(<OperationDetailsSheet {...BASE_PROPS} decodedCallError="Decode failed" />);
        expect(screen.getByText('Decode failed')).toBeDefined();
    });

    it('renders structured rows inside one shared data summary', () => {
        const { container } = render(<OperationDetailsSheet {...BASE_PROPS} />);
        expect(container.querySelectorAll('.data-summary')).toHaveLength(1);
        expect(container.querySelectorAll('.data-summary__row')).toHaveLength(2);
    });

    it('renders CallSummary when decodedCall has no innerCalls', () => {
        const call: DecodedCallInfo = { section: 'balances', method: 'transfer', args: [] };
        render(<OperationDetailsSheet {...BASE_PROPS} decodedCall={call} />);
        expect(screen.getByTestId('call-summary')).toBeDefined();
        expect(screen.getByTestId('call-summary').getAttribute('data-presentation')).toBe('data-summary');
        expect(screen.getByText('balances.transfer')).toBeDefined();
    });

    it('renders InnerCallsSheet when decodedCall has innerCalls', () => {
        const call: DecodedCallInfo = {
            section: 'utility',
            method: 'batchAll',
            args: [],
            innerCalls: [
                { section: 'balances', method: 'transfer', args: [] },
                { section: 'staking', method: 'bond', args: [] },
            ],
        };
        render(<OperationDetailsSheet {...BASE_PROPS} decodedCall={call} />);
        expect(screen.getByTestId('inner-calls-sheet')).toBeDefined();
        expect(screen.getByTestId('inner-calls-sheet').getAttribute('data-count')).toBe('2');
    });

    it('lists the own arguments of a call that holds others, and no empty card for a batch', () => {
        const inner: DecodedCallInfo = { section: 'balances', method: 'transfer', args: [] };
        const drawn = (call: DecodedCallInfo) => {
            render(<OperationDetailsSheet {...BASE_PROPS} decodedCall={call} />);
            const own = screen.queryByTestId('call-summary') !== null;
            expect(screen.getByTestId('inner-calls-sheet')).toBeDefined();
            cleanup();
            return own;
        };
        const args = [{ name: 'threshold', value: '2' }];
        expect(drawn({ section: 'multisig', method: 'asMulti', args, innerCalls: [inner] })).toBe(true);
        expect(drawn({ section: 'utility', method: 'batchAll', args: [], innerCalls: [inner] })).toBe(false);
    });

    it('renders call data as a truncated value with a visible copy button', () => {
        const fullHex = '0x' + 'ab'.repeat(40);
        const { container } = render(<OperationDetailsSheet {...BASE_PROPS} callDataHex={fullHex} />);
        expect(screen.queryByText(fullHex)).toBeNull();
        const copyBtn = container.querySelector('[aria-label="Copy Call Data"]');
        expect(copyBtn).not.toBeNull();
    });

    it('renders the operation label as the sheet subtitle', () => {
        render(<OperationDetailsSheet {...BASE_PROPS} operationLabel="balances.transferKeepAlive (Transfer TAO)" />);
        expect(screen.getByTestId('sheet-subtitle').textContent).toBe('balances.transferKeepAlive (Transfer TAO)');
    });

    it('hides the CallSummary header badge only when an operation label (subtitle) is present', () => {
        const call: DecodedCallInfo = { section: 'balances', method: 'transfer', args: [] };
        const { rerender } = render(<OperationDetailsSheet {...BASE_PROPS} decodedCall={call} />);
        expect(screen.getByTestId('call-summary').getAttribute('data-hide-header-badge')).toBe('false');
        rerender(
            <OperationDetailsSheet
                {...BASE_PROPS}
                decodedCall={call}
                operationLabel="balances.transfer (Transfer TAO)"
            />,
        );
        expect(screen.getByTestId('call-summary').getAttribute('data-hide-header-badge')).toBe('true');
    });

    it('renders a proxy header badge from proxyBadge', () => {
        render(<OperationDetailsSheet {...BASE_PROPS} proxyBadge={{ proxyType: 'Any', delay: 0 }} />);
        expect(screen.getByText(formatProxyBadge('Any', 0))).toBeDefined();
    });

    it('renders a Badge instead of a plain span when a row has a badge prop', () => {
        const props = {
            ...BASE_PROPS,
            rows: [{ label: 'Status', value: 'Ready', badge: { variant: 'success' as const } }],
        };
        render(<OperationDetailsSheet {...props} />);
        expect(screen.getByText('Status')).toBeDefined();
        const badge = screen.getByText('Ready');
        expect(badge.closest('[class*="badge"]')).not.toBeNull();
    });

    it('renders the MeV Shield header badge when mevShield is true', () => {
        render(<OperationDetailsSheet {...BASE_PROPS} mevShield />);
        expect(screen.getByText('MeV Shield')).toBeDefined();
    });

    it('does not render header badges when no header props are set', () => {
        render(<OperationDetailsSheet {...BASE_PROPS} />);
        expect(screen.queryByText('MeV Shield')).toBeNull();
    });

    it('shows the subtitle even when there are no rows (e.g. call data unavailable)', () => {
        const props: OperationDetailsSheetProps = {
            open: true,
            onClose: vi.fn(),
            title: 'Details',
            rows: [],
            jsonData: {},
            operationLabel: 'Call data unavailable',
        };
        render(<OperationDetailsSheet {...props} />);
        expect(screen.queryByTestId('segmented-control')).not.toBeNull();
        expect(screen.getByTestId('sheet-subtitle').textContent).toBe('Call data unavailable');
    });

    it('renders call hash as a row with CopyButton when callHash is set', () => {
        const hash = '0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890';
        const { container } = render(<OperationDetailsSheet {...BASE_PROPS} callHash={hash} />);
        const copyBtn = container.querySelector('[aria-label="Copy Call Hash"]');
        expect(copyBtn).not.toBeNull();
    });

    it('calls onClose when close button is clicked', () => {
        const onClose = vi.fn();
        render(<OperationDetailsSheet {...BASE_PROPS} onClose={onClose} />);
        const footer = screen.getByTestId('sheet-footer');
        const closeBtn = footer.querySelector('button');
        fireEvent.click(closeBtn!);
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('hides SegmentedControl and shows only JSON when no structured data', () => {
        const props: OperationDetailsSheetProps = {
            open: true,
            onClose: vi.fn(),
            title: 'Raw Request',
            rows: [],
            jsonData: { data: '0xaabb', type: 'bytes' },
        };
        render(<OperationDetailsSheet {...props} />);
        expect(screen.queryByTestId('segmented-control')).toBeNull();
        const pre = screen.queryByTestId('bottom-sheet')!.querySelector('pre');
        expect(pre).not.toBeNull();
        expect(pre!.textContent).toContain('"data"');
    });

    it('resets active tab to details when sheet reopens', () => {
        const { rerender } = render(<OperationDetailsSheet {...BASE_PROPS} />);

        fireEvent.click(screen.getByText('Show JSON'));
        expect(screen.queryByTestId('bottom-sheet')!.querySelector('pre')).not.toBeNull();

        rerender(<OperationDetailsSheet {...BASE_PROPS} open={false} />);
        rerender(<OperationDetailsSheet {...BASE_PROPS} open={true} />);

        expect(screen.getByText('Fee')).toBeDefined();
        expect(screen.queryByText('Show Details')).toBeDefined();
    });
});
