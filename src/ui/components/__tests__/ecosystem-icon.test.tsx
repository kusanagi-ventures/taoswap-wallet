// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/preact';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { EcosystemIcon } from '../EcosystemIcon';
import {
    CheckIcon,
    InfoCircleIcon,
    LedgerIcon,
    MultisigGroupIcon,
    PieChartIcon,
    StarFilledIcon,
    StarIcon,
    VaultIcon,
    WalletIcon,
    XCircleIcon,
} from '../icons';

afterEach(cleanup);

describe('ecosystem icon rendering', () => {
    it('preserves wrapper defaults and explicit grid-unit stroke and sizing', () => {
        const { container, rerender } = render(<CheckIcon />);
        let svg = container.querySelector('svg')!;
        expect(svg.getAttribute('width')).toBe('12');
        expect(svg.getAttribute('stroke-width')).toBe('2.5');
        expect(svg.getAttribute('stroke')).toBe('var(--success)');
        rerender(<CheckIcon size={10} color="red" strokeWidth={3} class="mark" />);
        svg = container.querySelector('svg')!;
        expect([
            svg.getAttribute('width'),
            svg.getAttribute('stroke-width'),
            svg.getAttribute('stroke'),
            svg.getAttribute('class'),
        ]).toEqual(['10', '3', 'red', 'mark']);
    });

    it('keeps unique masks, fixed mask paint, and compensates transformed groups', () => {
        const { container } = render(
            <>
                <EcosystemIcon name="pure-proxy" size={20} color="red" strokeWidth={2} />
                <EcosystemIcon name="pure-proxy" size={20} color="blue" strokeWidth={3} />
            </>,
        );
        const svgs = container.querySelectorAll('svg');
        const masks = [...container.querySelectorAll('mask')];
        expect(new Set(masks.map((mask) => mask.id)).size).toBe(masks.length);
        for (const mask of masks) {
            expect(mask.querySelector('rect')?.getAttribute('fill')).toBe('#fff');
            expect(mask.querySelector('g')?.getAttribute('stroke')).toBe('#000');
        }
        expect(svgs[0].querySelector('g[transform][style]')?.getAttribute('style')).toContain(
            'var(--ecosystem-icon-stroke, 2)',
        );
        expect(svgs[1].querySelector('g[transform][style]')?.getAttribute('style')).toContain(
            'var(--ecosystem-icon-stroke, 3)',
        );
        expect(svgs[0].querySelector('g[mask]')?.getAttribute('mask')).toBe(`url(#${masks[0].id})`);
        expect(svgs[0].querySelector('[style*="stroke-dasharray"]')).not.toBeNull();
    });

    it('forwards wrapper inline stroke width to the nested drawing', () => {
        const { container, rerender } = render(<MultisigGroupIcon size={20} style={{ strokeWidth: 3 }} />);
        const svg = container.querySelector('svg')!;
        expect(svg.style.strokeWidth).toBe('3px');
        expect(svg.style.getPropertyValue('--ecosystem-icon-stroke')).toBe('3');
        expect(svg.querySelector('g[transform][style]')?.getAttribute('style')).toContain(
            'var(--ecosystem-icon-stroke, 2)',
        );
        rerender(<MultisigGroupIcon size={20} style={{ strokeWidth: '2.5' }} />);
        expect(svg.style.getPropertyValue('--ecosystem-icon-stroke')).toBe('2.5');
        rerender(<MultisigGroupIcon size={20} />);
        expect(svg.style.getPropertyValue('--ecosystem-icon-stroke')).toBe('');
    });

    it.each(['swap', 'create-account', 'import-account'] as const)("shows TAO by its logo in '%s'", (name) => {
        const { container } = render(<EcosystemIcon name={name} size={24} color="red" strokeWidth={2} />);
        const bar = container.querySelector('path[d^="M3.9,0C1.8,0"]');
        expect(bar?.getAttribute('fill')).toBe('red');
        expect(bar?.getAttribute('stroke')).toBe('none');
    });

    it('retains the revoke circle and cross', () => {
        const { container } = render(<XCircleIcon />);
        expect(container.querySelector('circle')?.getAttribute('r')).toBe('10');
        expect(container.querySelectorAll('line')).toHaveLength(2);
    });

    it('removes selected fill on return to outline', () => {
        const { container, rerender } = render(<StarFilledIcon color="red" />);
        expect(container.querySelector('path[fill="red"]')).not.toBeNull();
        rerender(<StarIcon color="red" />);
        expect(container.querySelector('path[fill="red"]')).toBeNull();
        expect(container.querySelector('svg')?.getAttribute('fill')).toBe('none');
    });

    it.each([['StarFilledIcon', StarFilledIcon]] as const)(
        'preserves inline fill overrides and their removal for %s',
        (_name, Icon) => {
            const { container, rerender } = render(<Icon color="green" style={{ fill: 'red' }} />);
            const svg = container.querySelector('svg')!;
            const path = () => container.querySelector('svg > path')!;
            expect(svg.style.fill).toBe('red');
            expect(path().getAttribute('fill')).toBe('red');

            rerender(<Icon color="green" style={{ fill: 'none' }} />);
            expect(path().getAttribute('fill')).toBe('none');
            rerender(<Icon color="green" style={{ fill: '' }} />);
            expect(path().getAttribute('fill')).toBe('green');
            rerender(<Icon color="green" />);
            expect(svg.style.fill).toBe('');
            expect(path().getAttribute('fill')).toBe('green');
        },
    );

    it('keeps the approval info pulse selector attached to both letter shapes', () => {
        const { container } = render(
            <button class="approval-origin__details">
                <InfoCircleIcon size={24} color="var(--text-3)" strokeWidth={2} />
            </button>,
        );
        const css = readFileSync('src/ui/styles/global.css', 'utf8');
        const selector = css.match(/([^{}]+)\{\s*animation:\s*info-i-pulse\b/)?.[1].trim();
        expect(selector).toBeTruthy();
        const targets = [...container.querySelectorAll(selector!)];
        expect(targets).toHaveLength(2);
        expect(targets.some((target) => target.tagName === 'circle')).toBe(false);
    });

    it('sweeps complete info circles using the rendered radius', () => {
        const { container } = render(<InfoCircleIcon size={24} strokeWidth={2} />);
        const radius = container.querySelector('circle')!.getAttribute('r');
        const css = readFileSync('src/ui/styles/global.css', 'utf8');
        const ring = css.match(/\.approval-origin__details svg circle\s*\{([^}]*)\}/)![1];
        expect(ring).toContain(`--info-circle-length: calc(2 * pi * ${radius})`);
        expect(ring).toContain('stroke-dasharray: var(--info-circle-length)');
        expect(ring).toContain('animation: info-circle-sweep 12s ease-in-out infinite');
        const sweep = css.split('@keyframes info-circle-sweep {')[1].split('@keyframes info-i-pulse')[0];
        for (let turn = 1; turn <= 6; turn++) {
            expect(sweep).toContain(`stroke-dashoffset: calc(-${turn} * var(--info-circle-length))`);
        }
    });

    it('keeps the Ledger path stroke authoritative when the SVG has an inline stroke', () => {
        const { container } = render(<LedgerIcon size={20} style={{ strokeWidth: 3 }} />);
        const svg = container.querySelector('svg')!;
        expect(svg.style.strokeWidth).toBe('3px');
        expect(svg.querySelector('path')?.getAttribute('stroke-width')).toBe('1.8');
    });

    it('preserves the effective default stroke of the Vault QR icon', () => {
        const { container } = render(<VaultIcon />);
        expect(container.querySelector('svg')?.getAttribute('stroke-width')).toBe('1');
    });

    it('keeps the wallet tab distinct from the portfolio mark', () => {
        const wallet = render(<WalletIcon size={20} />);
        const walletPaths = [...wallet.container.querySelectorAll('path')].map((path) => path.getAttribute('d'));
        const portfolio = render(<PieChartIcon size={20} />);
        const portfolioPaths = [...portfolio.container.querySelectorAll('path')].map((path) => path.getAttribute('d'));
        expect(walletPaths).toContain('M20 11.4V8.5a1 1 0 0 0-1-1H6a2 2 0 0 1 0-4h11v4');
        expect(wallet.container.querySelector('path[fill]')).toBeNull();
        expect(portfolioPaths).not.toEqual(walletPaths);
    });

    it('plumbs the existing context menu stroke into grouped contours', () => {
        const css = readFileSync('src/ui/styles/global.css', 'utf8');
        const rule = css.match(/\.context-menu-item__icon svg\s*\{([^}]*)\}/)?.[1] ?? '';
        expect(rule).toContain('stroke-width: var(--icon-stroke-width)');
        expect(rule).toContain('--ecosystem-icon-stroke: var(--icon-stroke-width)');
    });
});
