// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'preact';
import { useEffect } from 'preact/hooks';
import { signal } from '@preact/signals';
import { currentScreen, push, replaceStack } from '../../lib/navigate';
import { ScreenTransition } from '../ScreenTransition';

const host = document.createElement('div');

afterEach(() => {
    render(null, host);
    replaceStack(['loading']);
});

describe('ScreenTransition', () => {
    it('does not draw the former screen again when a state update lands just before a move', async () => {
        const state = signal(0);
        let mounts = 0;
        function Former() {
            useEffect(() => {
                mounts += 1;
            }, []);
            return <p>former</p>;
        }
        function Shell() {
            return (
                <ScreenTransition>
                    {currentScreen.value === 'welcome' ? <Former key="former" /> : <p>next {state.value}</p>}
                    {state.value > 0 && <i />}
                </ScreenTransition>
            );
        }
        replaceStack(['welcome']);
        render(<Shell />, host);
        await vi.waitFor(() => expect(mounts).toBe(1));

        // The update is drawn, its effects still waiting for the next frame, when the user moves on.
        state.value = 1;
        await Promise.resolve();
        await Promise.resolve();
        push('create-password');

        await vi.waitFor(() => expect(host.textContent).toBe('next 1'));
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(host.textContent).toBe('next 1');
        expect(mounts).toBe(1);
    });
});
