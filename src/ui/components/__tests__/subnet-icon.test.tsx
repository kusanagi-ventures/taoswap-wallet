// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { FAILED_LOGO_URLS_KEY } from '../../../shared/constants';

const getLocalStorageValue = vi.fn();
const setLocalStorageValue = vi.fn();
const debug = vi.fn();

vi.mock('../../../platform/storage', () => ({
    getLocalStorageValue: (key: string) => getLocalStorageValue(key),
    setLocalStorageValue: (key: string, value: unknown) => setLocalStorageValue(key, value),
}));

vi.mock('../../../shared/logger', () => ({
    debug: (...args: unknown[]) => debug(...args),
    errDetail: (err: unknown) => (err instanceof Error ? err.message : String(err)),
    catchDebug: (tag: string, message: string) => (err: unknown) =>
        debug(tag, message, err instanceof Error ? err.message : String(err)),
}));

async function loadSubnetIcons() {
    vi.resetModules();
    return import('../SubnetIcon');
}

function deferred() {
    let resolve!: () => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<void>((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return { promise, resolve, reject };
}

const NOW = 1_800_000_000_000;
const EXPECTED_FAILED_LOGO_URL_TTL_MS = 2 * 60 * 60 * 1000;
const NORMALIZED_URL_A = 'https://cdn.io/image-a.png';
const NORMALIZED_URL_B = 'https://cdn.io/image-b.svg';
const FALLBACK_SYMBOL = 'α';

beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(NOW);
    getLocalStorageValue.mockReset().mockResolvedValue(null);
    setLocalStorageValue.mockReset().mockResolvedValue(undefined);
    debug.mockReset();
});

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

describe('subnet identity images', () => {
    it('normalizes supported logo URLs before rendering', async () => {
        const { SubnetIcon } = await loadSubnetIcons();
        const cases = [
            ['https://cdn.io/image.png', 'https://cdn.io/image.png'],
            ['  http://cdn.io/image.png  ', 'https://cdn.io/image.png'],
            ['cdn.io/image.svg', 'https://cdn.io/image.svg'],
            ['https://cdn.io/IMAGE.WEBP?v=2', 'https://cdn.io/IMAGE.WEBP?v=2'],
            // Real subnet logos live on paths with no file extension at all: these two forms are
            // what GitHub avatars and Next.js image proxies serve, and both are genuine images.
            [
                'https://avatars.githubusercontent.com/u/154099142?s=200&v=4',
                'https://avatars.githubusercontent.com/u/154099142?s=200&v=4',
            ],
            ['https://host.io/_next/image?url=%2Flogo.png&w=96', 'https://host.io/_next/image?url=%2Flogo.png&w=96'],
        ] as const;

        for (const [logoUrl, expected] of cases) {
            const view = render(<SubnetIcon logoUrl={logoUrl} tokenSymbol={FALLBACK_SYMBOL} />);
            await waitFor(() => expect(view.container.querySelector('img')).not.toBeNull());
            expect(view.container.querySelector('img')?.getAttribute('src')).toBe(expected);
            view.unmount();
        }
        expect(setLocalStorageValue).not.toHaveBeenCalled();
    });

    it('rejects empty, malformed and non-HTTP logo URLs without an image request', async () => {
        const { SubnetIcon } = await loadSubnetIcons();
        // Only what can never be an image request is refused here. Whether an HTTP(S) URL actually
        // serves an image is the `<img>` element's answer, not a guess made from its path.
        const rejectedUrls = [
            '',
            '   ',
            'https://',
            'javascript:alert(1)',
            'data:image/png;base64,AAAA',
            'ipfs://QmHash/logo.png',
        ];

        for (const logoUrl of rejectedUrls) {
            const view = render(<SubnetIcon logoUrl={logoUrl} tokenSymbol={FALLBACK_SYMBOL} />);
            expect(view.container.querySelector('img')).toBeNull();
            expect(view.getByText(FALLBACK_SYMBOL)).toBeTruthy();
            view.unmount();
        }
    });

    it('shows the symbol without requesting the image until the negative cache is hydrated', async () => {
        const hydration = deferred();
        getLocalStorageValue.mockReturnValue(hydration.promise);
        const { SubnetIcon } = await loadSubnetIcons();
        const view = render(<SubnetIcon logoUrl={NORMALIZED_URL_A} tokenSymbol={FALLBACK_SYMBOL} />);

        expect(view.container.querySelector('img')).toBeNull();
        expect(view.getByText(FALLBACK_SYMBOL)).toBeTruthy();

        hydration.resolve();
        await waitFor(() => expect(view.container.querySelector('img')).not.toBeNull());
    });

    it('shares one hydration read across concurrently rendered images', async () => {
        const { SubnetIcon } = await loadSubnetIcons();
        const first = render(<SubnetIcon logoUrl={NORMALIZED_URL_A} tokenSymbol="A" />);
        const second = render(<SubnetIcon logoUrl={NORMALIZED_URL_B} tokenSymbol="B" />);

        await waitFor(() => expect(first.container.querySelector('img')).not.toBeNull());
        await waitFor(() => expect(second.container.querySelector('img')).not.toBeNull());
        expect(getLocalStorageValue).toHaveBeenCalledTimes(1);
        expect(getLocalStorageValue).toHaveBeenCalledWith(FAILED_LOGO_URLS_KEY);
    });

    it('blocks a normalized URL with a fresh persisted failure', async () => {
        getLocalStorageValue.mockResolvedValue({ [NORMALIZED_URL_A]: NOW });
        const { SubnetIcon } = await loadSubnetIcons();
        const view = render(<SubnetIcon logoUrl="  http://cdn.io/image-a.png  " tokenSymbol={FALLBACK_SYMBOL} />);

        await waitFor(() => expect(getLocalStorageValue).toHaveBeenCalledWith(FAILED_LOGO_URLS_KEY));
        await waitFor(() => expect(view.getByText(FALLBACK_SYMBOL)).toBeTruthy());
        expect(view.container.querySelector('img')).toBeNull();
    });

    it('allows a URL to be requested at the exact TTL boundary', async () => {
        getLocalStorageValue.mockResolvedValue({
            [NORMALIZED_URL_A]: NOW - EXPECTED_FAILED_LOGO_URL_TTL_MS,
        });
        const { SubnetIcon } = await loadSubnetIcons();
        const view = render(<SubnetIcon logoUrl={NORMALIZED_URL_A} tokenSymbol={FALLBACK_SYMBOL} />);

        await waitFor(() => expect(view.container.querySelector('img')).not.toBeNull());
        expect(view.container.querySelector('img')?.getAttribute('src')).toBe(NORMALIZED_URL_A);
    });

    it('blocks a URL until the complete TTL has elapsed', async () => {
        getLocalStorageValue.mockResolvedValue({
            [NORMALIZED_URL_A]: NOW - EXPECTED_FAILED_LOGO_URL_TTL_MS + 1,
        });
        const { SubnetIcon } = await loadSubnetIcons();
        const view = render(<SubnetIcon logoUrl={NORMALIZED_URL_A} tokenSymbol={FALLBACK_SYMBOL} />);

        await waitFor(() => expect(view.getByText(FALLBACK_SYMBOL)).toBeTruthy());
        expect(view.container.querySelector('img')).toBeNull();
    });

    it('prunes invalid timestamps and persists only fresh cache entries', async () => {
        const validUrl = 'https://cdn.io/valid.png';
        getLocalStorageValue.mockResolvedValue({
            [NORMALIZED_URL_A]: Number.NaN,
            [NORMALIZED_URL_B]: NOW + 1,
            [validUrl]: NOW,
        });
        const { SubnetIcon } = await loadSubnetIcons();
        const invalidTimestamp = render(<SubnetIcon logoUrl={NORMALIZED_URL_A} tokenSymbol="A" />);
        const futureTimestamp = render(<SubnetIcon logoUrl={NORMALIZED_URL_B} tokenSymbol="B" />);
        const validTimestamp = render(<SubnetIcon logoUrl={validUrl} tokenSymbol="C" />);

        await waitFor(() => expect(invalidTimestamp.container.querySelector('img')).not.toBeNull());
        await waitFor(() => expect(futureTimestamp.container.querySelector('img')).not.toBeNull());
        await waitFor(() => expect(validTimestamp.getByText('C')).toBeTruthy());
        await waitFor(() =>
            expect(setLocalStorageValue).toHaveBeenCalledWith(FAILED_LOGO_URLS_KEY, {
                [validUrl]: NOW,
            }),
        );
    });

    it('records a normalized failure, renders the symbol, and does not log an expected image error', async () => {
        const { SubnetIcon } = await loadSubnetIcons();
        const view = render(<SubnetIcon logoUrl="http://cdn.io/image-a.png" tokenSymbol={FALLBACK_SYMBOL} />);
        await waitFor(() => expect(view.container.querySelector('img')).not.toBeNull());

        fireEvent.error(view.container.querySelector('img')!);

        expect(view.container.querySelector('img')).toBeNull();
        expect(view.getByText(FALLBACK_SYMBOL)).toBeTruthy();
        await waitFor(() =>
            expect(setLocalStorageValue).toHaveBeenCalledWith(FAILED_LOGO_URLS_KEY, {
                [NORMALIZED_URL_A]: NOW,
            }),
        );
        expect(debug).not.toHaveBeenCalled();
    });

    it('shares the same negative cache between subnet and owner images', async () => {
        const { SubnetIcon, SubnetOwnerIcon } = await loadSubnetIcons();
        const subnet = render(<SubnetIcon logoUrl={NORMALIZED_URL_A} tokenSymbol={FALLBACK_SYMBOL} />);
        await waitFor(() => expect(subnet.container.querySelector('img')).not.toBeNull());
        fireEvent.error(subnet.container.querySelector('img')!);

        const owner = render(<SubnetOwnerIcon imageUrl={NORMALIZED_URL_A} />);

        expect(owner.container.querySelector('img')).toBeNull();
        await waitFor(() => expect(setLocalStorageValue).toHaveBeenCalledTimes(1));
    });

    it('does not refresh the TTL or persist a shared URL twice', async () => {
        const { SubnetIcon } = await loadSubnetIcons();
        const first = render(<SubnetIcon logoUrl={NORMALIZED_URL_A} tokenSymbol="A" />);
        const second = render(<SubnetIcon logoUrl={NORMALIZED_URL_A} tokenSymbol="B" />);
        await waitFor(() => expect(first.container.querySelector('img')).not.toBeNull());
        await waitFor(() => expect(second.container.querySelector('img')).not.toBeNull());

        fireEvent.error(first.container.querySelector('img')!);
        vi.mocked(Date.now).mockReturnValue(NOW + 1);
        fireEvent.error(second.container.querySelector('img')!);

        expect(first.getByText('A')).toBeTruthy();
        expect(second.getByText('B')).toBeTruthy();
        await waitFor(() => expect(setLocalStorageValue).toHaveBeenCalledTimes(1));
        expect(setLocalStorageValue).toHaveBeenLastCalledWith(FAILED_LOGO_URLS_KEY, {
            [NORMALIZED_URL_A]: NOW,
        });
    });

    it('records the same URL again after its TTL expires', async () => {
        const { SubnetIcon } = await loadSubnetIcons();
        const view = render(<SubnetIcon logoUrl={NORMALIZED_URL_A} tokenSymbol={FALLBACK_SYMBOL} />);
        await waitFor(() => expect(view.container.querySelector('img')).not.toBeNull());
        fireEvent.error(view.container.querySelector('img')!);
        await waitFor(() => expect(setLocalStorageValue).toHaveBeenCalledTimes(1));

        const retryAt = NOW + EXPECTED_FAILED_LOGO_URL_TTL_MS;
        vi.mocked(Date.now).mockReturnValue(retryAt);
        view.rerender(<SubnetIcon logoUrl={NORMALIZED_URL_A} tokenSymbol="retry" />);
        await waitFor(() => expect(view.container.querySelector('img')).not.toBeNull());
        fireEvent.error(view.container.querySelector('img')!);

        await waitFor(() => expect(setLocalStorageValue).toHaveBeenCalledTimes(2));
        expect(setLocalStorageValue).toHaveBeenLastCalledWith(FAILED_LOGO_URLS_KEY, {
            [NORMALIZED_URL_A]: retryAt,
        });
    });

    it('serializes writes so an older snapshot cannot overwrite a newer one', async () => {
        const firstWrite = deferred();
        setLocalStorageValue.mockImplementationOnce(() => firstWrite.promise).mockResolvedValueOnce(undefined);
        const { SubnetIcon } = await loadSubnetIcons();
        const first = render(<SubnetIcon logoUrl={NORMALIZED_URL_A} tokenSymbol="A" />);
        const second = render(<SubnetIcon logoUrl={NORMALIZED_URL_B} tokenSymbol="B" />);
        await waitFor(() => expect(first.container.querySelector('img')).not.toBeNull());
        await waitFor(() => expect(second.container.querySelector('img')).not.toBeNull());

        fireEvent.error(first.container.querySelector('img')!);
        fireEvent.error(second.container.querySelector('img')!);
        await waitFor(() => expect(setLocalStorageValue).toHaveBeenCalledTimes(1));

        firstWrite.resolve();
        await waitFor(() => expect(setLocalStorageValue).toHaveBeenCalledTimes(2));
        expect(setLocalStorageValue).toHaveBeenLastCalledWith(FAILED_LOGO_URLS_KEY, {
            [NORMALIZED_URL_A]: NOW,
            [NORMALIZED_URL_B]: NOW,
        });
    });

    it('verbose-logs rejected storage writes and continues with the newest snapshot', async () => {
        const firstWrite = deferred();
        setLocalStorageValue.mockImplementationOnce(() => firstWrite.promise).mockResolvedValueOnce(undefined);
        const { SubnetIcon } = await loadSubnetIcons();
        const first = render(<SubnetIcon logoUrl={NORMALIZED_URL_A} tokenSymbol="A" />);
        const second = render(<SubnetIcon logoUrl={NORMALIZED_URL_B} tokenSymbol="B" />);
        await waitFor(() => expect(first.container.querySelector('img')).not.toBeNull());
        await waitFor(() => expect(second.container.querySelector('img')).not.toBeNull());

        fireEvent.error(first.container.querySelector('img')!);
        fireEvent.error(second.container.querySelector('img')!);
        await waitFor(() => expect(setLocalStorageValue).toHaveBeenCalledTimes(1));

        firstWrite.reject(new Error('storage down'));
        await waitFor(() => expect(setLocalStorageValue).toHaveBeenCalledTimes(2));
        expect(debug).toHaveBeenCalledWith('[subnet-image]', 'failed to persist negative cache', 'storage down');
        expect(setLocalStorageValue).toHaveBeenLastCalledWith(FAILED_LOGO_URLS_KEY, {
            [NORMALIZED_URL_A]: NOW,
            [NORMALIZED_URL_B]: NOW,
        });
    });

    it('verbose-logs storage read failures and still renders valid images', async () => {
        getLocalStorageValue.mockRejectedValue(new Error('storage down'));
        const { SubnetIcon } = await loadSubnetIcons();
        const view = render(<SubnetIcon logoUrl={NORMALIZED_URL_A} tokenSymbol={FALLBACK_SYMBOL} />);

        await waitFor(() => expect(view.container.querySelector('img')).not.toBeNull());
        expect(debug).toHaveBeenCalledWith('[subnet-image]', 'failed to hydrate negative cache', 'storage down');
    });

    it('derives rendering from the current URL without reset effects', async () => {
        const { SubnetIcon } = await loadSubnetIcons();
        const view = render(<SubnetIcon logoUrl={NORMALIZED_URL_A} tokenSymbol={FALLBACK_SYMBOL} />);
        await waitFor(() => expect(view.container.querySelector('img')).not.toBeNull());
        fireEvent.error(view.container.querySelector('img')!);
        expect(view.container.querySelector('img')).toBeNull();

        view.rerender(<SubnetIcon logoUrl={NORMALIZED_URL_B} tokenSymbol={FALLBACK_SYMBOL} />);
        await waitFor(() => expect(view.container.querySelector('img')?.getAttribute('src')).toBe(NORMALIZED_URL_B));

        view.rerender(<SubnetIcon logoUrl={NORMALIZED_URL_A} tokenSymbol={FALLBACK_SYMBOL} />);
        expect(view.container.querySelector('img')).toBeNull();
        expect(view.getByText(FALLBACK_SYMBOL)).toBeTruthy();
    });

    it('preserves subnet and owner presentation attributes', async () => {
        const { SubnetIcon, SubnetOwnerIcon } = await loadSubnetIcons();
        const subnet = render(<SubnetIcon logoUrl={NORMALIZED_URL_A} tokenSymbol={FALLBACK_SYMBOL} large />);
        const owner = render(<SubnetOwnerIcon imageUrl={NORMALIZED_URL_B} />);

        await waitFor(() => expect(subnet.container.querySelector('img')).not.toBeNull());
        await waitFor(() => expect(owner.container.querySelector('img')).not.toBeNull());
        expect(subnet.container.querySelector('.subnet-icon--lg')).not.toBeNull();

        const ownerImage = owner.container.querySelector('img')!;
        expect(ownerImage.getAttribute('class')).toBe('subnet-detail-owner-avatar');
        expect(ownerImage.getAttribute('alt')).toBe('');
        expect(ownerImage.getAttribute('width')).toBe('24');
        expect(ownerImage.getAttribute('height')).toBe('24');
    });

    it('applies the complete URL lifecycle to owner images', async () => {
        const freshFailureUrl = 'https://cdn.io/fresh-owner.png';
        const expiredFailureUrl = 'https://cdn.io/expired-owner.png';
        const changedOwnerUrl = 'https://cdn.io/changed-owner.png';
        getLocalStorageValue.mockResolvedValue({
            [freshFailureUrl]: NOW,
            [expiredFailureUrl]: NOW - EXPECTED_FAILED_LOGO_URL_TTL_MS,
        });
        const { SubnetOwnerIcon } = await loadSubnetIcons();
        const valid = render(<SubnetOwnerIcon imageUrl={NORMALIZED_URL_A} />);
        // A path without a file extension is a normal image URL now; only a non-HTTP scheme is refused.
        const invalid = render(<SubnetOwnerIcon imageUrl="ipfs://QmHash/owner.png" />);
        const freshFailure = render(<SubnetOwnerIcon imageUrl={freshFailureUrl} />);
        const expiredFailure = render(<SubnetOwnerIcon imageUrl={expiredFailureUrl} />);
        const changed = render(<SubnetOwnerIcon imageUrl={NORMALIZED_URL_B} />);

        await waitFor(() => expect(valid.container.querySelector('img')).not.toBeNull());
        await waitFor(() => expect(expiredFailure.container.querySelector('img')).not.toBeNull());
        await waitFor(() => expect(changed.container.querySelector('img')).not.toBeNull());
        expect(invalid.container.querySelector('img')).toBeNull();
        expect(freshFailure.container.querySelector('img')).toBeNull();

        fireEvent.error(changed.container.querySelector('img')!);
        changed.rerender(<SubnetOwnerIcon imageUrl={changedOwnerUrl} />);

        await waitFor(() => expect(changed.container.querySelector('img')?.getAttribute('src')).toBe(changedOwnerUrl));
        await waitFor(() =>
            expect(setLocalStorageValue).toHaveBeenCalledWith(
                FAILED_LOGO_URLS_KEY,
                expect.objectContaining({ [NORMALIZED_URL_B]: NOW }),
            ),
        );
    });
});
