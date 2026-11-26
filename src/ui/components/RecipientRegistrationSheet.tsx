import type { TxOperationStatus } from '../../shared/types';
import { useQrSigningFlow } from '../lib/useQrSigningFlow';
import { QrSigningFlow } from './QrSigningFlow';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { RecipientRegistrationQuote } from '../../shared/messages';
import { accountAddressesEqual } from '../../shared/identity';
import { resolveTranslation } from '../../i18n/resolve-translation';
import { useTranslation } from '../../i18n/useTranslation';
import { debug, errDetail } from '../../shared/logger';
import { walletState } from '../lib/store';
import { sendMessage } from '../lib/api';
import { useTxOperationStatus } from '../lib/useTxOperationStatus';
import { BottomSheet } from './BottomSheet';
import { AccountListItem, Button } from './ui';
import { AuthConfirm, type AuthResult } from './AuthConfirm';
import { ErrorSheet } from './ErrorSheet';
import { TxProgressInline } from './TxProgressInline';
import { FeeBreakdown } from './FeeBreakdown';

/** Accepts the canonical receiver so transfer forms can use the same explicit prerequisite. */
export function RecipientRegistrationSheet({ recipient, onClose }: { recipient: string | null; onClose(): void }) {
    const { t } = useTranslation('accounts');
    const state = walletState.value;
    const version = useRef(0);
    const [quote, setQuote] = useState<RecipientRegistrationQuote | null>(null);
    const [sponsor, setSponsor] = useState('');
    const [password, setPassword] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [operationId, setOperationId] = useState<string>();
    const [verifiedStatus, setVerifiedStatus] = useState<TxOperationStatus | null>(null);
    const receiptContext = JSON.stringify([
        recipient,
        sponsor,
        operationId,
        state.network?.genesisHash,
        state.network?.rpcEndpoint,
    ]);
    const currentReceiptContext = useRef(receiptContext);
    currentReceiptContext.current = receiptContext;
    const { status: savedStatus } = useTxOperationStatus({ operationId });
    const status = operationId ? (verifiedStatus?.operationId === operationId ? verifiedStatus : savedStatus) : null;
    const { showQrFlow, uosPayloadHex, dismissQrFlow, regeneratePayload, payloadFetchError, retryFetchPayload } =
        useQrSigningFlow({
            operationId: operationId ?? null,
            phase: status?.phase,
            isQrSigner: status?.signerKind === 'qr_signer',
            signingTarget: status?.signingTarget,
        });
    const cancelQr = () => {
        dismissQrFlow();
        setOperationId(undefined);
        setVerifiedStatus(null);
        setLoading(false);
    };
    const busy = loading || (!!operationId && (!status || (status.phase !== 'done' && status.phase !== 'error')));
    const prepare = async (sponsorAddress?: string) => {
        if (!recipient) return;
        const request = ++version.current;
        setLoading(true);
        setQuote(null);
        setPassword('');
        try {
            const next = await sendMessage('prepare_recipient_registration', { recipient, sponsorAddress });
            if (request === version.current) setQuote(next);
        } catch (error) {
            debug('[recipient-registration]', 'prepare failed', errDetail(error));
            if (request === version.current) setError(t('recipientRegistration.error'));
        } finally {
            if (request === version.current) setLoading(false);
        }
    };
    useEffect(() => {
        version.current++;
        setQuote(null);
        setSponsor('');
        setPassword('');
        setOperationId(undefined);
        setVerifiedStatus(null);
        setError('');
        setLoading(false);
        if (recipient) void prepare();
        return () => {
            version.current++;
        };
    }, [recipient, state.network?.genesisHash, state.network?.rpcEndpoint]);
    const submit = async (auth: AuthResult) => {
        if (!quote?.sponsorAddress) return;
        const request = ++version.current;
        setLoading(true);
        try {
            const result = await sendMessage('submit_recipient_registration', { quote, ...auth });
            if (request === version.current) {
                setVerifiedStatus(null);
                setOperationId(result.operationId);
                setQuote(null);
                setPassword('');
            }
        } catch (error) {
            debug('[recipient-registration]', 'submit failed', errDetail(error));
            if (request === version.current) {
                setQuote(null);
                setError(t('recipientRegistration.error'));
            }
        } finally {
            if (request === version.current) setLoading(false);
        }
    };
    const sponsors = state.accounts.filter(
        (account) =>
            ['software', 'ledger', 'qr_signer', 'dev'].includes(account.signer.kind) &&
            (!quote || !accountAddressesEqual(account.address, quote.address)),
    );
    return (
        <BottomSheet open={!!recipient} onClose={onClose} title={t('recipientRegistration.title')} dismissible={!busy}>
            <div class="u-flex-col u-gap-3">
                <p class="sheet-text">{t('recipientRegistration.description')}</p>
                {quote && (
                    <FeeBreakdown
                        items={[
                            {
                                label: t('recipientRegistration.recipient'),
                                displayValue: quote.address,
                                valueRole: 'address',
                                type: 'info',
                            },
                        ]}
                    />
                )}
                {quote?.status === 'registration_required' && (
                    <>
                        <p class="form-label">{t('recipientRegistration.sponsor')}</p>
                        {sponsors.map((account) => (
                            <AccountListItem
                                key={account.id}
                                account={account}
                                allAccounts={state.accounts}
                                proxyRelationships={state.proxyRelationships}
                                selected={sponsor === account.address}
                                disabled={busy}
                                onClick={() => {
                                    setSponsor(account.address);
                                    void prepare(account.address);
                                }}
                            />
                        ))}
                        {!sponsors.length && <p class="sheet-text">{t('recipientRegistration.unavailable')}</p>}
                        {quote.sponsorAddress && (
                            <>
                                <FeeBreakdown
                                    items={[
                                        {
                                            label: t('recipientRegistration.payer'),
                                            displayValue: quote.sponsorAddress,
                                            valueRole: 'address',
                                            type: 'info',
                                        },
                                        {
                                            label: t('recipientRegistration.fee'),
                                            amountRao: quote.feeRao,
                                            type: 'fee',
                                        },
                                        {
                                            label: t('recipientRegistration.reserve'),
                                            amountRao: quote.depositRao,
                                            type: 'deposit',
                                        },
                                    ]}
                                />
                                <AuthConfirm
                                    password={password}
                                    onPasswordChange={setPassword}
                                    onAuth={(auth) => void submit(auth)}
                                    loading={loading}
                                    submitLabel={t('recipientRegistration.confirm')}
                                    passkeyButtonLabel={t('recipientRegistration.confirm')}
                                />
                            </>
                        )}
                    </>
                )}
                {quote && quote.status !== 'registration_required' && (
                    <p class="sheet-text">{t('recipientRegistration.ready')}</p>
                )}
                {status?.phase === 'done' && (
                    <p class="sheet-text">
                        {status.message ? resolveTranslation(status.message) : t('recipientRegistration.finality')}
                    </p>
                )}
                {status?.phase === 'error' && <p class="sheet-text">{t('recipientRegistration.error')}</p>}
                <Button variant="secondary" disabled={busy} onClick={() => void prepare()}>
                    {t('recipientRegistration.refresh')}
                </Button>
                {showQrFlow && uosPayloadHex && operationId && (
                    <QrSigningFlow
                        uosPayloadHex={uosPayloadHex}
                        requestId={operationId}
                        onBack={cancelQr}
                        onCancel={cancelQr}
                        onRegeneratePayload={regeneratePayload}
                    />
                )}
                {payloadFetchError && (
                    <div class="u-flex-col u-gap-2">
                        <p class="sheet-text">{resolveTranslation(payloadFetchError)}</p>
                        <Button variant="secondary" onClick={retryFetchPayload}>
                            {t('common:tryAgain')}
                        </Button>
                        <Button variant="secondary" onClick={cancelQr}>
                            {t('qr.cancel')}
                        </Button>
                    </div>
                )}
                {!showQrFlow && !payloadFetchError && (
                    <TxProgressInline
                        txOperation={status}
                        onVerified={(next) => {
                            if (next.operationId === operationId && currentReceiptContext.current === receiptContext) {
                                setVerifiedStatus(next);
                                setError('');
                            }
                        }}
                    />
                )}
            </div>
            <ErrorSheet error={error} onClose={() => setError('')} />
        </BottomSheet>
    );
}
