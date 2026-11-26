// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { initLanguage } from '../../../i18n';
import { CryptoTypeSelector } from '../CryptoTypeSelector';
import { sendMessage } from '../../lib/api';
import type { CryptoProfile } from '../../../domain/subtensor-crypto/types';

vi.mock('../../lib/api', () => ({ sendMessage: vi.fn() }));

const ALL_LABELS = [
    'sr25519',
    'ed25519',
    'sr25519 · Hashed',
    'ed25519 · Hashed',
    'ML-DSA-65 · Rotating',
    'ML-DSA-65 · Fixed',
    'Falcon-512 · Fixed',
    'Falcon-512 · Rotating',
    'Falcon-1024 · Fixed',
    'Falcon-1024 · Rotating',
];

function optionLabels(): string[] {
    const group = screen.getByRole('group', { name: 'Key type' });
    return Array.from(group.querySelectorAll('button')).map((button) => button.textContent ?? '');
}

function open() {
    fireEvent.click(screen.getByRole('button', { name: /^Key type / }));
}

beforeAll(async () => {
    await initLanguage();
});
beforeEach(() => {
    vi.mocked(sendMessage).mockReset();
});
afterEach(cleanup);

describe('CryptoTypeSelector network availability', () => {
    it('offers only classical types while availability is pending', () => {
        vi.mocked(sendMessage).mockReturnValue(new Promise(() => {}));
        render(<CryptoTypeSelector value="sr25519" onChange={vi.fn()} />);
        open();
        expect(optionLabels()).toEqual(['sr25519', 'ed25519']);
        expect(sendMessage).toHaveBeenCalledWith('get_available_crypto_profiles');
    });

    it.each([
        ['no profiles', () => Promise.resolve([])],
        ['a failed request', () => Promise.reject(new Error('offline'))],
    ])('offers only classical types and resets a selected profile after %s', async (_case, result) => {
        vi.mocked(sendMessage).mockImplementation(result as () => Promise<never>);
        const onChange = vi.fn();
        render(<CryptoTypeSelector value="mldsa65-fixed" onChange={onChange} />);
        await waitFor(() => expect(onChange).toHaveBeenCalledWith('sr25519'));
        open();
        expect(optionLabels()).toEqual(['sr25519', 'ed25519']);
    });

    it('offers exactly the profiles the network supports, in canonical order', async () => {
        const supported: CryptoProfile[] = ['falcon512-fixed', 'mldsa65-rotating'];
        vi.mocked(sendMessage).mockResolvedValue(supported);
        render(<CryptoTypeSelector value="sr25519" onChange={vi.fn()} />);
        open();
        await waitFor(() =>
            expect(optionLabels()).toEqual(['sr25519', 'ed25519', 'ML-DSA-65 · Rotating', 'Falcon-512 · Fixed']),
        );
    });

    it('offers every profile when the network supports all of them', async () => {
        vi.mocked(sendMessage).mockResolvedValue([
            'sr25519-hashed',
            'ed25519-hashed',
            'mldsa65-rotating',
            'mldsa65-fixed',
            'falcon512-fixed',
            'falcon512-rotating',
            'falcon1024-fixed',
            'falcon1024-rotating',
        ]);
        render(<CryptoTypeSelector value="sr25519" onChange={vi.fn()} />);
        open();
        await waitFor(() => expect(optionLabels()).toEqual(ALL_LABELS));
    });

    it('resets an unavailable selected profile to the default type only once availability is known', async () => {
        let resolve!: (profiles: CryptoProfile[]) => void;
        vi.mocked(sendMessage).mockReturnValue(new Promise((complete) => (resolve = complete)));
        const onChange = vi.fn();
        render(<CryptoTypeSelector value="mldsa65-fixed" onChange={onChange} />);
        expect(onChange).not.toHaveBeenCalled();
        resolve(['falcon512-fixed']);
        await waitFor(() => expect(onChange).toHaveBeenCalledWith('sr25519'));
        expect(onChange).toHaveBeenCalledTimes(1);
    });

    it('keeps an available selected profile', async () => {
        vi.mocked(sendMessage).mockResolvedValue(['mldsa65-fixed']);
        const onChange = vi.fn();
        render(<CryptoTypeSelector value="mldsa65-fixed" onChange={onChange} />);
        open();
        await waitFor(() => expect(optionLabels()).toContain('ML-DSA-65 · Fixed'));
        expect(onChange).not.toHaveBeenCalled();
    });
});
