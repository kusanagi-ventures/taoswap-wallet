/**
 * Popup screen: DevCustomExtrinsic.
 */
import { useState, useEffect, useMemo } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { walletState, activeAccount, selectAccount, requestPortfolioRefresh } from '../../lib/store';
import { sendMessage } from '../../lib/api';
import type { DecodedCallInfo } from '../../../shared/messages';
import { formatDecodedCall, formatAmount } from '../../lib/format';
import { TruncatedAddress } from '../../components/TruncatedAddress';
import { Header } from '../../components/Header';
import { Button, Identicon, AccountListItem, HighlightedJsonBlock, Textarea } from '../../components/ui';
import { AuthConfirm, type AuthResult } from '../../components/AuthConfirm';
import { TxProgressInline } from '../../components/TxProgressInline';
import { resolveTranslation } from '../../../i18n/resolve-translation';
import { QrSigningFlow } from '../../components/QrSigningFlow';
import { BalanceSpinner } from '../../components/BalanceSpinner';
import { FeeBreakdown } from '../../components/FeeBreakdown';
import { SweptRestCallout } from '../../components/SweptRestCallout';
import { BottomSheet } from '../../components/BottomSheet';
import { DeviceErrorSheet } from '../../components/DeviceErrorSheet';
import { ChevronDownIcon } from '../../components/icons';
import { useTxOperationStatus } from '../../lib/useTxOperationStatus';
import { useQrSigningFlow } from '../../lib/useQrSigningFlow';
import { useDeviceError } from '../../lib/useDeviceError';
import { pop } from '../../lib/navigate';
import { hasCapability } from '../../../domain/capabilities';
import { OperationResultScreen } from '../../components/OperationResultScreen';
import { buildSingleResult } from '../../lib/result-builders';
import { isDeviceSigner, isLedger, isQrSigner } from '../../../shared/types';
import {
    BUTTON_LABEL_SIGNING,
    BUTTON_LABEL_SIGN_LEDGER,
    BUTTON_LABEL_CONFIRM_VAULT,
    BUTTON_LABEL_SUBMITTING,
} from '../../../shared/tx-messages';
import { signerButtonIcon, signerButtonVariant } from '../../lib/signer-ui';
import { catchDebug, debug, errDetail } from '../../../shared/logger';
import { i18n } from '../../../i18n';
import { useTranslation } from '../../../i18n/useTranslation';
type Stage = 'form' | 'signing' | 'result';

export function DevCustomExtrinsic() {
    const { t } = useTranslation('settings');
    const state = walletState.value;

    const eligibleAccounts = useMemo(
        () => state.accounts.filter((a) => hasCapability(a, 'can_sign')),
        [state.accounts],
    );

    const [selectedAddress, setSelectedAddress] = useState(() => {
        const active = activeAccount.value;
        if (active && hasCapability(active, 'can_sign')) return active.address;
        return eligibleAccounts[0]?.address ?? '';
    });
    const selectedAccount = eligibleAccounts.find((a) => a.address === selectedAddress);
    const isLedgerAccount = selectedAccount ? isLedger(selectedAccount) : false;
    const isDeviceAccount = selectedAccount ? isDeviceSigner(selectedAccount) : false;

    const [callDataHex, setCallDataHex] = useState('');
    const [password, setPassword] = useState('');
    const [estimatedFee, setEstimatedFee] = useState<string | null>(null);
    const [decodedCall, setDecodedCall] = useState<DecodedCallInfo | null>(null);
    const [txHash, setTxHash] = useState<string | null>(null);
    const [blockHash, setBlockHash] = useState<string | null>(null);
    const { error, errorCode, setDeviceError, clearDeviceError } = useDeviceError();
    const [loading, setLoading] = useState(false);
    const [stage, setStage] = useState<Stage>('form');
    const [activeOperationId, setActiveOperationId] = useState<string | null>(null);
    const [showAccountPicker, setShowAccountPicker] = useState(false);
    const [signerBalance, setSignerBalance] = useState<number | null>(null);

    const { status: txOperation } = useTxOperationStatus({
        operationId: activeOperationId ?? undefined,
        enabled: Boolean(activeOperationId),
    });

    const isQrSignerFlag = useMemo(() => (selectedAccount ? isQrSigner(selectedAccount) : false), [selectedAccount]);
    const { showQrFlow, uosPayloadHex, dismissQrFlow, regeneratePayload } = useQrSigningFlow({
        operationId: activeOperationId,
        phase: txOperation?.phase,
        isQrSigner: isQrSignerFlag,
    });

    useEffect(() => {
        if (!txOperation || !activeOperationId) return;

        if (txOperation.phase === 'done') {
            if (txOperation.txHash) {
                setTxHash(txOperation.txHash);
                if (txOperation.blockHash) setBlockHash(txOperation.blockHash);
            }
            requestPortfolioRefresh(selectedAddress, { burst: true, force: true });
            setStage('result');
            setLoading(false);
            setActiveOperationId(null);
            return;
        }

        if (txOperation.phase === 'error') {
            const opError = txOperation.error || t('devExtrinsic.customExtrinsicFailed');
            setDeviceError(opError, isLedgerAccount);
            setLoading(false);
            setActiveOperationId(null);
        }
    }, [txOperation, activeOperationId, selectedAddress, isLedgerAccount]);

    useEffect(() => {
        if (!selectedAddress) {
            setSignerBalance(null);
            return;
        }
        let cancelled = false;
        void sendMessage('get_account_balances', { addresses: [selectedAddress] })
            .then((result) => {
                if (cancelled) return;
                const raw = result[selectedAddress];
                if (raw === null || raw === undefined) {
                    setSignerBalance(null);
                    return;
                }
                setSignerBalance(Number(BigInt(raw)) / 1_000_000_000);
            })
            .catch(
                catchDebug('[DevExtrinsic]', 'signer balance fetch failed', () => {
                    if (!cancelled) setSignerBalance(null);
                }),
            );
        return () => {
            cancelled = true;
        };
    }, [selectedAddress]);

    const hexError = useMemo(() => {
        if (!callDataHex) return null;
        if (!/^0x[0-9a-fA-F]*$/.test(callDataHex)) return t('devExtrinsic.hexInvalidFormat');
        if (callDataHex.length < 6) return t('devExtrinsic.hexTooShort');
        if (callDataHex.length % 2 !== 0) return t('devExtrinsic.hexOddLength');
        return null;
    }, [callDataHex]);

    const handleEstimateFee = async () => {
        if (!selectedAddress || !callDataHex || hexError) return;
        setLoading(true);
        clearDeviceError();
        setEstimatedFee(null);
        setDecodedCall(null);
        try {
            const result = await sendMessage('estimate_custom_extrinsic_fee', {
                fromAddress: selectedAddress,
                callDataHex,
            });
            setEstimatedFee(result.estimatedFeeRao);
            setDecodedCall(result.decodedCall ?? null);
        } catch (err) {
            debug('[DevExtrinsic]', 'estimate custom extrinsic fee failed', errDetail(err));
            setDeviceError(err, false);
        } finally {
            setLoading(false);
        }
    };

    const handleSubmit = async (auth?: AuthResult) => {
        if (!selectedAddress || !callDataHex) return;
        if (!isDeviceAccount && !password && !auth?.passkeyPrfOutput) {
            setDeviceError(t('devExtrinsic.passwordRequired'), false);
            return;
        }
        if (activeOperationId) return;

        setLoading(true);
        clearDeviceError();
        try {
            const result = await sendMessage('submit_custom_extrinsic', {
                fromAddress: selectedAddress,
                callDataHex,
                ...(isDeviceAccount
                    ? {}
                    : {
                          password: auth?.password ?? password,
                          passkeyPrfOutput: auth?.passkeyPrfOutput,
                      }),
            });
            setActiveOperationId(result.operationId);
            setStage('signing');
        } catch (err) {
            debug('[DevExtrinsic]', 'submit custom extrinsic failed', errDetail(err));
            setDeviceError(err, isLedgerAccount);
            setLoading(false);
        }
    };

    const handleReset = () => {
        setCallDataHex('');
        setPassword('');
        setEstimatedFee(null);
        setDecodedCall(null);
        setTxHash(null);
        clearDeviceError();
        setLoading(false);
        setStage('form');
        setActiveOperationId(null);
    };

    const submitLabel = loading
        ? txOperation?.phase === 'waiting_user'
            ? t('devExtrinsic.awaitingConfirmation')
            : txOperation?.phase === 'submitting' || txOperation?.phase === 'in_block'
              ? BUTTON_LABEL_SUBMITTING
              : isDeviceAccount
                ? isLedgerAccount
                    ? BUTTON_LABEL_SIGN_LEDGER
                    : BUTTON_LABEL_CONFIRM_VAULT
                : BUTTON_LABEL_SIGNING
        : isDeviceAccount
          ? isLedgerAccount
              ? t('devExtrinsic.signLedger')
              : t('devExtrinsic.signVault')
          : t('devExtrinsic.signSoftware');

    if (stage === 'result') {
        const network = { genesisHash: state.network.genesisHash, rpcEndpoint: state.network.rpcEndpoint };
        return (
            <OperationResultScreen
                txOperation={txOperation}
                {...buildSingleResult({
                    headerTitle: t('devExtrinsic.screenTitle'),
                    tone: 'success',
                    title: t('devExtrinsic.resultTitle'),
                    txHash: txHash || undefined,
                    blockHash: blockHash || undefined,
                    network,
                    primaryAction: {
                        label: i18n.t('common:operationResult.doneLabel'),
                        fullWidth: true,
                        variant: 'primary',
                        onClick: () => pop(),
                    },
                    secondaryActions: [
                        {
                            label: t('devExtrinsic.newExtrinsic'),
                            fullWidth: true,
                            variant: 'secondary',
                            onClick: handleReset,
                        },
                    ],
                })}
            />
        );
    }

    const sorted = [...eligibleAccounts].sort((a, b) => a.label.localeCompare(b.label));

    const accountPickerSheet = (
        <BottomSheet
            open={showAccountPicker}
            onClose={() => setShowAccountPicker(false)}
            title={t('devExtrinsic.selectSignerAccount')}
        >
            {sorted.length === 0 ? (
                <div class="u-p-4 u-text-center u-color-3 u-text-sm">{t('devExtrinsic.noEligibleAccounts')}</div>
            ) : (
                <div class="u-flex-col u-gap-2">
                    {sorted.map((acc) => (
                        <AccountListItem
                            key={acc.address}
                            account={acc}
                            proxyRelationships={state.proxyRelationships}
                            onClick={() => {
                                setSelectedAddress(acc.address);
                                selectAccount(acc.address);
                                setEstimatedFee(null);
                                clearDeviceError();
                                setShowAccountPicker(false);
                            }}
                            selected={acc.address === selectedAddress}
                        />
                    ))}
                </div>
            )}
        </BottomSheet>
    );

    return (
        <div class="screen-body">
            <Header title={t('devExtrinsic.screenTitle')} />
            <div class="screen-content">
                <div>
                    <label class="form-label">{t('devExtrinsic.signerAccount')}</label>
                    <div
                        role={eligibleAccounts.length > 1 ? 'button' : undefined}
                        tabIndex={eligibleAccounts.length > 1 ? 0 : undefined}
                        onClick={() => {
                            if (eligibleAccounts.length > 1) setShowAccountPicker(true);
                        }}
                        onKeyDown={(e) => {
                            if ((e.key === 'Enter' || e.key === ' ') && eligibleAccounts.length > 1) {
                                e.preventDefault();
                                setShowAccountPicker(true);
                            }
                        }}
                        class="card u-flex u-items-center u-gap-3"
                    >
                        {selectedAccount && <Identicon address={selectedAccount.address} size={32} />}
                        <div class="u-flex-1 u-min-w-0">
                            <div class="account-label truncate">
                                {selectedAccount?.label ?? t('devExtrinsic.selectAccountFallback')}
                            </div>
                            {selectedAccount && (
                                <TruncatedAddress address={selectedAccount.address} class="account-address" />
                            )}
                        </div>
                        <div class="font-medium u-color-2 u-text-sm u-nowrap u-flex u-items-center u-gap-1">
                            {selectedAccount &&
                                (signerBalance !== null ? (
                                    `${formatAmount(signerBalance)} TAO`
                                ) : (
                                    <>
                                        <BalanceSpinner /> TAO
                                    </>
                                ))}
                            {eligibleAccounts.length > 1 && <ChevronDownIcon size={16} color="var(--text-3)" />}
                        </div>
                    </div>
                </div>

                <Textarea
                    label={t('devExtrinsic.callData')}
                    value={callDataHex}
                    onInput={(e: Event) => {
                        setCallDataHex((e.target as HTMLTextAreaElement).value.trim());
                        setEstimatedFee(null);
                        setDecodedCall(null);
                    }}
                    placeholder={t('devExtrinsic.callDataPlaceholder')}
                    disabled={loading}
                    error={hexError ?? undefined}
                    rows={4}
                    autoSize={false}
                    textareaClass="u-role-address"
                    style={{ background: 'var(--bg-2)', padding: 'var(--sp-2)', fontSize: 'var(--fs-xs)' }}
                />

                <Button
                    fullWidth
                    variant="secondary"
                    onClick={handleEstimateFee}
                    disabled={!callDataHex || !!hexError || loading || !selectedAddress}
                >
                    {loading && !estimatedFee ? t('devExtrinsic.estimating') : t('devExtrinsic.estimateFee')}
                </Button>

                {estimatedFee && !decodedCall && (
                    <p class="u-color-3 u-text-sm">{t('devExtrinsic.decodeUnavailable')}</p>
                )}
                {decodedCall && (
                    <div>
                        <label class="form-label">{t('devExtrinsic.decodedExtrinsic')}</label>
                        <HighlightedJsonBlock json={JSON.stringify(formatDecodedCall(decodedCall), null, 2)} />
                    </div>
                )}

                {estimatedFee && (
                    <FeeBreakdown
                        items={[
                            { label: t('devExtrinsic.estimatedFee'), amountRao: estimatedFee, type: 'fee' as const },
                        ]}
                    />
                )}
                {estimatedFee && <SweptRestCallout sale={{ address: selectedAddress, callDataHex }} />}

                {estimatedFee && !isDeviceAccount && (
                    <AuthConfirm
                        onAuth={(auth) => void handleSubmit(auth)}
                        password={password}
                        onPasswordChange={(v) => {
                            setPassword(v);
                            clearDeviceError();
                        }}
                        loading={loading}
                        placeholder={t('devExtrinsic.passwordPlaceholder')}
                        autoFocus
                    />
                )}

                {!showQrFlow && <TxProgressInline txOperation={txOperation ?? null} />}

                {showQrFlow && uosPayloadHex && activeOperationId && (
                    <QrSigningFlow
                        uosPayloadHex={uosPayloadHex}
                        requestId={activeOperationId}
                        onBack={() => {
                            dismissQrFlow();
                            clearDeviceError();
                            setLoading(false);
                            setActiveOperationId(null);
                        }}
                        onRegeneratePayload={regeneratePayload}
                        onCancel={() => {
                            dismissQrFlow();
                            clearDeviceError();
                            setLoading(false);
                            setActiveOperationId(null);
                        }}
                    />
                )}
            </div>

            {estimatedFee && !showQrFlow && (
                <div class="screen-footer u-flex-col u-gap-2">
                    <Button
                        fullWidth
                        variant={selectedAccount ? signerButtonVariant(selectedAccount) : 'primary'}
                        onClick={() => void handleSubmit()}
                        disabled={loading || (!isDeviceAccount && !password)}
                    >
                        {signerButtonIcon(selectedAccount)}
                        {resolveTranslation(submitLabel)}
                    </Button>
                </div>
            )}

            <DeviceErrorSheet
                txOperation={txOperation}
                error={error}
                errorCode={errorCode}
                fallbackTitle={t('devExtrinsic.failedTitle')}
                retryLabel={t('devExtrinsic.tryAgain')}
                dismissLabel={t('common:back')}
                isDevice={isDeviceAccount}
                isLedger={isLedgerAccount}
                onRetry={() => clearDeviceError()}
                onDismiss={() => {
                    clearDeviceError();
                    pop();
                }}
            />

            {createPortal(accountPickerSheet, document.body)}
        </div>
    );
}
