/**
 * Unit tests for SubnetPicker component.
 */
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import type { SubnetMeta } from '../../../../../shared/types';
import { debug, errDetail } from '../../../../../shared/logger';
import { ROOT_SUBNET } from '../../../../../shared/constants';

const NO_FIGURES = { movingPrice: 0, registeredAt: 0, alphaBurned: '0', protocolAlpha: '0', excessTao: '0' };

const SUBNETS: SubnetMeta[] = [
    {
        netuid: 0,
        name: 'Root subnet',
        description: '',
        logoUrl: '',
        tokenSymbol: '\u03C4',
        tempo: 100,
        taoIn: '1000',
        alphaIn: '1000',
        alphaOut: '0',
        taoInEmission: '0',
        subnetVolume: '0',
        isActive: true,
        ...NO_FIGURES,
    },
    {
        netuid: 1,
        name: 'Alpha',
        description: '',
        logoUrl: 'https://example.com/logo.png',
        tokenSymbol: 'ALP',
        tempo: 100,
        taoIn: '500',
        alphaIn: '500',
        alphaOut: '0',
        taoInEmission: '0',
        subnetVolume: '0',
        isActive: true,
        ...NO_FIGURES,
    },
    {
        netuid: 2,
        name: 'Beta',
        description: '',
        logoUrl: '',
        tokenSymbol: 'BET',
        tempo: 100,
        taoIn: '300',
        alphaIn: '300',
        alphaOut: '0',
        taoInEmission: '0',
        subnetVolume: '0',
        isActive: true,
        ...NO_FIGURES,
    },
];

const { sendMessageMock } = vi.hoisted(() => ({
    sendMessageMock: vi.fn(),
}));

vi.mock('../../../../lib/api', () => ({
    sendMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock('../../../../../shared/logger', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../../../shared/logger')>()),
    debug: vi.fn(),
}));

// eslint-disable-next-line @typescript-eslint/no-unused-vars
vi.mock('../../../../components/icons', () => ({
    ChevronDownIcon: ({ size, color }: any) => <span data-testid="chevron" />,
}));

import { SubnetPicker } from '../SubnetPicker';

vi.stubGlobal('chrome', {
    storage: { local: { get: vi.fn().mockResolvedValue({}), set: vi.fn().mockResolvedValue(undefined) } },
});

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

describe('SubnetPicker', () => {
    it('fetches subnets on mount and displays trigger with selected name', async () => {
        sendMessageMock.mockResolvedValue(SUBNETS);
        render(<SubnetPicker value={1} onChange={() => {}} />);
        await waitFor(() => {
            expect(screen.getByText('Alpha')).toBeDefined();
        });
    });

    it('opens BottomSheet with footer Cancel button on trigger click', async () => {
        sendMessageMock.mockResolvedValue(SUBNETS);
        render(<SubnetPicker value={null} onChange={() => {}} />);
        await waitFor(() => expect(sendMessageMock).toHaveBeenCalled());

        fireEvent.click(screen.getByRole('button', { name: /Select Subnet/i }) || screen.getByText('Select Subnet'));
        await waitFor(() => {
            expect(screen.getByText('Cancel')).toBeDefined();
        });
    });

    it('renders subnet list items with netuid badge', async () => {
        sendMessageMock.mockResolvedValue(SUBNETS);
        render(<SubnetPicker value={null} onChange={() => {}} />);
        await waitFor(() => expect(sendMessageMock).toHaveBeenCalled());

        fireEvent.click(screen.getByText('Select Subnet'));
        await waitFor(() => {
            expect(screen.getByText('SN 0')).toBeDefined();
            expect(screen.getByText('SN 1')).toBeDefined();
            expect(screen.getByText('SN 2')).toBeDefined();
            expect(screen.getByText('Root subnet')).toBeDefined();
            expect(screen.getByText('Alpha')).toBeDefined();
            expect(screen.getByText('Beta')).toBeDefined();
        });
    });

    it('filters subnets by name search', async () => {
        sendMessageMock.mockResolvedValue(SUBNETS);
        render(<SubnetPicker value={null} onChange={() => {}} />);
        await waitFor(() => expect(sendMessageMock).toHaveBeenCalled());

        fireEvent.click(screen.getByText('Select Subnet'));
        await waitFor(() => expect(screen.getByText('Root subnet')).toBeDefined());

        const input = screen.getByPlaceholderText('Search by name or netuid...');
        fireEvent.input(input, { target: { value: 'alp' } });

        expect(screen.queryByText('TAO')).toBeNull();
        expect(screen.getByText('Alpha')).toBeDefined();
    });

    it('displays ROOT_SUBNET name for netuid 0', async () => {
        sendMessageMock.mockResolvedValue(SUBNETS);
        render(<SubnetPicker value={0} onChange={() => {}} />);
        await waitFor(() => {
            expect(screen.getByText('Root subnet')).toBeDefined();
        });
    });

    it('excludes subnet by excludeNetuid prop', async () => {
        sendMessageMock.mockResolvedValue(SUBNETS);
        render(<SubnetPicker value={null} onChange={() => {}} excludeNetuid={1} />);
        await waitFor(() => expect(sendMessageMock).toHaveBeenCalled());

        fireEvent.click(screen.getByText('Select Subnet'));
        await waitFor(() => {
            expect(screen.getByText('Root subnet')).toBeDefined();
            expect(screen.queryByText('Alpha')).toBeNull();
        });
    });

    it('excludes multiple subnets by excludeNetuids prop', async () => {
        sendMessageMock.mockResolvedValue(SUBNETS);
        render(<SubnetPicker value={null} onChange={() => {}} excludeNetuids={[0, 2]} />);
        await waitFor(() => expect(sendMessageMock).toHaveBeenCalled());

        fireEvent.click(screen.getByText('Select Subnet'));
        await waitFor(() => {
            expect(screen.getByText('Alpha')).toBeDefined();
            expect(screen.queryByText('Root subnet')).toBeNull();
            expect(screen.queryByText('Beta')).toBeNull();
        });
    });

    it('calls onChange and closes on subnet click', async () => {
        sendMessageMock.mockResolvedValue(SUBNETS);
        const onChange = vi.fn();
        render(<SubnetPicker value={null} onChange={onChange} />);
        await waitFor(() => expect(sendMessageMock).toHaveBeenCalled());

        fireEvent.click(screen.getByText('Select Subnet'));
        await waitFor(() => expect(screen.getByText('Beta')).toBeDefined());

        fireEvent.click(screen.getByText('Beta'));
        expect(onChange).toHaveBeenCalledWith(2);
    });

    it('shows stake amount when positions prop is provided', async () => {
        sendMessageMock.mockResolvedValue(SUBNETS);
        const positions = [
            { netuid: 1, hotkey: '5aaa', alphaAmount: 123.456789, taoValue: 100, alphaAmountRao: '123456789000' },
            { netuid: 1, hotkey: '5bbb', alphaAmount: 10, taoValue: 8, alphaAmountRao: '10000000000' },
        ];
        render(<SubnetPicker value={null} onChange={() => {}} positions={positions} />);
        await waitFor(() => expect(sendMessageMock).toHaveBeenCalled());

        fireEvent.click(screen.getByText('Select Subnet'));
        await waitFor(() => {
            expect(screen.getByText(/133\.456789000/)).toBeDefined();
        });
    });

    it('renders img element when logoUrl is valid', async () => {
        sendMessageMock.mockResolvedValue(SUBNETS);
        render(<SubnetPicker value={1} onChange={() => {}} />);
        await waitFor(() => expect(sendMessageMock).toHaveBeenCalled());

        const img = document.querySelector('.subnet-icon__bg') as HTMLImageElement;
        expect(img).toBeDefined();
        expect(img.src).toContain('example.com');
    });

    it('shows zero stake when positions is empty array', async () => {
        sendMessageMock.mockResolvedValue(SUBNETS);
        render(<SubnetPicker value={null} onChange={() => {}} positions={[]} />);
        await waitFor(() => expect(sendMessageMock).toHaveBeenCalled());

        fireEvent.click(screen.getByText('Select Subnet'));
        await waitFor(() => {
            expect(
                screen.getByText(new RegExp(`^0 ${ROOT_SUBNET.tokenSymbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)),
            ).toBeDefined();
            expect(screen.getByText(/^0 ALP$/)).toBeDefined();
            expect(screen.getByText(/^0 BET$/)).toBeDefined();
        });
    });

    it('renders only BottomSheet when renderTrigger=false', async () => {
        sendMessageMock.mockResolvedValue(SUBNETS);
        const { container } = render(<SubnetPicker value={null} onChange={() => {}} renderTrigger={false} />);
        await waitFor(() => expect(sendMessageMock).toHaveBeenCalled());
        expect(container.querySelector('.picker-trigger')).toBeNull();
        expect(container.querySelector('.form-label')).toBeNull();
    });

    it('uses controlled open prop to show sheet', async () => {
        sendMessageMock.mockResolvedValue(SUBNETS);
        const onClose = vi.fn();
        render(<SubnetPicker value={null} onChange={() => {}} open={true} onClose={onClose} renderTrigger={false} />);
        await waitFor(() => expect(screen.getByText('Cancel')).toBeDefined());
    });

    it('calls onClose when sheet closed in controlled mode', async () => {
        sendMessageMock.mockResolvedValue(SUBNETS);
        const onClose = vi.fn();
        const onChange = vi.fn();
        render(<SubnetPicker value={null} onChange={onChange} open={true} onClose={onClose} renderTrigger={false} />);
        await waitFor(() => expect(screen.getByText('Cancel')).toBeDefined());
        fireEvent.click(screen.getByText('Cancel'));
        expect(onClose).toHaveBeenCalled();
    });
});

describe('SubnetPicker load failures', () => {
    it.each([
        { failure: new Error('Subnet request failed'), message: 'Subnet request failed' },
        { failure: 'request failed', message: 'Failed to load subnets' },
        { failure: null, message: 'Failed to load subnets' },
    ])('logs rejected metadata and preserves retry for $message', async ({ failure, message }) => {
        sendMessageMock.mockResolvedValue(SUBNETS);
        const onChange = vi.fn();
        render(<SubnetPicker value={null} onChange={onChange} />);
        await waitFor(() => expect(sendMessageMock).toHaveBeenCalledTimes(1));
        sendMessageMock.mockRejectedValueOnce(failure);
        fireEvent.click(screen.getByText('Select Subnet'));
        await waitFor(() => expect(screen.getByText(message)).toBeTruthy());
        expect(debug).toHaveBeenCalledExactlyOnceWith(
            '[SubnetPicker]',
            'fetch subnet metadata failed',
            errDetail(failure),
        );
        expect(onChange).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
        await waitFor(() => expect(screen.getByText('Alpha')).toBeTruthy());
        expect(screen.queryByText(message)).toBeNull();
        expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
        expect(debug).toHaveBeenCalledTimes(1);
    });
});

describe('SubnetPicker retry stress', () => {
    it('logs each of 32 failures once and still permits selection after recovery', async () => {
        sendMessageMock.mockResolvedValue(SUBNETS);
        const onChange = vi.fn();
        render(<SubnetPicker value={null} onChange={onChange} />);
        await waitFor(() => expect(sendMessageMock).toHaveBeenCalledTimes(1));
        const failures = Array.from({ length: 32 }, (_, index) => new Error(`Request failed ${index}`));
        failures.forEach((error) => sendMessageMock.mockRejectedValueOnce(error));
        fireEvent.click(screen.getByText('Select Subnet'));
        for (let index = 0; index < failures.length; index++) {
            await waitFor(() => expect(screen.getByText(failures[index].message)).toBeTruthy());
            expect(debug).toHaveBeenCalledTimes(index + 1);
            expect(debug).toHaveBeenLastCalledWith(
                '[SubnetPicker]',
                'fetch subnet metadata failed',
                failures[index].message,
            );
            expect(onChange).not.toHaveBeenCalled();
            fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
        }
        await waitFor(() => expect(screen.getByText('Alpha')).toBeTruthy());
        expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
        expect(debug).toHaveBeenCalledTimes(32);
        fireEvent.click(screen.getByText('Alpha'));
        expect(onChange).toHaveBeenCalledExactlyOnceWith(1);
    });
});
