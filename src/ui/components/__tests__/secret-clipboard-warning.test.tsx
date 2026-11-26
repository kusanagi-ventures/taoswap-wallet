// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initLanguage } from '../../../i18n';
import { SecretClipboardWarningContent } from '../SecretClipboardWarning';

beforeAll(async () => {
    await initLanguage();
});

afterEach(cleanup);

describe('SecretClipboardWarningContent', () => {
    it('focuses the explicit acknowledgement action', async () => {
        render(<SecretClipboardWarningContent secretKind="recoveryPhrase" onAcknowledge={vi.fn()} />);

        const acknowledgement = screen.getByRole('button', { name: 'I understand' });
        await waitFor(() => expect(document.activeElement).toBe(acknowledgement));
    });
});
