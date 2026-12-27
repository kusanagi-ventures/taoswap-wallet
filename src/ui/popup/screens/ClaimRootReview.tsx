/**
 * Popup screen: ClaimRootReview, one validator's claim from its review to its result.
 */
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { requestPortfolioRefresh, walletState } from '../../lib/store';
import { sendMessage } from '../../lib/api';
import { buildStakeResultProps } from '../../lib/result-builders';
import { claimCost, claimNotes, claimVerdict } from '../../lib/root-claim';
import { errorName } from '../../lib/error-message';
import { formatAmount, truncateMiddle } from '../../lib/format';
import { multisigReserveItems } from '../../lib/multisig-reserve-items';
import { signerButtonIcon, signerButtonVariant } from '../../lib/signer-ui';
import { useDeviceError } from '../../lib/useDeviceError';
import { useQrSigningFlow } from '../../lib/useQrSigningFlow';
import { useTxOperationStatus } from '../../lib/useTxOperationStatus';
import { AccountSummaryCard } from '../../components/AccountSummaryCard';
import { AuthConfirm, type AuthResult } from '../../components/AuthConfirm';
import { BottomSheet } from '../../components/BottomSheet';
import { DeviceErrorSheet } from '../../components/DeviceErrorSheet';
import { FeeBreakdown } from '../../components/FeeBreakdown';
import { Header } from '../../components/Header';
import { InfoCircleIcon } from '../../components/icons';
import { OperationDetailsSheet } from '../../components/OperationDetailsSheet';
import { OperationResultScreen } from '../../components/OperationResultScreen';
import { QrSigningFlow } from '../../components/QrSigningFlow';
import { TruncatedAddress } from '../../components/TruncatedAddress';
import { TxProgressInline } from '../../components/TxProgressInline';
import { WarningCallout } from '../../components/WarningCallout';
import { Button, CopyButton, Identicon, Tooltip } from '../../components/ui';
import { StakingProxyRouteRow } from './stake/StakingProxyRouteRow';
import { resolveProxyNetworkFeePayerAddress } from '../../../domain/proxy-network-fee-payer';
import type { StakingProxyRoute } from '../../../domain/staking-proxy-routes';
import { formatCallLabel } from '../../../shared/call-labels';
import { RAO_PER_TAO, ROOT_SUBNET } from '../../../shared/constants';
import { debug, errDetail } from '../../../shared/logger';
import type { EstimateStakeFeeResult } from '../../../shared/messages';
import { formatDelayedProxyConfirmWarning } from '../../../shared/proxy-timelock';
import { BUTTON_LABEL_CONFIRM_VAULT, BUTTON_LABEL_SIGN_LEDGER } from '../../../shared/tx-messages';
import {
    isDev,
    isDeviceSigner,
    isLedger,
    isQrSigner,
    type RootClaim,
    type VaultAccountPublicInfo,
} from '../../../shared/types';
import { raoToTaoString } from '../../../shared/utils';
import { resolveTranslation } from '../../../i18n/resolve-translation';
import { useTranslation } from '../../../i18n/useTranslation';

interface ClaimRootReviewProps {
    account: VaultAccountPublicInfo;
    claim: RootClaim;
    /** The proxies that can sign it, the best first. Empty when the account signs by itself. */
    routes: StakingProxyRoute[];
    onClose: (claimed: boolean) => void;
}

export function ClaimRootReview({ account, claim, routes, onClose }: ClaimRootReviewProps) {
    const { t } = useTranslation('staking');
    const state = walletState.value;
    const [routeId, setRouteId] = useState(routes[0]?.id);
    const [signedRoute, setSignedRoute] = useState<StakingProxyRoute>();
    const [picking, setPicking] = useState(false);
    const [fee, setFee] = useState<EstimateStakeFeeResult | null>(null);
    const [feeFailed, setFeeFailed] = useState(false);
    const [freeRao, setFreeRao] = useState<string | null>(null);
    const [showDetails, setShowDetails] = useState(false);
    const [password, setPassword] = useState('');
    const [loading, setLoading] = useState(false);
    const [operationId, setOperationId] = useState<string | null>(null);
    const [outdated, setOutdated] = useState(false);
    const submitting = useRef(false);
    const reviewedGenesis = useRef(state.network.genesisHash);

    // As the wallet knows it now, until it is signed with: what follows is then of that one.
    const route = signedRoute ?? routes.find(({ id }) => id === routeId) ?? routes[0];
    const signerAddress = route?.executionSignerAddress ?? account.address;
    const signer = state.accounts.find(({ address }) => address === signerAddress) ?? account;
    const payer = resolveProxyNetworkFeePayerAddress({
        viaProxy: route !== undefined,
        proxyDelay: route?.delay ?? 0,
        realPaysFee: route?.realPaysFee ?? false,
        stakingAccountAddress: account.address,
        executionSignerAddress: signerAddress,
    });
    const skipAuth = isDeviceSigner(signer) || isDev(signer);

    const { error: deviceError, errorCode, setDeviceError, clearDeviceError } = useDeviceError();
    const { status: txOperation } = useTxOperationStatus({
        operationId: operationId ?? undefined,
        enabled: !!operationId,
    });
    const { showQrFlow, uosPayloadHex, dismissQrFlow, regeneratePayload } = useQrSigningFlow({
        operationId,
        phase: txOperation?.phase,
        isQrSigner: isQrSigner(signer),
    });

    const release = useCallback(() => {
        setLoading(false);
        submitting.current = false;
        setOperationId(null);
        setSignedRoute(undefined);
    }, []);

    useEffect(() => {
        let cancelled = false;
        setFee(null);
        setFeeFailed(false);
        setFreeRao(null);
        sendMessage('estimate_claim_root_fee', {
            fromAddress: signerAddress,
            selectedExecutionRouteId: route?.id,
            hotkey: claim.hotkey,
        })
            .then((result) => {
                if (!cancelled) setFee(result);
            })
            .catch((err) => {
                debug('[claim-root]', 'fee estimate failed', errDetail(err));
                if (!cancelled) setFeeFailed(true);
            });
        sendMessage('get_account_balances', { addresses: [payer] })
            .then((balances) => {
                if (!cancelled) setFreeRao(balances[payer] ?? null);
            })
            .catch((err) => debug('[claim-root]', 'balance read failed', errDetail(err)));
        return () => {
            cancelled = true;
        };
    }, [claim.hotkey, payer, route?.id, signerAddress]);

    useEffect(() => {
        if (!operationId || !txOperation) return;
        if (txOperation.phase === 'done') {
            requestPortfolioRefresh(account.address, { burst: true, force: true });
            setLoading(false);
        } else if (txOperation.phase === 'error') {
            setDeviceError(txOperation.error || 'staking:claim.failed', isLedger(signer));
            release();
        }
    }, [txOperation, operationId]);

    const neededRao = fee && BigInt(fee.estimatedFeeRao) + BigInt(fee.announcementDepositRao ?? '0');
    const lacksFree = neededRao !== null && freeRao !== null && BigInt(freeRao) < neededRao;
    const blocked = !fee || lacksFree;

    const submit = async (auth?: AuthResult) => {
        if (blocked || operationId || submitting.current) return;
        if (!skipAuth && !password && !auth?.passkeyPrfOutput) {
            setDeviceError('staking:error.passwordRequired', false);
            return;
        }
        submitting.current = true;
        setLoading(true);
        setSignedRoute(route);
        setPicking(false);
        clearDeviceError();
        try {
            const started = await sendMessage('start_claim_root', {
                fromAddress: signerAddress,
                selectedExecutionRouteId: route?.id,
                hotkey: claim.hotkey,
                reviewedRao: claim.claimableRao,
                genesisHash: reviewedGenesis.current,
                ...(skipAuth ? {} : { password: auth?.password ?? password, passkeyPrfOutput: auth?.passkeyPrfOutput }),
            });
            setOperationId(started.operationId);
        } catch (err) {
            debug('[claim-root]', 'submit failed', errDetail(err));
            setOutdated(/^staking:claim\.(fell|nothing)$/.test(errorName(err) ?? ''));
            setDeviceError(err, isLedger(signer));
            release();
        }
    };

    if (operationId && txOperation?.phase === 'done') {
        return (
            <OperationResultScreen
                txOperation={txOperation}
                {...buildStakeResultProps({
                    headerTitle: t('home:tokenRewards'),
                    viaMevShield: false,
                    viaProxy: route !== undefined,
                    proxyDelay: route?.delay ?? 0,
                    blockTimeSeconds: state.blockTimeSeconds,
                    txHash: txOperation.txHash,
                    blockHash: txOperation.blockHash,
                    network: state.network,
                    announceTitle: t('claim.announced'),
                    successTitle: t('claim.done'),
                    doneLabel: t('common:done'),
                    onBack: () => onClose(true),
                    onDone: () => onClose(true),
                })}
            />
        );
    }

    const warnings = [
        ...(claimVerdict(claim, fee && claimCost(fee)) === 'costsMore' ? [t('claim.costsMore')] : []),
        ...(route && route.delay > 0
            ? [formatDelayedProxyConfirmWarning(route.delay, state.blockTimeSeconds, 'staking')]
            : []),
    ];
    const payerLabel = state.accounts.find(({ address }) => address === payer)?.label;
    const submitLabel = !loading
        ? t('claim.action')
        : txOperation?.phase === 'waiting_user'
          ? isLedger(signer)
              ? BUTTON_LABEL_SIGN_LEDGER
              : BUTTON_LABEL_CONFIRM_VAULT
          : txOperation?.phase === 'submitting' || txOperation?.phase === 'in_block'
            ? t('common:submitting')
            : t('common:signing');
    const canPick = routes.length > 1 && !loading;
    const back = () => {
        if (!loading) onClose(false);
    };

    return (
        <div class="screen-body">
            <Header
                title={t('home:tokenRewards')}
                showBack={loading ? false : undefined}
                onBack={back}
                right={
                    <Tooltip text={t('common:operationDetails.title')} position="bottom">
                        <button
                            type="button"
                            class="u-btn-icon"
                            aria-label={t('common:operationDetails.title')}
                            onClick={() => setShowDetails(true)}
                        >
                            <InfoCircleIcon size={20} color="var(--text-3)" strokeWidth={2} />
                        </button>
                    </Tooltip>
                }
            />
            <div class="screen-content u-flex-col u-gap-3">
                <div class="u-flex-col u-gap-1">
                    <div class="form-label">{t('form.validatorConfirmLabel')}</div>
                    <div class="confirm-info-card u-flex u-items-center u-gap-3">
                        <Identicon address={claim.hotkey} size={24} />
                        <div class="u-flex-1 u-min-w-0">
                            <div class="u-text-sm u-role-medium u-truncate">
                                {claim.name || truncateMiddle(claim.hotkey, 8, 6)}
                            </div>
                            {claim.name && (
                                <TruncatedAddress address={claim.hotkey} class="u-role-address u-text-xs u-color-3" />
                            )}
                        </div>
                        <CopyButton text={claim.hotkey} ariaLabel={t('common:copyValidatorAddress')} size="sm" />
                    </div>
                </div>

                <div class="u-flex-col u-gap-1">
                    <div class="form-label">{t('claim.added')}</div>
                    <div class="confirm-info-card">
                        <span class="u-text-base u-role-amount">
                            ≈ {formatAmount(Number(claim.claimableRao) / Number(RAO_PER_TAO), 4)}{' '}
                            {ROOT_SUBNET.tokenName}
                        </span>
                    </div>
                    {claimNotes(claim).map((note) => (
                        <div key={note} class="u-text-xs u-color-3">
                            {note}
                        </div>
                    ))}
                </div>

                {route && (
                    <div>
                        <div class="form-label">{t('common:execution.signingAsLabel')}</div>
                        <AccountSummaryCard
                            address={signer.address}
                            label={signer.label}
                            onClick={canPick ? () => setPicking(true) : undefined}
                            showChevron={canPick}
                        />
                    </div>
                )}

                {warnings.length > 0 && <WarningCallout messages={warnings} />}

                <FeeBreakdown
                    items={
                        fee
                            ? [
                                  {
                                      label: t('lock:feeLabel'),
                                      amountRao: fee.estimatedFeeRao,
                                      type: 'fee',
                                      paidBy: route ? { address: payer, label: payerLabel } : undefined,
                                  },
                                  ...multisigReserveItems({ announcementDepositRao: fee.announcementDepositRao }),
                                  ...(fee.executionFeeRao
                                      ? [
                                            {
                                                label: t('claim.executionFee'),
                                                amountRao: fee.executionFeeRao,
                                                type: 'fee' as const,
                                            },
                                        ]
                                      : []),
                              ]
                            : []
                    }
                    loading={!fee && !feeFailed}
                />
                {(feeFailed || lacksFree) && (
                    <div class="u-text-sm u-color-danger">
                        {feeFailed
                            ? t('error.feeEstimationFailed')
                            : t('claim.needsFree', { amount: raoToTaoString(neededRao!) })}
                    </div>
                )}

                {!skipAuth && (
                    <AuthConfirm
                        onAuth={(auth) => void submit(auth)}
                        password={password}
                        onPasswordChange={setPassword}
                        loading={loading}
                        disabled={blocked}
                    />
                )}

                {!showQrFlow && <TxProgressInline txOperation={txOperation ?? null} />}

                {showQrFlow && uosPayloadHex && operationId && (
                    <QrSigningFlow
                        uosPayloadHex={uosPayloadHex}
                        requestId={operationId}
                        onCancel={() => {
                            dismissQrFlow();
                            clearDeviceError();
                            release();
                        }}
                        onBack={() => {
                            dismissQrFlow();
                            clearDeviceError();
                            release();
                            onClose(false);
                        }}
                        onRegeneratePayload={regeneratePayload}
                    />
                )}
            </div>

            {!showQrFlow && (
                <div class="screen-footer u-flex-col u-gap-2">
                    <Button
                        fullWidth
                        variant={signerButtonVariant(signer)}
                        onClick={() => void submit()}
                        disabled={loading || blocked || (!skipAuth && !password)}
                    >
                        {signerButtonIcon(signer)}
                        {resolveTranslation(submitLabel)}
                    </Button>
                    <Button fullWidth variant="secondary" onClick={back} disabled={loading}>
                        {t('common:back')}
                    </Button>
                </div>
            )}

            <BottomSheet
                open={picking}
                onClose={() => setPicking(false)}
                title={t('common:execution.selectDelegateSheetTitle')}
            >
                <div class="u-flex-col u-gap-2">
                    {routes.map((candidate) => (
                        <StakingProxyRouteRow
                            key={candidate.id}
                            route={candidate}
                            selected={candidate.id === route?.id}
                            onSelect={() => {
                                setRouteId(candidate.id);
                                setPassword('');
                                setPicking(false);
                            }}
                        />
                    ))}
                </div>
            </BottomSheet>

            <DeviceErrorSheet
                txOperation={txOperation}
                error={deviceError}
                errorCode={errorCode}
                fallbackTitle={t('claim.failed')}
                isDevice={isDeviceSigner(signer)}
                isLedger={isLedger(signer)}
                // Only the list reads what the claim pays now.
                dismissOnly={outdated}
                dismissLabel={outdated ? t('common:back') : undefined}
                onRetry={clearDeviceError}
                onDismiss={() => {
                    clearDeviceError();
                    onClose(false);
                }}
            />

            <OperationDetailsSheet
                open={showDetails}
                onClose={() => setShowDetails(false)}
                title={t('common:operationDetails.title')}
                rows={[{ label: t('details.hotkey'), value: claim.hotkey, mono: true }]}
                jsonData={fee?.callJson ?? {}}
                operationLabel={formatCallLabel('subtensorModule.claimRootWithHotkey')}
                proxyBadge={route && { proxyType: route.proxyType, delay: route.delay }}
            />
        </div>
    );
}
