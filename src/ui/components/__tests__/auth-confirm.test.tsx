/**
 * Unit tests for AuthConfirm (src/ui/components/__tests__/auth-confirm.test.tsx).
 */
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../i18n';

beforeAll(async () => {
    await initLanguage();
});
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { AUTH_COPY, SHAKE_DURATION_MS, AUTHENTICATOR_TYPE, type AuthenticatorType } from '../../../shared/constants';

const passkeyMock = vi.hoisted(() => ({
    ready: false,
    credentialId: null as string | null,
    prfSalt: null as string | null,
    authenticatorType: null as AuthenticatorType | null,
}));

vi.mock('../../lib/usePasskeyReady', () => ({
    usePasskeyReady: () => ({ ...passkeyMock }),
}));

vi.mock('../../../platform/passkey', async () => {
    const actual = await vi.importActual<typeof import('../../../platform/passkey')>('../../../platform/passkey');
    return {
        getPasskeyPrfKey: vi.fn(),
        abortPendingPasskey: vi.fn(),
        isPasskeyDismissed: actual.isPasskeyDismissed,
        canRouteToWebAuthnTab: vi.fn(() => false),
    };
});

vi.mock('../../../shared/base64', () => ({
    toBase64: (v: unknown) => `b64:${v}`,
    fromBase64: (v: string) => v,
}));

import { AuthConfirm } from '../AuthConfirm';
import { abortPendingPasskey, getPasskeyPrfKey, canRouteToWebAuthnTab } from '../../../platform/passkey';

const CONFIRM = 'Confirm with passkey';

afterEach(cleanup);

function setPasskeyReady(ready: boolean, authenticatorType: AuthenticatorType = AUTHENTICATOR_TYPE.PLATFORM) {
    passkeyMock.ready = ready;
    passkeyMock.credentialId = ready ? 'cred-id' : null;
    passkeyMock.prfSalt = ready ? 'salt-b64' : null;
    passkeyMock.authenticatorType = ready ? authenticatorType : null;
}

beforeEach(() => {
    setPasskeyReady(false);
    vi.useFakeTimers();
});

afterEach(() => {
    vi.useRealTimers();
});

describe('AuthConfirm rendering', () => {
    it('renders password input without passkey when passkey unavailable', () => {
        render(<AuthConfirm onAuth={vi.fn()} password="" onPasswordChange={vi.fn()} />);
        expect(screen.getByPlaceholderText(AUTH_COPY.defaultPlaceholder)).toBeDefined();
        expect(screen.queryByText(CONFIRM)).toBeNull();
        expect(screen.getByText(AUTH_COPY.dividerNoPasskey)).toBeDefined();
    });

    it('renders passkey button + divider + password input when passkey available', () => {
        setPasskeyReady(true);
        render(<AuthConfirm onAuth={vi.fn()} password="" onPasswordChange={vi.fn()} />);
        const passkeyButton = screen.getByText(CONFIRM).closest('button')!;
        expect(passkeyButton.type).toBe('button');
        expect(passkeyButton.classList.contains('btn--primary')).toBe(true);
        expect(passkeyButton.classList.contains('btn--md')).toBe(true);
        expect(passkeyButton.classList.contains('btn--full')).toBe(true);
        expect(passkeyButton.classList.contains('auth-confirm__passkey')).toBe(true);
        expect(screen.getByText(AUTH_COPY.divider)).toBeDefined();
        expect(screen.getByPlaceholderText(AUTH_COPY.defaultPlaceholder)).toBeDefined();
    });
});

describe('conditional icon by authenticatorType', () => {
    it('shows countdown label for cross-platform authenticator in non-tab context', async () => {
        setPasskeyReady(true, AUTHENTICATOR_TYPE.CROSS_PLATFORM);
        vi.mocked(getPasskeyPrfKey).mockReturnValue(new Promise(() => {}));

        render(<AuthConfirm onAuth={vi.fn()} password="" onPasswordChange={vi.fn()} />);

        const passkeyBtn = screen.getByText('Confirm with security key').closest('button')!;
        fireEvent.click(passkeyBtn);

        await waitFor(() => {
            expect(screen.getByText(/Verifying/)).toBeDefined();
        });
    });

    it('shows tab verification label for cross-platform authenticator in tab context', async () => {
        vi.mocked(canRouteToWebAuthnTab).mockReturnValue(true);
        setPasskeyReady(true, AUTHENTICATOR_TYPE.CROSS_PLATFORM);
        vi.mocked(getPasskeyPrfKey).mockReturnValue(new Promise(() => {}));

        render(<AuthConfirm onAuth={vi.fn()} password="" onPasswordChange={vi.fn()} />);

        const passkeyBtn = screen.getByText('Confirm with security key').closest('button')!;
        fireEvent.click(passkeyBtn);

        await waitFor(() => {
            expect(screen.getByText(AUTH_COPY.verifyingInTab)).toBeDefined();
        });
        vi.mocked(canRouteToWebAuthnTab).mockReturnValue(false);
    });

    it('shows countdown label for platform authenticator', async () => {
        setPasskeyReady(true, AUTHENTICATOR_TYPE.PLATFORM);
        vi.mocked(getPasskeyPrfKey).mockReturnValue(new Promise(() => {}));

        render(<AuthConfirm onAuth={vi.fn()} password="" onPasswordChange={vi.fn()} />);

        const passkeyBtn = screen.getByText(CONFIRM).closest('button')!;
        fireEvent.click(passkeyBtn);

        await waitFor(() => {
            expect(screen.getByText(/Verifying \u00b7 \d+s/)).toBeDefined();
        });
    });

    it('countdown decrements every second for platform authenticator', async () => {
        setPasskeyReady(true, AUTHENTICATOR_TYPE.PLATFORM);
        vi.mocked(getPasskeyPrfKey).mockReturnValue(new Promise(() => {}));

        render(<AuthConfirm onAuth={vi.fn()} password="" onPasswordChange={vi.fn()} />);

        const passkeyBtn = screen.getByText(CONFIRM).closest('button')!;
        fireEvent.click(passkeyBtn);

        await waitFor(() => {
            expect(screen.getByText('Verifying \u00b7 30s')).toBeDefined();
        });

        await vi.advanceTimersByTimeAsync(1000);
        expect(screen.getByText('Verifying \u00b7 29s')).toBeDefined();
    });
});

describe('hidePasskey prop', () => {
    it('hides passkey and divider when hidePasskey is true', () => {
        setPasskeyReady(true);
        render(<AuthConfirm onAuth={vi.fn()} password="" onPasswordChange={vi.fn()} hidePasskey />);
        expect(screen.queryByText(CONFIRM)).toBeNull();
        expect(screen.queryByText(AUTH_COPY.divider)).toBeNull();
        expect(screen.queryByText(AUTH_COPY.dividerNoPasskey)).toBeNull();
        expect(screen.getByPlaceholderText(AUTH_COPY.defaultPlaceholder)).toBeDefined();
    });

    it('password field gets autoFocus when hidePasskey=true and passkey available', async () => {
        vi.useFakeTimers();
        setPasskeyReady(true);
        render(<AuthConfirm onAuth={vi.fn()} password="" onPasswordChange={vi.fn()} hidePasskey autoFocus />);
        await vi.advanceTimersByTimeAsync(220);
        const input = screen.getByPlaceholderText(AUTH_COPY.defaultPlaceholder);
        expect(document.activeElement).toBe(input);
        vi.useRealTimers();
    });
});

describe('disabled prop', () => {
    it('disables passkey button when disabled=true', () => {
        setPasskeyReady(true);
        render(<AuthConfirm onAuth={vi.fn()} password="" onPasswordChange={vi.fn()} disabled />);
        const passkeyBtn = screen.getByText(CONFIRM).closest('button')!;
        expect(passkeyBtn.disabled).toBe(true);
    });

    it('does not call onAuth on Enter when disabled=true', () => {
        const onAuth = vi.fn();
        render(<AuthConfirm onAuth={onAuth} password="test123" onPasswordChange={vi.fn()} disabled />);
        const input = screen.getByPlaceholderText(AUTH_COPY.defaultPlaceholder);
        fireEvent.keyDown(input, { key: 'Enter' });
        expect(onAuth).not.toHaveBeenCalled();
    });
});

describe('hint prop', () => {
    it('passes hint to PasswordInput', () => {
        render(<AuthConfirm onAuth={vi.fn()} password="" onPasswordChange={vi.fn()} hint="8+ chars required" />);
        expect(screen.getByText('8+ chars required')).toBeDefined();
    });
});

describe('submitLabel prop', () => {
    it('renders submit button when submitLabel is provided', () => {
        render(<AuthConfirm onAuth={vi.fn()} password="test" onPasswordChange={vi.fn()} submitLabel="Unlock" />);
        expect(screen.getByText('Unlock')).toBeDefined();
    });

    it('submit button calls onAuth with password', () => {
        const onAuth = vi.fn();
        render(<AuthConfirm onAuth={onAuth} password="my-password" onPasswordChange={vi.fn()} submitLabel="Unlock" />);
        fireEvent.click(screen.getByText('Unlock'));
        expect(onAuth).toHaveBeenCalledWith({ password: 'my-password' });
    });

    it('shows submitLoadingLabel when loading', () => {
        render(
            <AuthConfirm
                onAuth={vi.fn()}
                password="test"
                onPasswordChange={vi.fn()}
                submitLabel="Unlock"
                submitLoadingLabel="Unlocking..."
                loading
            />,
        );
        expect(screen.getByText('Unlocking...')).toBeDefined();
    });

    it('shows submitLabel as fallback when loading but no submitLoadingLabel', () => {
        render(
            <AuthConfirm onAuth={vi.fn()} password="test" onPasswordChange={vi.fn()} submitLabel="Unlock" loading />,
        );
        expect(screen.getByText('Unlock')).toBeDefined();
    });

    it('does not render submit button when submitLabel is not provided', () => {
        render(<AuthConfirm onAuth={vi.fn()} password="test" onPasswordChange={vi.fn()} />);
        expect(screen.queryByText('Unlock')).toBeNull();
        expect(screen.queryByText('Submit')).toBeNull();
    });
});

describe('shake animation', () => {
    it('adds shake class when error changes from empty to non-empty', async () => {
        const { container, rerender } = render(
            <AuthConfirm onAuth={vi.fn()} password="" onPasswordChange={vi.fn()} error="" />,
        );

        const root = container.firstChild as HTMLElement;
        expect(root.classList.contains('shake')).toBe(false);

        rerender(<AuthConfirm onAuth={vi.fn()} password="" onPasswordChange={vi.fn()} error="Wrong password" />);

        expect(root.classList.contains('shake')).toBe(true);

        vi.advanceTimersByTime(SHAKE_DURATION_MS);

        await waitFor(() => {
            expect(root.classList.contains('shake')).toBe(false);
        });
    });
});

describe('passkey dismiss handling', () => {
    beforeEach(() => setPasskeyReady(true));

    it('resets button text and shows no error when user dismisses with NotAllowedError', async () => {
        const notAllowed = new DOMException('The operation is not allowed.', 'NotAllowedError');
        vi.mocked(getPasskeyPrfKey).mockRejectedValueOnce(notAllowed);

        render(<AuthConfirm onAuth={vi.fn()} password="" onPasswordChange={vi.fn()} />);

        const passkeyBtn = screen.getByText(CONFIRM).closest('button')!;
        fireEvent.click(passkeyBtn);

        expect(screen.getByText(/Verifying/)).toBeDefined();

        await waitFor(() => {
            expect(screen.getByText(CONFIRM)).toBeDefined();
        });

        expect(screen.queryByText('The operation is not allowed.')).toBeNull();
    });

    it('resets button text and shows no error when aborted via AbortError', async () => {
        const abortErr = new DOMException('The operation was aborted.', 'AbortError');
        vi.mocked(getPasskeyPrfKey).mockRejectedValueOnce(abortErr);

        render(<AuthConfirm onAuth={vi.fn()} password="" onPasswordChange={vi.fn()} />);

        const passkeyBtn = screen.getByText(CONFIRM).closest('button')!;
        fireEvent.click(passkeyBtn);

        await waitFor(() => {
            expect(screen.getByText(CONFIRM)).toBeDefined();
        });

        expect(screen.queryByText('The operation was aborted.')).toBeNull();
    });

    it('shows error message for non-dismiss failures', async () => {
        vi.mocked(getPasskeyPrfKey).mockRejectedValueOnce(new Error('Hardware failure'));

        render(<AuthConfirm onAuth={vi.fn()} password="" onPasswordChange={vi.fn()} />);

        const passkeyBtn = screen.getByText(CONFIRM).closest('button')!;
        fireEvent.click(passkeyBtn);

        await waitFor(() => {
            expect(screen.getByText(CONFIRM)).toBeDefined();
        });

        expect(screen.getByText('Hardware failure')).toBeDefined();
    });

    it('shows error when passkey verification times out', async () => {
        vi.mocked(getPasskeyPrfKey).mockRejectedValueOnce(new DOMException(AUTH_COPY.passkeyTimedOut, 'TimeoutError'));

        render(<AuthConfirm onAuth={vi.fn()} password="" onPasswordChange={vi.fn()} />);

        const passkeyBtn = screen.getByText(CONFIRM).closest('button')!;
        fireEvent.click(passkeyBtn);

        await waitFor(() => {
            expect(screen.getByText(AUTH_COPY.passkeyTimedOut)).toBeDefined();
        });
    });
});

describe('autoStart prop', () => {
    const focus = vi.spyOn(document, 'hasFocus');
    const open = (password = '') => (
        <AuthConfirm onAuth={vi.fn()} password={password} onPasswordChange={vi.fn()} autoStart />
    );

    beforeEach(() => {
        localStorage.clear();
        focus.mockReturnValue(true);
        vi.mocked(getPasskeyPrfKey)
            .mockReset()
            .mockReturnValue(new Promise(() => {}));
        window.history.replaceState(null, '', '/ui/popup/index.html');
        setPasskeyReady(true);
    });

    it('asks at once, and only once', () => {
        const { rerender } = render(open());
        rerender(open());
        fireEvent.focus(window);
        expect(getPasskeyPrfKey).toHaveBeenCalledTimes(1);
    });

    it('waits for the focus in the popup, not in the side panel, which opens without it', () => {
        focus.mockReturnValue(false);
        const { unmount } = render(open());
        expect(getPasskeyPrfKey).not.toHaveBeenCalled();
        focus.mockReturnValue(true);
        fireEvent.focus(window);
        expect(getPasskeyPrfKey).toHaveBeenCalledTimes(1);
        unmount();
        localStorage.clear();

        focus.mockReturnValue(false);
        window.history.replaceState(null, '', '/ui/sidepanel/index.html');
        render(open());
        expect(getPasskeyPrfKey).toHaveBeenCalledTimes(2);
    });

    it('leaves alone someone who types the password, and a security key', () => {
        const { rerender, unmount } = render(open('t'));
        rerender(open());
        expect(getPasskeyPrfKey).not.toHaveBeenCalled();
        unmount();

        setPasskeyReady(true, AUTHENTICATOR_TYPE.CROSS_PLATFORM);
        render(open());
        expect(getPasskeyPrfKey).not.toHaveBeenCalled();
    });

    it('waits for a press after a prompt that closed its window', async () => {
        const { unmount } = render(open());
        unmount();
        vi.mocked(getPasskeyPrfKey).mockClear();
        render(open());
        expect(getPasskeyPrfKey).not.toHaveBeenCalled();

        vi.mocked(getPasskeyPrfKey).mockRejectedValue(new DOMException('dismissed', 'NotAllowedError'));
        fireEvent.click(screen.getByText(CONFIRM).closest('button')!);
        await vi.advanceTimersByTimeAsync(0);
        cleanup();
        render(open());
        expect(getPasskeyPrfKey).toHaveBeenCalledTimes(2);
    });

    it('still asks by itself after a window closed on a prompt that the user had pressed for', () => {
        const { unmount } = render(<AuthConfirm onAuth={vi.fn()} password="" onPasswordChange={vi.fn()} />);
        fireEvent.click(screen.getByText(CONFIRM).closest('button')!);
        unmount();
        render(open());
        expect(getPasskeyPrfKey).toHaveBeenCalledTimes(2);
    });

    it('waits for a press where the browser keeps nothing, and the press works', async () => {
        const refuse = () => {
            throw new DOMException('denied', 'SecurityError');
        };
        const storage = (['getItem', 'setItem', 'removeItem'] as const).map((method) =>
            vi.spyOn(Storage.prototype, method).mockImplementation(refuse),
        );
        vi.mocked(getPasskeyPrfKey).mockResolvedValue(new Uint8Array([1]));
        const onAuth = vi.fn();
        render(<AuthConfirm onAuth={onAuth} password="" onPasswordChange={vi.fn()} autoStart />);
        expect(getPasskeyPrfKey).not.toHaveBeenCalled();
        fireEvent.click(screen.getByText(CONFIRM).closest('button')!);
        await vi.advanceTimersByTimeAsync(0);
        expect(onAuth).toHaveBeenCalledOnce();
        expect(screen.getByText(CONFIRM).closest('button')!.disabled).toBe(false);
        for (const spy of storage) spy.mockRestore();
    });

    it('says nothing of a prompt left unanswered, and hands over to the password', async () => {
        vi.mocked(getPasskeyPrfKey).mockRejectedValue(new DOMException(AUTH_COPY.passkeyTimedOut, 'TimeoutError'));
        render(open());
        await vi.advanceTimersByTimeAsync(300);
        expect(screen.getByText(CONFIRM)).toBeDefined();
        expect(screen.queryByText(AUTH_COPY.passkeyTimedOut)).toBeNull();
        expect(document.activeElement).toBe(screen.getByPlaceholderText(AUTH_COPY.defaultPlaceholder));
    });
});

describe('a key that answers late', () => {
    const KEY = { passkeyPrfOutput: 'b64:1' };
    let answer!: (output: Uint8Array) => void;
    const answers = async () => {
        answer(new Uint8Array([1]));
        await vi.advanceTimersByTimeAsync(0);
    };
    const review = (onAuth: (result: object) => void, props: { loading?: boolean; disabled?: boolean } = {}) => (
        <AuthConfirm onAuth={onAuth} password="typed" onPasswordChange={vi.fn()} {...props} />
    );
    const asks = (onAuth: (result: object) => void) => {
        const view = render(review(onAuth));
        fireEvent.click(screen.getByText('Confirm with security key').closest('button')!);
        return view;
    };

    beforeEach(() => {
        setPasskeyReady(true, AUTHENTICATOR_TYPE.CROSS_PLATFORM);
        vi.mocked(abortPendingPasskey).mockClear();
        vi.mocked(getPasskeyPrfKey)
            .mockReset()
            .mockReturnValue(new Promise((resolve) => (answer = resolve)));
    });

    it('confirms the review that is shown by then', async () => {
        const [asked, shown] = [vi.fn(), vi.fn()];
        const { rerender } = asks(asked);
        rerender(review(shown));
        await answers();
        expect([asked.mock.calls, shown.mock.calls]).toEqual([[], [[KEY]]]);
        expect(abortPendingPasskey).not.toHaveBeenCalled();
    });

    it('confirms nothing once its review is left', async () => {
        const onAuth = vi.fn();
        const { unmount } = asks(onAuth);
        unmount();
        expect(abortPendingPasskey).toHaveBeenCalledOnce();
        await answers();
        expect(onAuth).not.toHaveBeenCalled();
    });

    it('confirms nothing after the password that was typed instead', async () => {
        const onAuth = vi.fn();
        asks(onAuth);
        fireEvent.keyDown(screen.getByPlaceholderText(AUTH_COPY.defaultPlaceholder), { key: 'Enter' });
        expect(abortPendingPasskey).toHaveBeenCalledOnce();
        await answers();
        expect(onAuth.mock.calls).toEqual([[{ password: 'typed' }]]);
    });

    it('confirms nothing of what the screen has sent by its own button', async () => {
        const onAuth = vi.fn();
        const { rerender } = asks(onAuth);
        rerender(review(onAuth, { loading: true }));
        expect(abortPendingPasskey).toHaveBeenCalledOnce();
        rerender(review(onAuth));
        await answers();
        expect(onAuth).not.toHaveBeenCalled();
    });

    it('confirms nothing that a press could not', async () => {
        const onAuth = vi.fn();
        const { rerender } = asks(onAuth);
        rerender(review(onAuth, { disabled: true }));
        await answers();
        expect(onAuth).not.toHaveBeenCalled();
    });

    it('gives up nothing that its own answer has started', async () => {
        const onAuth = vi.fn();
        const { rerender } = asks(onAuth);
        await answers();
        rerender(review(onAuth, { loading: true }));
        expect(onAuth).toHaveBeenCalledOnce();
        expect(abortPendingPasskey).not.toHaveBeenCalled();
    });

    it('says nothing of a key that was given up', async () => {
        let refuse!: (error: Error) => void;
        vi.mocked(getPasskeyPrfKey).mockReturnValue(new Promise((_, reject) => (refuse = reject)));
        const onAuth = vi.fn();
        const { rerender } = asks(onAuth);
        rerender(review(onAuth, { loading: true }));
        rerender(review(onAuth));
        refuse(new Error('Hardware failure'));
        await vi.advanceTimersByTimeAsync(0);
        expect(screen.queryByText('Hardware failure')).toBeNull();
        expect(screen.getByText('Confirm with security key').closest('button')!.disabled).toBe(false);
    });
});
