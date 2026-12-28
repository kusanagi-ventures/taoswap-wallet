/**
 * Reusable auth-gated BottomSheet: authenticate first, then reveal sensitive content.
 */
import type { ComponentChildren } from 'preact';
import { useState, useEffect, useRef } from 'preact/hooks';
import { BottomSheet } from './BottomSheet';
import { AuthConfirm, type AuthResult } from './AuthConfirm';
import { Button } from './ui';
import { useTranslation } from '../../i18n/useTranslation';
import { debug, errDetail } from '../../shared/logger';

interface AuthRevealSheetProps {
    open: boolean;
    onClose: () => void;
    title: string;
    revealedTitle?: string;
    prompt: string;
    onVerify: (auth: AuthResult) => Promise<void>;
    revealed: boolean;
    warning?: string;
    dismissible?: boolean;
    /** Actions pinned below the revealed content, so they stay in view however tall it is. */
    revealedFooter?: ComponentChildren;
    children: ComponentChildren;
}

export function AuthRevealSheet({
    open,
    onClose,
    title,
    revealedTitle,
    prompt,
    onVerify,
    revealed,
    warning,
    dismissible = true,
    revealedFooter,
    children,
}: AuthRevealSheetProps) {
    const { t } = useTranslation('auth');
    const [password, setPassword] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    /** An answer that comes after its sheet was closed says nothing in the one opened since. */
    const openings = useRef(0);

    useEffect(() => {
        if (!open) {
            openings.current += 1;
            setPassword('');
            setLoading(false);
            setError('');
        }
    }, [open]);

    const handleAuth = async (auth: AuthResult) => {
        const opening = openings.current;
        setLoading(true);
        setError('');
        try {
            await onVerify(auth);
        } catch (err) {
            debug('[AuthReveal]', 'onVerify failed', errDetail(err));
            if (openings.current === opening) setError((err as Error).message);
        } finally {
            if (openings.current === opening) setLoading(false);
        }
    };

    return (
        <BottomSheet
            open={open}
            onClose={onClose}
            title={revealed ? (revealedTitle ?? title) : title}
            dismissible={dismissible}
            footer={revealed ? revealedFooter : undefined}
        >
            {revealed ? (
                <div class="sheet-content">
                    {warning && <div class="export-warning">{warning}</div>}
                    {children}
                </div>
            ) : (
                <div class="sheet-content">
                    <p class="sheet-text">{prompt}</p>
                    <AuthConfirm
                        onAuth={(auth) => void handleAuth(auth)}
                        password={password}
                        onPasswordChange={setPassword}
                        loading={loading}
                        error={error}
                        placeholder={t('reveal.placeholder')}
                        autoFocus
                    />
                    <div class="u-flex u-items-center u-gap-3">
                        <Button variant="ghost" fullWidth onClick={onClose}>
                            {t('reveal.cancel')}
                        </Button>
                        <Button
                            variant="primary"
                            fullWidth
                            disabled={!password || loading}
                            onClick={() => void handleAuth({ password })}
                        >
                            {loading ? t('reveal.verifying') : t('reveal.reveal')}
                        </Button>
                    </div>
                </div>
            )}
        </BottomSheet>
    );
}
