/**
 * Popup screen: ReceiveQr.
 *
 * Composition mirrors the mobile wallet's receive sheet: a breathing ring around a gradient code
 * carrying the wallet mark, a caption, and one address row that copies when tapped anywhere.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { pop } from '../../lib/navigate';
import { activeAccount } from '../../lib/store';
import { Header } from '../../components/Header';
import { Button, CopyButton, Identicon, OrbitSpinner } from '../../components/ui';
import QRCode from 'qrcode';
import { webext } from '../../../platform/browser';
import { catchDebug, debug } from '../../../shared/logger';
import { truncateMiddle } from '../../lib/format';
import { useTranslation } from '../../../i18n/useTranslation';
import { sendMessage } from '../../lib/api';
import { CRYPTO_PROFILES, isCryptoProfile } from '../../../domain/subtensor-crypto/types';
import { RecipientRegistrationSheet } from '../../components/RecipientRegistrationSheet';
import { DeviceErrorSheet } from '../../components/DeviceErrorSheet';
import { useDeviceError } from '../../lib/useDeviceError';

/** Drawing geometry, in canvas pixels, mirrored from the mobile receive sheet. */
const QR_SIZE = 200;
/** The card's padding is the quiet zone, so the canvas holds modules only and fills its box. */
const QR_QUIET_ZONE_MODULES = 0;
const MARK_SIZE = 36;
const MARK_MARGIN = 4;
const MARK_RADIUS = 8;
const MARK_PATH = 'icons/icon-128.png';

/** Characters kept at full emphasis on each end of the address. */
const ADDRESS_EMPHASIS_CHARS = 6;
/** Label shown beside the identicon when the account has no name. */
const ACCOUNT_FALLBACK_HEAD = 6;
const ACCOUNT_FALLBACK_TAIL = 6;

/**
 * Address on one line with both ends emphasised. Only the middle gives way when the row is too
 * narrow, so the characters people actually check against a counterparty are always the visible
 * ones — the same head/tail contract the rest of the wallet truncates by.
 */
function FormattedAddress({ address }: { address: string }) {
    if (address.length <= ADDRESS_EMPHASIS_CHARS * 2) {
        return <span class="receive-address__edge">{address}</span>;
    }
    return (
        <span class="receive-address">
            <span class="receive-address__edge">{address.slice(0, ADDRESS_EMPHASIS_CHARS)}</span>
            <span class="receive-address__mid">{address.slice(ADDRESS_EMPHASIS_CHARS, -ADDRESS_EMPHASIS_CHARS)}</span>
            <span class="receive-address__edge">{address.slice(-ADDRESS_EMPHASIS_CHARS)}</span>
        </span>
    );
}

/** Recolours the drawn modules only: `source-in` keeps paint where the code is opaque. */
function paintInk(canvas: HTMLCanvasElement, from: string, to: string): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const gradient = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
    gradient.addColorStop(0, from);
    gradient.addColorStop(1, to);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = 'source-over';
}

function loadMark(): Promise<HTMLImageElement | null> {
    return new Promise((resolve) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => {
            debug('[ReceiveQr]', 'wallet mark failed to load', image.src);
            resolve(null);
        };
        image.src = webext.runtime.getURL(MARK_PATH);
    });
}

/** Draws the wallet mark at the centre on a cleared pad, so it reads against the code behind it. */
async function paintMark(canvas: HTMLCanvasElement, ground: string): Promise<void> {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const mark = await loadMark();
    if (!mark) return;

    const pad = MARK_SIZE + MARK_MARGIN * 2;
    const padX = (canvas.width - pad) / 2;
    const padY = (canvas.height - pad) / 2;
    const markX = padX + MARK_MARGIN;
    const markY = padY + MARK_MARGIN;

    ctx.fillStyle = ground;
    ctx.beginPath();
    ctx.roundRect(padX, padY, pad, pad, MARK_RADIUS + MARK_MARGIN);
    ctx.fill();

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(markX, markY, MARK_SIZE, MARK_SIZE, MARK_RADIUS);
    ctx.clip();
    ctx.drawImage(mark, markX, markY, MARK_SIZE, MARK_SIZE);
    ctx.restore();
}

export function ReceiveQr() {
    const { t } = useTranslation('send');
    const account = activeAccount.value;
    const [registerRecipient, setRegisterRecipient] = useState<string | null>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [readyQr, setReadyQr] = useState<{ address: string; canvas: HTMLCanvasElement } | null>(null);
    const [receiver, setReceiver] = useState<{ account: string; address: string } | null>(null);
    const { error, errorCode, setDeviceError, clearDeviceError } = useDeviceError();
    const rotating = isCryptoProfile(account?.cryptoType) && CRYPTO_PROFILES[account.cryptoType].mode === 'rotating';
    const address = rotating
        ? receiver?.account === account?.address
            ? receiver.address
            : undefined
        : account?.address;

    useEffect(() => {
        if (!account || !rotating) return;
        let cancelled = false;
        void sendMessage('get_receiving_address', { address: account.address })
            .then((address) => {
                if (!cancelled) setReceiver({ account: account.address, address });
            })
            .catch(
                catchDebug('[ReceiveQr]', 'receiving address failed', (error) => {
                    if (!cancelled) setDeviceError(error, false);
                }),
            );
        return () => {
            cancelled = true;
        };
    }, [account?.address, rotating]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!address || !canvas) return;
        let cancelled = false;
        setReadyQr(null);

        const draw = () => {
            if (cancelled || canvasRef.current !== canvas) return;
            const rootStyle = getComputedStyle(document.documentElement);
            const ground = rootStyle.getPropertyValue('--bg-0').trim();
            const inkFrom = rootStyle.getPropertyValue('--text-1').trim();
            const inkTo = rootStyle.getPropertyValue('--accent-text').trim();

            QRCode.toCanvas(canvas, address, {
                width: QR_SIZE,
                margin: QR_QUIET_ZONE_MODULES,
                // The mark covers part of the code, so the highest recovery level pays for itself.
                errorCorrectionLevel: 'H',
                // Opaque modules over a transparent quiet zone: the page shows through, as on mobile,
                // and `paintInk` can then repaint exactly the modules.
                color: { dark: '#000000ff', light: '#00000000' },
            })
                .then(() => {
                    if (cancelled || canvasRef.current !== canvas) return;
                    paintInk(canvas, inkFrom, inkTo);
                    setReadyQr({ address, canvas });
                    return paintMark(canvas, ground);
                })
                .catch(
                    catchDebug('[ReceiveQr]', 'QR render failed', () => {
                        if (!cancelled && canvasRef.current === canvas) setReadyQr(null);
                    }),
                );
        };

        draw();
        // Quick Controls can change the theme without leaving this screen, and the code is painted
        // from theme colours, so it has to be redrawn when they move.
        const themeObserver = new MutationObserver(draw);
        themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
        const scheme = window.matchMedia('(prefers-color-scheme: dark)');
        scheme.addEventListener('change', draw);

        return () => {
            cancelled = true;
            themeObserver.disconnect();
            scheme.removeEventListener('change', draw);
        };
    }, [address]);

    useEffect(() => {
        if (!account) pop();
    }, [account]);

    if (!account) {
        return (
            <div class="screen-body">
                <Header title={t('receive.title')} showBack={false} />
                <div class="screen-content u-items-center u-justify-center u-text-center u-gap-3">
                    <OrbitSpinner size={48} />
                    <p class="u-text-sm u-color-2">{t('receive.loadingAccount')}</p>
                </div>
            </div>
        );
    }

    return (
        <div class="screen-body">
            <Header title={t('receive.title')} />
            <div class="screen-content u-items-center u-gap-4">
                <div class="receive-account">
                    <Identicon address={account.address} size={20} />
                    <span class="truncate">
                        {account.label || truncateMiddle(account.address, ACCOUNT_FALLBACK_HEAD, ACCOUNT_FALLBACK_TAIL)}
                    </span>
                </div>

                <div class="receive-body">
                    <div class="receive-qr">
                        <span class="receive-qr__pulse" aria-hidden="true" />
                        {address ? (
                            <canvas
                                key={address}
                                ref={canvasRef}
                                width={QR_SIZE}
                                height={QR_SIZE}
                                class="receive-qr__code"
                                role="img"
                                aria-label={t('receive.title')}
                            />
                        ) : (
                            <span class="receive-qr__code" aria-hidden="true" />
                        )}
                        {(!address || readyQr?.address !== address || readyQr.canvas !== canvasRef.current) && (
                            <span class="receive-qr__pending">{t('receive.generating')}</span>
                        )}
                    </div>

                    <p class="receive-caption u-m-0">{t('receive.scanCaption')}</p>

                    {address && (
                        <CopyButton
                            class="receive-address-row"
                            text={address}
                            ariaLabel={t('receive.copyAddress')}
                            label={<FormattedAddress address={address} />}
                            copiedLabel={t('common:copied')}
                        />
                    )}

                    <p class="u-text-sm u-color-3 u-text-center u-m-0">{t('receive.warning')}</p>
                </div>
            </div>
            <div class="screen-footer">
                {rotating && (
                    <Button fullWidth disabled={!address} onClick={() => setRegisterRecipient(address ?? null)}>
                        {t('accounts:recipientRegistration.title')}
                    </Button>
                )}
                <Button fullWidth variant="secondary" onClick={() => pop()}>
                    {t('receive.done')}
                </Button>
            </div>
            {rotating && (
                <RecipientRegistrationSheet
                    recipient={registerRecipient === address ? registerRecipient : null}
                    onClose={() => setRegisterRecipient(null)}
                />
            )}
            <DeviceErrorSheet
                error={error}
                errorCode={errorCode}
                onDismiss={clearDeviceError}
                onRetry={clearDeviceError}
                dismissOnly
            />
        </div>
    );
}
