import { useEffect, useRef, useState } from 'preact/hooks';
import type { MessageAuthorityQuote, PrepareMessageAuthorityPayload } from '../../shared/messages';
import type { TxOperationStatus } from '../../shared/types';
import { sendMessage } from '../lib/api';
import { useTranslation } from '../../i18n/useTranslation';
import { debug, errDetail } from '../../shared/logger';
import { raoToTaoString } from '../../shared/utils';
import { BottomSheet } from './BottomSheet';
import { Button } from './ui';
import { AuthConfirm, type AuthResult } from './AuthConfirm';
import { ErrorSheet } from './ErrorSheet';
import { TxProgressInline } from './TxProgressInline';
import { useTxOperationStatus } from '../lib/useTxOperationStatus';

/** The setup confirmation never approves or resolves the pending message request. */
export function MessageAuthoritySheet({ address, onClose }: { address: string | null; onClose(): void }) {
    const { t } = useTranslation('accounts');
    const requestVersion = useRef(0);
    const [quote, setQuote] = useState<MessageAuthorityQuote | null>(null);
    const [password, setPassword] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [operationId, setOperationId] = useState<string>();
    const [verifiedStatus, setVerifiedStatus] = useState<TxOperationStatus | null>(null);
    const receiptContext = JSON.stringify([address, operationId]);
    const currentReceiptContext = useRef(receiptContext);
    currentReceiptContext.current = receiptContext;
    const { status: savedStatus } = useTxOperationStatus({ operationId });
    const status = operationId ? (verifiedStatus?.operationId === operationId ? verifiedStatus : savedStatus) : null;
    useEffect(() => {
        requestVersion.current++;
        setQuote(null);
        setOperationId(undefined);
        setVerifiedStatus(null);
        setError('');
        setPassword('');
        setLoading(false);
    }, [address]);
    const prepare = async (action?: PrepareMessageAuthorityPayload['action']) => {
        if (!address) return;
        const version = ++requestVersion.current;
        setLoading(true);
        setQuote(null);
        try {
            const next = await sendMessage('prepare_message_authority', {
                address,
                action,
            });
            if (version === requestVersion.current) setQuote(next);
        } catch (error) {
            debug('[message-authority]', 'prepare failed', errDetail(error));
            if (version === requestVersion.current) setError(t('messageAuthority.error'));
        } finally {
            if (version === requestVersion.current) setLoading(false);
        }
    };
    const submit = async (auth: AuthResult) => {
        if (!quote) return;
        const version = ++requestVersion.current;
        setLoading(true);
        try {
            const result = await sendMessage('submit_message_authority', { quote, ...auth });
            if (version !== requestVersion.current) return;
            setVerifiedStatus(null);
            setOperationId(result.operationId);
            setQuote(null);
            setPassword('');
        } catch (error) {
            debug('[message-authority]', 'submit failed', errDetail(error));
            if (version !== requestVersion.current) return;
            setQuote(null);
            setError(t('messageAuthority.error'));
        } finally {
            if (version === requestVersion.current) setLoading(false);
        }
    };
    const busy = loading || (!!status && status.phase !== 'done' && status.phase !== 'error');
    return (
        <BottomSheet open={!!address} onClose={onClose} title={t('messageAuthority.title')} dismissible={!busy}>
            <div class="u-flex-col u-gap-3">
                <p class="sheet-text">{t('messageAuthority.description')}</p>
                <Button variant="secondary" disabled={busy} onClick={() => void prepare()}>
                    {t('messageAuthority.refresh')}
                </Button>
                {quote?.status === 'registration_required' && (
                    <p class="sheet-text">{t('messageAuthority.registration')}</p>
                )}
                {quote?.status === 'ready' && <p class="sheet-text">{t('messageAuthority.ready')}</p>}
                {quote?.status === 'setup_required' && !quote.action && (
                    <Button disabled={busy} onClick={() => void prepare('retire')}>
                        {t('messageAuthority.retire')}
                    </Button>
                )}
                {quote?.action && quote.feeRao && (
                    <>
                        <p class="sheet-text">{t(`messageAuthority.${quote.action}`)}</p>
                        <p class="sheet-text">
                            {t('messageAuthority.fee', { fee: raoToTaoString(BigInt(quote.feeRao)) })}
                        </p>
                        <AuthConfirm
                            password={password}
                            onPasswordChange={setPassword}
                            onAuth={(auth) => void submit(auth)}
                            loading={loading}
                            submitLabel={t('messageAuthority.confirm')}
                            passkeyButtonLabel={t('messageAuthority.confirm')}
                        />
                    </>
                )}
                {status?.phase === 'done' && <p class="sheet-text">{t('messageAuthority.finality')}</p>}
                {status?.phase === 'error' && <p class="sheet-text">{t('messageAuthority.error')}</p>}
                <TxProgressInline
                    txOperation={status}
                    onVerified={(next) => {
                        if (next.operationId === operationId && currentReceiptContext.current === receiptContext) {
                            setVerifiedStatus(next);
                            setError('');
                        }
                    }}
                />
            </div>
            <ErrorSheet error={error} onClose={() => setError('')} />
        </BottomSheet>
    );
}
