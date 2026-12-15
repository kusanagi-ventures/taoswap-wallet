/**
 * One account to the mobile app. Authorised like a seed export, then shown as looping QR codes
 * sealed with a one-time confirmation code (docs/technical/qr-transfer.md). The code takes the
 * codes' place when asked for, so no single look at the screen holds both; closing the sheet or a
 * lock drops both.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { AuthRevealSheet } from './AuthRevealSheet';
import type { AuthResult } from './AuthConfirm';
import { BackupQrDisplay } from './BackupQrDisplay';
import { Button } from './ui';
import { sendMessage } from '../lib/api';
import { useTranslation } from '../../i18n/useTranslation';
import { ACCOUNT_TRANSFER_CHUNK_BYTES, TRANSFER_CODE_GROUP } from '../../shared/constants';
import { debug } from '../../shared/logger';

interface AccountTransferSheetProps {
    /** The account to transfer; null keeps the sheet closed. */
    address: string | null;
    onClose: () => void;
}

/** The code in groups, as the phone shows it while it is typed. */
function groupCode(code: string): string {
    const groups: string[] = [];
    for (let start = 0; start < code.length; start += TRANSFER_CODE_GROUP) {
        groups.push(code.slice(start, start + TRANSFER_CODE_GROUP));
    }
    return groups.join(' ');
}

export function AccountTransferSheet({ address, onClose }: AccountTransferSheetProps) {
    const { t } = useTranslation('accounts');
    const [sealed, setSealed] = useState<{ message: string; code: string; version: 1 | 2 } | null>(null);
    const [showCode, setShowCode] = useState(false);
    const [drawFailed, setDrawFailed] = useState(false);
    /** Counts openings: an answer that arrives after its sheet closed belongs to no sheet. */
    const opening = useRef(0);

    useEffect(() => {
        opening.current += 1;
        setSealed(null);
        setShowCode(false);
        setDrawFailed(false);
    }, [address]);

    const verify = async (auth: AuthResult) => {
        if (!address) return;
        const requested = opening.current;
        const result = await sendMessage('export_account_transfer', {
            address,
            password: auth.password,
            passkeyPrfOutput: auth.passkeyPrfOutput,
        });
        if (opening.current !== requested) return;
        setSealed({ message: JSON.stringify(result.envelope), code: result.code, version: result.envelope.version });
    };

    return (
        <AuthRevealSheet
            open={address !== null}
            onClose={onClose}
            title={t('transfer.title')}
            prompt={t('transfer.prompt')}
            onVerify={verify}
            revealed={sealed !== null}
            warning={t('transfer.warning')}
            revealedFooter={
                // One row, pinned: the next step is always in view, and so is the way out.
                <div class="u-flex u-gap-3">
                    {showCode ? (
                        <>
                            <Button variant="ghost" onClick={() => setShowCode(false)}>
                                {t('transfer.showQr')}
                            </Button>
                            <Button variant="primary" class="u-flex-1" onClick={onClose}>
                                {t('done')}
                            </Button>
                        </>
                    ) : (
                        <>
                            <Button variant="ghost" onClick={onClose}>
                                {t('cancel')}
                            </Button>
                            {!drawFailed && (
                                <Button variant="primary" class="u-flex-1" onClick={() => setShowCode(true)}>
                                    {t('transfer.showCode')}
                                </Button>
                            )}
                        </>
                    )}
                </div>
            }
        >
            {sealed?.version === 2 && <div class="sheet-text">{t('recovery.receiverVersion')}</div>}
            {sealed &&
                (showCode ? (
                    <>
                        <div class="sheet-text">{t('transfer.codeLabel')}</div>
                        <div
                            class="u-role-address u-text-lg u-text-center u-bg-3 u-p-3 u-r-md"
                            data-testid="account-transfer-code"
                        >
                            {groupCode(sealed.code)}
                        </div>
                    </>
                ) : drawFailed ? (
                    <div class="u-text-xs u-color-danger" role="alert">
                        {t('settings:transfer.drawFailed')}
                    </div>
                ) : (
                    <>
                        <div class="sheet-text">{t('transfer.step')}</div>
                        <BackupQrDisplay
                            message={sealed.message}
                            chunkBytes={ACCOUNT_TRANSFER_CHUNK_BYTES}
                            onError={(failure) => {
                                debug('[AccountTransfer]', 'account cannot be shown as QR codes', failure);
                                setDrawFailed(true);
                            }}
                        />
                    </>
                ))}
        </AuthRevealSheet>
    );
}
