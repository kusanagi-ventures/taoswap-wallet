// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import { Header } from '../Header';

afterEach(cleanup);

describe('Header tour target', () => {
    it('exposes an optional semantic tour target on the always-mounted header', () => {
        const { container, rerender } = render(
            <Header title="Discover" showBack={false} dataTourId="discover.overview" />,
        );

        expect(container.querySelector('header')?.getAttribute('data-tour-id')).toBe('discover.overview');

        rerender(<Header title="Accounts" showBack={false} />);

        expect(container.querySelector('header')?.hasAttribute('data-tour-id')).toBe(false);
    });
});
