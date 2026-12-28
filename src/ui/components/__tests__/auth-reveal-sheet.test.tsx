// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { initLanguage } from '../../../i18n';

vi.mock('../../lib/api', () => ({ sendMessage: vi.fn(async () => null) }));

import { AuthRevealSheet } from '../AuthRevealSheet';

beforeAll(async () => {
    await initLanguage();
});
afterEach(cleanup);

it('says nothing in a sheet opened since the one that asked', async () => {
    const answers: ((refusal: Error) => void)[] = [];
    const onVerify = () => new Promise<void>((_, reject) => answers.push(reject));
    const sheet = (open: boolean) => (
        <AuthRevealSheet
            open={open}
            onClose={() => undefined}
            title="Export"
            prompt="Prove it is you"
            onVerify={onVerify}
            revealed={false}
        >
            words
        </AuthRevealSheet>
    );
    const { rerender } = render(sheet(true));
    const field = () => document.querySelector<HTMLInputElement>('input[type=password]')!;
    const ask = () => {
        fireEvent.input(field(), { target: { value: 'x' } });
        fireEvent.click(screen.getByRole('button', { name: 'Reveal' }));
    };
    ask();
    rerender(sheet(false));
    rerender(sheet(true));
    ask();
    await act(async () => answers[0](new Error('Refused for the former.')));
    expect(screen.queryByText('Refused for the former.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reveal' })).toBeNull();

    await act(async () => answers[1](new Error('Refused for this one.')));
    expect(screen.getByText('Refused for this one.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reveal' })).toBeTruthy();
});
