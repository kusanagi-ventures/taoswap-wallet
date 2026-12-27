/**
 * Root React tree for the approval.
 */
import { useEffect, useState } from 'preact/hooks';
import type { ApprovalRequestRecord, PopupState, SignPayloadRequestData, SignRawRequestData } from '../../shared/types';
import { APPROVAL_KIND, isWatchOnly } from '../../shared/types';
import { findAccountByAddress } from '../../shared/identity';
import { APPROVAL_PROXY_PLAN_POLL_MIN_MS, APPROVAL_PROXY_PLAN_POLL_MS, MS_PER_SECOND } from '../../shared/constants';
import { APPROVAL_ERROR_MESSAGES } from '../../shared/tx-messages';
import { sendMessage } from '../lib/api';
import { updateState } from '../lib/store';
import { resolveUiErrorMessage } from '../lib/error-message';
import { catchDebug, debug, errDetail, isVerboseLoggingEnabled, setVerbose } from '../../shared/logger';
import { useActivityHeartbeat } from '../lib/useActivityHeartbeat';
import { subscribeToStateUpdates } from '../lib/state-subscription';
import { Button } from '../components/ui';
import { CheckIcon, ClockIcon, CrossIcon, WarningTriangleIcon } from '../components/icons';
import { useTranslation } from '../../i18n/useTranslation';
import { RequestOrigin } from './components/RequestOrigin';

import { ConnectRequest } from './screens/ConnectRequest';
import { SignRequest } from './screens/SignRequest';

function TerminalApproval({
    request,
    networkName,
    state,
    onClose,
}: {
    request: ApprovalRequestRecord;
    networkName: string;
    state: 'expired' | 'approved' | 'rejected' | 'error';
    onClose: () => void;
}) {
    const { t } = useTranslation('approval');
    const content =
        state === 'expired'
            ? { title: t('terminal.requestExpired'), message: t('terminal.requestExpiredMessage'), tone: 'warning' }
            : state === 'approved'
              ? { title: t('terminal.alreadyApproved'), message: t('terminal.alreadyApprovedMessage'), tone: 'success' }
              : state === 'rejected'
                ? {
                      title: t('terminal.alreadyRejected'),
                      message: t('terminal.alreadyRejectedMessage'),
                      tone: 'danger',
                  }
                : {
                      title: t('terminal.requestFailed'),
                      message:
                          request.error === APPROVAL_ERROR_MESSAGES.regularProxyRelationshipUnavailable
                              ? t('terminal.requestFailedMessage')
                              : request.error
                                ? resolveUiErrorMessage(request.error)
                                : t('terminal.requestFailedMessage'),
                      tone: 'danger',
                  };

    return (
        <div class="app-shell">
            <div class="approval-shell-content">
                <RequestOrigin origin={request.origin} networkName={networkName}>
                    <span class={`badge badge--${content.tone}`}>{t(`terminal.${state}`)}</span>
                </RequestOrigin>
                <div class="approval-state">
                    <div class={`post-sign-icon approval-state__icon approval-state__icon--${content.tone}`}>
                        {state === 'expired' ? (
                            <ClockIcon size={24} color="var(--warning)" />
                        ) : state === 'approved' ? (
                            <CheckIcon size={24} color="var(--success)" />
                        ) : (
                            <CrossIcon size={24} color="var(--danger)" />
                        )}
                    </div>
                    <h2 class="u-text-lg u-role-primary">{content.title}</h2>
                    <p class="u-text-sm u-color-3 u-lh-relaxed">{content.message}</p>
                </div>
                <div class="approval-footer">
                    <Button variant="secondary" fullWidth onClick={onClose}>
                        {t('common:close')}
                    </Button>
                </div>
            </div>
        </div>
    );
}

export function ApprovalApp() {
    useActivityHeartbeat();
    const { t } = useTranslation('approval');
    const [request, setRequest] = useState<ApprovalRequestRecord | null>(null);
    const [popupState, setPopupState] = useState<PopupState | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [expired, setExpired] = useState(false);

    const requestId = new URLSearchParams(window.location.search).get('requestId');

    // The store too: a signing action carries the network it reads there.
    const showState = (state: PopupState) => {
        updateState(state);
        setPopupState(state);
    };

    useEffect(() => {
        if (!requestId) {
            setError('No request ID provided.');
            return;
        }

        (async () => {
            try {
                const [req, state] = await Promise.all([
                    sendMessage('get_request', { requestId }),
                    sendMessage('get_state'),
                ]);
                setRequest(req);
                showState(state);
            } catch (err) {
                debug('[approval]', 'get_request or get_state failed', errDetail(err));
                setError((err as Error).message);
            }
        })();
    }, [requestId]);

    useEffect(() => {
        if (!requestId || !request) return;
        // Poll for as long as the request is undecided. A signing plan is not a final answer: the
        // controller can rotate on chain, and the account that unblocks it can be imported while
        // this window is open, so a plan computed once would leave the window showing a stale one.
        if (request.kind !== APPROVAL_KIND.sign_payload || request.status !== 'pending' || expired) {
            return;
        }

        // One block is the fastest anything the window watches for can change, so that is the
        // cadence: a shorter one only repeats the same answer. Clamped at both ends — a dev chain's
        // sub-second blocks would turn it into a hammer, a slow chain into a screen that never moves.
        const blockMs = (popupState?.blockTimeSeconds ?? 0) * MS_PER_SECOND;
        const pollIntervalMs =
            blockMs > 0
                ? Math.min(Math.max(blockMs, APPROVAL_PROXY_PLAN_POLL_MIN_MS), APPROVAL_PROXY_PLAN_POLL_MS)
                : APPROVAL_PROXY_PLAN_POLL_MS;
        const poll = () =>
            void sendMessage('get_request', { requestId })
                .then((req) =>
                    // Keep the previous object when nothing moved: the backend stamps `updatedAt`
                    // only on a real change, and handing back a fresh object on every tick would
                    // re-render the wizard out from under whatever the user is doing.
                    setRequest((previous) =>
                        previous && previous.updatedAt === req.updatedAt && previous.status === req.status
                            ? previous
                            : req,
                    ),
                )
                .catch((err) => debug('[approval]', 'proxyPlan poll get_request failed', errDetail(err)));
        // A request for another network is read only once the wallet has joined it.
        if (request.callDecodeStatus === undefined) poll();
        const timer = setInterval(poll, pollIntervalMs);

        return () => clearInterval(timer);
    }, [
        requestId,
        request?.id,
        request?.kind,
        request?.status,
        expired,
        popupState?.blockTimeSeconds,
        popupState?.network?.genesisHash,
    ]);

    useEffect(() => {
        if (!popupState) {
            setVerbose(false);
            return;
        }
        setVerbose(isVerboseLoggingEnabled(popupState));
    }, [popupState?.developerMode, popupState?.verboseLogging]);

    useEffect(() => subscribeToStateUpdates(showState), []);

    const handleDone = () => {
        window.close();
    };

    useEffect(() => {
        if (!request?.expiresAt) return;
        const remaining = request.expiresAt - Date.now();
        if (remaining <= 0) {
            setExpired(true);
            return;
        }
        setExpired(false);
        const timer = setTimeout(() => setExpired(true), remaining);
        return () => clearTimeout(timer);
    }, [request?.expiresAt]);

    if (error) {
        return (
            <div class="app-shell">
                <div class="approval-shell-content">
                    <div class="approval-state">
                        <div class="post-sign-icon u-bg-danger-soft">
                            <WarningTriangleIcon size={24} color="var(--danger)" />
                        </div>
                        <h2 class="u-text-lg u-role-primary">{t('errorLoadTitle')}</h2>
                        <p class="u-text-sm u-color-3 u-lh-relaxed">{error}</p>
                    </div>
                    <div class="approval-footer u-flex u-items-center u-gap-3">
                        <Button variant="secondary" fullWidth onClick={() => window.close()}>
                            {t('common:close')}
                        </Button>
                        <Button variant="primary" fullWidth onClick={() => window.location.reload()}>
                            {t('retry')}
                        </Button>
                    </div>
                </div>
            </div>
        );
    }

    if (!request || !popupState) {
        return (
            <div class="app-shell">
                <div class="approval-shell-content approval-loading" aria-busy="true" aria-label={t('loadingRequest')}>
                    <div class="approval-origin">
                        <div class="approval-skeleton approval-skeleton--favicon" />
                        <div class="approval-origin__identity">
                            <div class="approval-skeleton approval-skeleton--line" />
                            <div class="approval-skeleton approval-skeleton--line-short" />
                        </div>
                        <div class="approval-skeleton approval-skeleton--badge" />
                    </div>
                    <div class="approval-loading__body">
                        <div class="approval-skeleton approval-skeleton--title" />
                        <div class="approval-skeleton approval-skeleton--card" />
                        <div class="approval-skeleton approval-skeleton--card" />
                    </div>
                    <div class="approval-footer u-flex u-items-center u-gap-3">
                        <div class="approval-skeleton approval-skeleton--button" />
                        <div class="approval-skeleton approval-skeleton--button" />
                    </div>
                </div>
            </div>
        );
    }

    if (request.status !== 'pending') {
        return (
            <TerminalApproval
                request={request}
                networkName={popupState.network.name}
                state={request.status}
                onClose={handleDone}
            />
        );
    }

    if (expired) {
        return (
            <TerminalApproval
                request={request}
                networkName={popupState.network.name}
                state="expired"
                onClose={handleDone}
            />
        );
    }

    const isSignPayload = request.kind === APPROVAL_KIND.sign_payload;
    const dAppGenesisHash = isSignPayload ? (request.data as SignPayloadRequestData).request.genesisHash : null;
    const isNetworkMismatch = !!dAppGenesisHash && dAppGenesisHash !== popupState.network.genesisHash;

    const isSignRequest = request.kind === APPROVAL_KIND.sign_payload || request.kind === APPROVAL_KIND.sign_raw;
    const signAddress = isSignRequest
        ? request.kind === APPROVAL_KIND.sign_raw
            ? (request.data as SignRawRequestData).request.address
            : (request.data as SignPayloadRequestData).request.address
        : null;
    const signAccount = signAddress != null ? findAccountByAddress(popupState.accounts, signAddress) : undefined;
    const isWatchOnlySign = isSignRequest && signAccount != null && isWatchOnly(signAccount);

    if (isNetworkMismatch) {
        return (
            <div class="app-shell">
                <div class="approval-shell-content">
                    <RequestOrigin origin={request.origin} networkName={popupState.network.name}>
                        <span class="badge badge--warning">{t('mismatch')}</span>
                    </RequestOrigin>
                    <div class="approval-state">
                        <div class="post-sign-icon u-bg-danger-soft">
                            <WarningTriangleIcon size={24} color="var(--danger)" />
                        </div>
                        <h2 class="u-text-lg u-role-primary">{t('sign.networkMismatchTitle')}</h2>
                        <p class="u-text-sm u-color-3 u-lh-relaxed">
                            {t('networkMismatchBody', { origin: request.origin, network: popupState.network.name })}
                        </p>
                        <p class="u-text-sm u-color-3 u-lh-relaxed">{t('networkMismatchHint')}</p>
                    </div>
                    <div class="approval-footer u-flex u-items-center u-gap-3">
                        <Button
                            variant="secondary"
                            fullWidth
                            onClick={() => {
                                void sendMessage('reject_request', { requestId: request.id }).catch(
                                    catchDebug('[approval]', 'reject_request (network mismatch)'),
                                );
                                handleDone();
                            }}
                        >
                            {t('sign.reject')}
                        </Button>
                        <Button variant="primary" fullWidth disabled>
                            {t('sign.approve')}
                        </Button>
                    </div>
                </div>
            </div>
        );
    }

    if (isWatchOnlySign) {
        return (
            <div class="app-shell">
                <div class="approval-shell-content">
                    <RequestOrigin origin={request.origin} networkName={popupState.network.name}>
                        <span class="badge badge--warning">{t('watchOnly')}</span>
                    </RequestOrigin>
                    <div class="approval-state">
                        <div class="post-sign-icon u-bg-danger-soft">
                            <WarningTriangleIcon size={24} color="var(--danger)" />
                        </div>
                        <h2 class="u-text-lg u-role-primary">{t('sign.watchOnlyTitle')}</h2>
                        <p class="u-text-sm u-color-3 u-lh-relaxed">
                            {t('sign.watchOnlyBody', { origin: request.origin })}
                        </p>
                        <p class="u-text-sm u-color-3 u-lh-relaxed">{t('sign.watchOnlyHint')}</p>
                    </div>
                    <div class="approval-footer u-flex u-items-center u-gap-3">
                        <Button
                            variant="secondary"
                            fullWidth
                            onClick={() => {
                                void sendMessage('reject_request', { requestId: request.id }).catch(
                                    catchDebug('[approval]', 'reject_request (watch-only)'),
                                );
                                handleDone();
                            }}
                        >
                            {t('sign.reject')}
                        </Button>
                        <Button variant="primary" fullWidth disabled>
                            {t('sign.approve')}
                        </Button>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div class="app-shell">
            <div class="approval-shell-content">
                {request.kind === APPROVAL_KIND.connect ? (
                    <ConnectRequest
                        request={request}
                        accounts={popupState.accounts}
                        proxyRelationships={popupState.proxyRelationships ?? []}
                        isLocked={popupState.isLocked}
                        networkName={popupState.network.name}
                        developerMode={popupState.developerMode}
                        onState={showState}
                        onDone={handleDone}
                    />
                ) : (
                    <SignRequest
                        request={request}
                        accounts={popupState.accounts}
                        proxyRelationships={popupState.proxyRelationships ?? []}
                        autoLockMinutes={popupState.autoLockMinutes}
                        isLocked={popupState.isLocked}
                        passwordRememberedAt={popupState.passwordRememberedAt}
                        networkName={popupState.network.name}
                        blockTimeSeconds={popupState.blockTimeSeconds}
                        genesisHash={popupState.network.genesisHash}
                        rpcEndpoint={popupState.network.rpcEndpoint}
                        onDone={handleDone}
                    />
                )}
            </div>
        </div>
    );
}
