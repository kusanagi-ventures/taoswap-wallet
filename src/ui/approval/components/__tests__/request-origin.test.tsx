// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import { RequestOrigin } from '../RequestOrigin';

afterEach(cleanup);

describe('RequestOrigin', () => {
    it('keeps the hostname primary and describes HTTPS accurately', () => {
        render(<RequestOrigin origin="https://app.tao.example/request" networkName="Finney" />);

        expect(screen.getByText('app.tao.example')).toBeTruthy();
        expect(screen.getByText('Encrypted connection')).toBeTruthy();
        expect(screen.getByText('Finney')).toBeTruthy();
    });

    it('shows a sanitized dApp name as secondary context without replacing the hostname', () => {
        const { container } = render(
            <RequestOrigin
                origin="https://wallet.example/request"
                networkName="Finney"
                appName={'  Tao\u202EApp\u0000  '}
                subtitle="Wants to connect"
            />,
        );

        expect(screen.getByText('wallet.example')).toBeTruthy();
        expect(screen.getByText('Encrypted connection · TaoApp · Wants to connect')).toBeTruthy();
        expect(container.querySelector('img')).toBeNull();
    });

    it('labels insecure dApp origins', () => {
        render(<RequestOrigin origin="http://localhost:3000" networkName="Local" subtitle="Development app" />);

        expect(screen.getByText('Unencrypted connection · Development app')).toBeTruthy();
    });
});
