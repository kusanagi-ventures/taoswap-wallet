/**
 * Popup screen: ConnectRequest.
 */
import { useState } from 'preact/hooks';
import type {
    ApprovalRequestRecord,
    ConnectRequestData,
    ProxyRelationship,
    VaultAccountPublicInfo,
} from '../../../shared/types';
import { hasCapability } from '../../../domain/capabilities';

import { sendMessage } from '../../lib/api';
import { useTranslation } from '../../../i18n/useTranslation';
import { i18n } from '../../../i18n/index';
import { ErrorSheet } from '../../components/ErrorSheet';
import { Badge, Button, AccountListItem, Tooltip } from '../../components/ui';
import { AuthConfirm, type AuthResult } from '../../components/AuthConfirm';
import { debug, errDetail } from '../../../shared/logger';
import { RequestOrigin } from '../components/RequestOrigin';
import { resolveUiErrorMessage } from '../../lib/error-message';

interface ConnectRequestProps {
    request: ApprovalRequestRecord;
    accounts: VaultAccountPublicInfo[];
    proxyRelationships: ProxyRelationship[];
    isLocked: boolean;
    networkName: string;
    developerMode: boolean;
    onDone: () => void;
}

const EMPTY_CONNECTED_ADDRESSES: string[] = [];
const EMPTY_PROXY_RELATIONSHIPS: ProxyRelationship[] = [];

function getOriginRisk(origin: string): { label: string; variant: 'accent' | 'warning'; tooltip: string } | null {
    try {
        const url = new URL(origin);
        if (
            url.hostname === 'localhost' ||
            url.hostname === '127.0.0.1' ||
            url.hostname === '::1' ||
            url.hostname.endsWith('.localhost')
        ) {
            return {
                label: i18n.t('approval:connect.riskDevelopment'),
                variant: 'accent',
                tooltip: i18n.t('approval:connect.riskTooltipDevelopment'),
            };
        }
        if (url.protocol === 'http:') {
            return {
                label: i18n.t('approval:connect.riskUnencrypted'),
                variant: 'warning',
                tooltip: i18n.t('approval:connect.riskTooltipUnencrypted'),
            };
        }
        return null;
    } catch (err) {
        debug('[ConnectRequest]', 'parse origin for risk', errDetail(err));
        return null;
    }
}

export function ConnectRequest({
    request,
    accounts: initialAccounts,
    proxyRelationships: initialProxyRelationships,
    isLocked: initialLocked,
    networkName,
    developerMode,
    onDone,
}: ConnectRequestProps) {
    const { t } = useTranslation('approval');
    const connectData = request.data as ConnectRequestData;
    const [selectedAddresses, setSelectedAddresses] = useState<Set<string>>(
        new Set(connectData.connectedAddresses ?? EMPTY_CONNECTED_ADDRESSES),
    );
    const [password, setPassword] = useState('');
    const [loading, setLoading] = useState(false);
    const [locked, setLocked] = useState(initialLocked);
    const [accounts, setAccounts] = useState(initialAccounts);
    const [proxyRelationships, setProxyRelationships] = useState(initialProxyRelationships);

    const appName = connectData.appName?.trim() || null;

    const [error, setError] = useState('');
    const [unlockError, setUnlockError] = useState('');
    const risk = getOriginRisk(request.origin);

    const toggleAddress = (addr: string) => {
        const next = new Set(selectedAddresses);
        if (next.has(addr)) next.delete(addr);
        else next.add(addr);
        setSelectedAddresses(next);
    };

    const handleAuthUnlock = async (auth: AuthResult) => {
        setLoading(true);
        setUnlockError('');
        try {
            if (auth.passkeyPrfOutput) {
                await sendMessage('unlock_passkey', { prfOutput: auth.passkeyPrfOutput });
            } else if (auth.password) {
                await sendMessage('unlock', { password: auth.password });
            }
        } catch (err) {
            debug('[ConnectRequest]', 'unlock failed', errDetail(err));
            setUnlockError(resolveUiErrorMessage(err));
            setLoading(false);
            return;
        }
        try {
            const state = await sendMessage('get_state');
            setAccounts(state.accounts);
            setProxyRelationships(state.proxyRelationships ?? EMPTY_PROXY_RELATIONSHIPS);
            setLocked(false);
            if (state.accounts.length === 1) {
                setSelectedAddresses(new Set([state.accounts[0].address]));
            }
        } catch (err) {
            debug('[ConnectRequest]', 'get_state failed after unlock', errDetail(err));
            setError(resolveUiErrorMessage(err));
        } finally {
            setLoading(false);
        }
    };

    const handleApprove = async () => {
        setLoading(true);
        try {
            await sendMessage('approve_request', {
                requestId: request.id,
                selectedAddresses: [...selectedAddresses],
            });
            onDone();
        } catch (err) {
            debug('[ConnectRequest]', 'approve_request failed', errDetail(err));
            setError(resolveUiErrorMessage(err));
        } finally {
            setLoading(false);
        }
    };

    const handleReject = async () => {
        try {
            await sendMessage('reject_request', { requestId: request.id });
            onDone();
        } catch (err) {
            debug('[ConnectRequest]', 'reject_request failed', errDetail(err));
            setError(resolveUiErrorMessage(err));
        }
    };

    const connectableAccounts = accounts
        .filter((acc) => hasCapability(acc, 'can_connect_dapp', { developerMode }))
        .sort((a, b) => a.label.localeCompare(b.label));

    return (
        <div class="connect-body">
            <RequestOrigin
                origin={request.origin}
                appName={appName}
                networkName={networkName}
                subtitle={t('connect.wantsToConnect')}
            >
                {risk && (
                    <Tooltip text={risk.tooltip} position="bottom">
                        <Badge variant={risk.variant}>{risk.label}</Badge>
                    </Tooltip>
                )}
            </RequestOrigin>

            <div class="wizard-step-scroll">
                <div class="wizard-step-body wizard-step-body--top">
                    {!locked && (
                        <div class="approval-titleblock">
                            <h1>{t('connect.title')}</h1>
                            <p>{t('connect.description')}</p>
                        </div>
                    )}
                    {locked ? (
                        <div class="u-flex-col u-gap-3">
                            <p class="u-text-xs u-color-3 u-text-center">{t('connect.stepDescriptionLocked')}</p>
                            <AuthConfirm
                                onAuth={handleAuthUnlock}
                                password={password}
                                onPasswordChange={(v) => {
                                    setPassword(v);
                                    setUnlockError('');
                                }}
                                loading={loading}
                                error={unlockError}
                                placeholder={t('connect.unlockPlaceholder')}
                                hint={t('connect.passwordHint')}
                                passkeyButtonLabel={(method) => t('auth:unlockPasskeyLabel', { method })}
                            />
                        </div>
                    ) : (
                        <div class="u-flex-col u-gap-2">
                            {connectableAccounts.length > 0 ? (
                                <>
                                    <div class="u-flex u-items-center u-justify-between">
                                        <div class="section-label">{t('connect.selectAccountsToShare')}</div>
                                        <button
                                            type="button"
                                            class="u-text-xs u-cursor-pointer connect-learn-more"
                                            onClick={() => {
                                                if (selectedAddresses.size === connectableAccounts.length) {
                                                    setSelectedAddresses(new Set());
                                                } else {
                                                    setSelectedAddresses(
                                                        new Set(connectableAccounts.map((a) => a.address)),
                                                    );
                                                }
                                            }}
                                        >
                                            {selectedAddresses.size === connectableAccounts.length
                                                ? t('connect.deselectAll')
                                                : t('connect.selectAll')}
                                        </button>
                                    </div>
                                    {connectableAccounts.map((acc) => {
                                        const isSelected = selectedAddresses.has(acc.address);
                                        return (
                                            <AccountListItem
                                                key={acc.address}
                                                account={acc}
                                                proxyRelationships={proxyRelationships}
                                                selected={isSelected}
                                                ariaLabel={`${isSelected ? t('connect.deselectAriaPrefix') : t('connect.selectAriaPrefix')} ${acc.label}`}
                                                onClick={() => toggleAddress(acc.address)}
                                                showSelectionIndicator
                                            />
                                        );
                                    })}
                                </>
                            ) : (
                                <p class="u-text-sm u-color-3 u-text-center">{t('connect.noAccountsAvailable')}</p>
                            )}
                        </div>
                    )}
                </div>
            </div>

            <div class="wizard-step-footer approval-footer u-flex-col u-gap-2">
                <div class="u-flex u-items-center u-gap-3">
                    <Button variant="secondary" fullWidth onClick={handleReject}>
                        {t('connect.reject')}
                    </Button>
                    {locked ? (
                        <Button
                            variant="primary"
                            fullWidth
                            disabled={!password || loading}
                            onClick={() => void handleAuthUnlock({ password })}
                        >
                            {loading ? t('connect.unlocking') : t('common:unlock')}
                        </Button>
                    ) : (
                        <Button
                            variant="primary"
                            fullWidth
                            disabled={selectedAddresses.size === 0 || loading}
                            onClick={handleApprove}
                        >
                            {loading ? t('connect.connecting') : t('connect.approve')}
                        </Button>
                    )}
                </div>
            </div>
            <ErrorSheet error={error} onClose={() => setError('')} />
        </div>
    );
}
