/**
 * Popup screen: Sites.
 */
import { useRef, useState, useEffect } from 'preact/hooks';
import { walletState } from '../../lib/store';
import { sendMessage } from '../../lib/api';
import { ErrorSheet } from '../../components/ErrorSheet';
import { BottomSheet } from '../../components/BottomSheet';
import { Badge, Button, SiteCard, AccountListItem } from '../../components/ui';
import { ClockIcon, GlobeIcon } from '../../components/icons';
import { Header } from '../../components/Header';
import { APPROVAL_KIND, type ApprovalRequestRecord, type OriginPermissionPublic } from '../../../shared/types';
import { hasCapability } from '../../../domain/capabilities';
import { debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';
import { resolveUiErrorMessage } from '../../lib/error-message';

interface OriginDisplayParts {
    hostname: string;
    host: string;
}

function parseOriginDisplayParts(origin: string): OriginDisplayParts {
    try {
        const url = new URL(origin);
        return { hostname: url.hostname, host: url.host };
    } catch (err) {
        debug('[Sites]', 'parse origin for display failed', errDetail(err));
        return { hostname: origin, host: origin };
    }
}

function buildOriginDisplayNames(origins: readonly string[]): Map<string, string> {
    const partsByOrigin = new Map(origins.map((origin) => [origin, parseOriginDisplayParts(origin)]));
    const hostnameCounts = new Map<string, number>();

    for (const { hostname } of partsByOrigin.values()) {
        hostnameCounts.set(hostname, (hostnameCounts.get(hostname) ?? 0) + 1);
    }

    const candidates = new Map<string, string>();
    const candidateCounts = new Map<string, number>();
    for (const [origin, parts] of partsByOrigin) {
        const candidate = (hostnameCounts.get(parts.hostname) ?? 0) > 1 ? parts.host : parts.hostname;
        candidates.set(origin, candidate);
        candidateCounts.set(candidate, (candidateCounts.get(candidate) ?? 0) + 1);
    }

    return new Map(
        origins.map((origin) => {
            const candidate = candidates.get(origin) ?? origin;
            return [origin, (candidateCounts.get(candidate) ?? 0) > 1 ? origin : candidate];
        }),
    );
}

function Countdown({ expiresAt, expiredLabel }: { expiresAt: number; expiredLabel: string }) {
    const [remaining, setRemaining] = useState(() => Math.max(0, expiresAt - Date.now()));

    useEffect(() => {
        const tick = () => setRemaining(Math.max(0, expiresAt - Date.now()));
        tick();
        const id = setInterval(tick, 1000);
        return () => clearInterval(id);
    }, [expiresAt]);

    if (remaining <= 0) return <span class="u-text-xs u-color-danger u-flex-shrink-0">{expiredLabel}</span>;

    const totalSec = Math.ceil(remaining / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    const urgent = totalSec <= 60;

    return (
        <span class={`u-text-xs u-tabular-nums u-flex-shrink-0 ${urgent ? 'u-color-danger' : 'u-color-3'}`}>
            {min}:{sec.toString().padStart(2, '0')}
        </span>
    );
}

function PendingApprovalsSection({
    siteName,
    requests,
    reopeningRequestId,
    onReject,
    onReopen,
}: {
    siteName: string;
    requests: readonly ApprovalRequestRecord[];
    reopeningRequestId: string | null;
    onReject: (requestId: string) => void;
    onReopen: (requestId: string) => void;
}) {
    const { t } = useTranslation('accounts');
    const approvalKindLabels: Record<ApprovalRequestRecord['kind'], string> = {
        [APPROVAL_KIND.connect]: t('sites.approvalKindConnect'),
        [APPROVAL_KIND.sign_raw]: t('sites.approvalKindSignMessage'),
        [APPROVAL_KIND.sign_payload]: t('sites.approvalKindSignTransaction'),
    };

    return (
        <section class="connected-site-pending" aria-label={t('sites.pendingApprovalsForSite', { site: siteName })}>
            <div class="connected-site-pending__header">
                <div class="u-flex u-items-center u-gap-2 u-min-w-0">
                    <ClockIcon size={14} color="var(--warning)" />
                    <span class="option-title u-color-2 truncate">{t('sites.pendingApprovals')}</span>
                </div>
                <Badge variant="warning">{requests.length}</Badge>
            </div>
            <div>
                {requests.map((request, index) => {
                    const kindLabel = approvalKindLabels[request.kind];
                    const isReopening = reopeningRequestId === request.id;
                    const openLabel = isReopening ? t('sites.opening') : t('sites.open');
                    const actionAriaLabel = (action: string) =>
                        t(requests.length > 1 ? 'sites.approvalActionAriaMultiple' : 'sites.approvalActionAriaSingle', {
                            action,
                            kind: kindLabel,
                            site: siteName,
                            position: index + 1,
                            count: requests.length,
                        });
                    return (
                        <div key={request.id} class="connected-site-pending__row">
                            <div class="connected-site-pending__meta">
                                <span class="u-min-w-0 truncate u-text-xs u-color-2">{kindLabel}</span>
                                <Countdown expiresAt={request.expiresAt} expiredLabel={t('sites.expired')} />
                            </div>
                            <div class="connected-site-pending__actions">
                                <Button
                                    size="sm"
                                    variant="ghost-danger"
                                    onClick={() => onReject(request.id)}
                                    aria-label={actionAriaLabel(t('sites.reject'))}
                                >
                                    {t('sites.reject')}
                                </Button>
                                <Button
                                    size="sm"
                                    onClick={() => onReopen(request.id)}
                                    disabled={isReopening}
                                    aria-label={actionAriaLabel(openLabel)}
                                >
                                    {openLabel}
                                </Button>
                            </div>
                        </div>
                    );
                })}
            </div>
        </section>
    );
}

export function Sites() {
    const { t } = useTranslation('accounts');
    const state = walletState.value;
    const [confirmOrigin, setConfirmOrigin] = useState<string | null>(null);
    const [revoking, setRevoking] = useState(false);
    const [reopeningRequestId, setReopeningRequestId] = useState<string | null>(null);
    const reopeningRequestRef = useRef<string | null>(null);

    const [managePerm, setManagePerm] = useState<OriginPermissionPublic | null>(null);
    const [selectedAddresses, setSelectedAddresses] = useState<Set<string>>(new Set());
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    const pendingByOrigin = new Map<string, typeof state.pendingRequests>();
    for (const request of state.pendingRequests) {
        const existing = pendingByOrigin.get(request.origin);
        if (existing) {
            existing.push(request);
        } else {
            pendingByOrigin.set(request.origin, [request]);
        }
    }

    const connectedOrigins = new Set(state.permissions.map((p) => p.origin));
    const pendingOnlyEntries = [...pendingByOrigin.entries()].filter(([origin]) => !connectedOrigins.has(origin));
    const displayNames = buildOriginDisplayNames([
        ...connectedOrigins,
        ...pendingOnlyEntries.map(([origin]) => origin),
    ]);
    const compareOrigins = (left: string, right: string) => {
        const byDisplayName = (displayNames.get(left) ?? left).localeCompare(
            displayNames.get(right) ?? right,
            undefined,
            {
                sensitivity: 'base',
            },
        );
        return byDisplayName || left.localeCompare(right);
    };
    const sortedSiteEntries = [
        ...state.permissions.map((permission) => ({
            origin: permission.origin,
            permission,
            pendingRequests: pendingByOrigin.get(permission.origin),
        })),
        ...pendingOnlyEntries.map(([origin, pendingRequests]) => ({
            origin,
            permission: null,
            pendingRequests,
        })),
    ].sort((left, right) => compareOrigins(left.origin, right.origin));

    const connectableAccounts = state.accounts
        .filter((a) => hasCapability(a, 'can_connect_dapp', { developerMode: state.developerMode }))
        .sort((a, b) => a.label.localeCompare(b.label));

    const openManageSheet = (perm: OriginPermissionPublic) => {
        setManagePerm(perm);
        setSelectedAddresses(new Set(perm.accountAddresses));
    };

    const toggleAddress = (address: string) => {
        setSelectedAddresses((prev) => {
            const next = new Set(prev);
            if (next.has(address)) {
                next.delete(address);
            } else {
                next.add(address);
            }
            return next;
        });
    };

    const hasChanges = (() => {
        if (!managePerm) return false;
        const original = new Set(managePerm.accountAddresses);
        if (original.size !== selectedAddresses.size) return true;
        for (const addr of selectedAddresses) {
            if (!original.has(addr)) return true;
        }
        return false;
    })();

    const handleSaveAccounts = async () => {
        if (!managePerm) return;
        setSaving(true);
        try {
            const newState = await sendMessage('update_origin_accounts', {
                origin: managePerm.origin,
                addresses: [...selectedAddresses],
            });
            walletState.value = newState;
            setManagePerm(null);
        } catch (err) {
            debug('[Sites]', 'update_origin_accounts failed', errDetail(err));
            setError(resolveUiErrorMessage(err));
        } finally {
            setSaving(false);
        }
    };

    const handleRevoke = async () => {
        if (!confirmOrigin) return;
        setRevoking(true);
        try {
            const newState = await sendMessage('revoke_origin', { origin: confirmOrigin });
            walletState.value = newState;
            setConfirmOrigin(null);
        } catch (err) {
            debug('[Sites]', 'revoke_origin failed', errDetail(err));
            setError(resolveUiErrorMessage(err));
        } finally {
            setRevoking(false);
        }
    };

    const handleReject = async (requestId: string) => {
        try {
            await sendMessage('reject_request', { requestId });
            const newState = await sendMessage('get_state');
            walletState.value = newState;
        } catch (err) {
            debug('[Sites]', 'reject_request failed', errDetail(err));
            setError(resolveUiErrorMessage(err));
        }
    };

    const handleReopen = async (requestId: string) => {
        if (reopeningRequestRef.current) return;
        reopeningRequestRef.current = requestId;
        setReopeningRequestId(requestId);
        try {
            await sendMessage('reopen_request', { requestId });
        } catch (err) {
            debug('[Sites]', 'reopen_request failed', errDetail(err));
            setError(resolveUiErrorMessage(err));
        } finally {
            try {
                const newState = await sendMessage('get_state');
                walletState.value = newState;
            } catch (err) {
                debug('[Sites]', 'get_state after reopen failed', errDetail(err));
            }
            reopeningRequestRef.current = null;
            setReopeningRequestId(null);
        }
    };

    const manageHostname = managePerm ? (displayNames.get(managePerm.origin) ?? managePerm.origin) : '';

    return (
        <div class="screen-body">
            <Header title={t('sites.title')} />
            <div class="screen-content">
                {state.permissions.length === 0 && (
                    <div class="empty-state">
                        <GlobeIcon size={32} color="var(--text-3)" strokeWidth={1.5} />
                        <span>{t('sites.noSites')}</span>
                        <span class="option-desc">{t('sites.noSitesAppearDesc')}</span>
                    </div>
                )}

                {sortedSiteEntries.map(({ origin, permission, pendingRequests }) => {
                    const displayName = displayNames.get(origin) ?? origin;
                    return (
                        <div key={origin} class="connected-site-card">
                            {permission ? (
                                <SiteCard
                                    displayName={displayName}
                                    accountCount={permission.accountAddresses?.length ?? 0}
                                    onRevoke={() => setConfirmOrigin(origin)}
                                    onClick={() => openManageSheet(permission)}
                                />
                            ) : (
                                <div class="connected-site-card__pending-origin">
                                    <div
                                        class="site-card__icon u-flex-center u-r-sm u-bg-3 u-flex-shrink-0"
                                        aria-hidden="true"
                                    >
                                        {displayName.charAt(0).toUpperCase() || '?'}
                                    </div>
                                    <div class="u-flex-1 u-min-w-0">
                                        <div class="account-label truncate">{displayName}</div>
                                        <div class="option-desc">{t('sites.pendingForOrigin')}</div>
                                    </div>
                                </div>
                            )}
                            {pendingRequests && pendingRequests.length > 0 && (
                                <PendingApprovalsSection
                                    siteName={displayName}
                                    requests={pendingRequests}
                                    reopeningRequestId={reopeningRequestId}
                                    onReject={handleReject}
                                    onReopen={handleReopen}
                                />
                            )}
                        </div>
                    );
                })}
            </div>

            <BottomSheet
                open={Boolean(confirmOrigin)}
                onClose={() => {
                    if (revoking) return;
                    setConfirmOrigin(null);
                }}
                title={t('sites.disconnectTitle')}
            >
                <div class="u-flex-col u-gap-3">
                    <p class="sheet-text u-m-0">{t('sites.disconnectConfirm', { origin: confirmOrigin ?? '' })}</p>
                    <p class="option-desc u-m-0">{t('sites.disconnectDesc')}</p>
                    <div class="u-flex u-gap-2">
                        <Button
                            variant="secondary"
                            fullWidth
                            disabled={revoking}
                            onClick={() => setConfirmOrigin(null)}
                        >
                            {t('cancel')}
                        </Button>
                        <Button variant="ghost-danger" fullWidth disabled={revoking} onClick={handleRevoke}>
                            {revoking ? t('sites.disconnecting') : t('sites.disconnect')}
                        </Button>
                    </div>
                </div>
            </BottomSheet>

            <BottomSheet
                open={Boolean(managePerm)}
                onClose={() => {
                    if (saving) return;
                    setManagePerm(null);
                }}
                title={t('sites.manageTitle', { hostname: manageHostname })}
                subtitle={t('sites.selectAccountsDesc')}
                footer={
                    <div class="u-flex u-gap-2">
                        <Button variant="secondary" fullWidth disabled={saving} onClick={() => setManagePerm(null)}>
                            {t('cancel')}
                        </Button>
                        <Button fullWidth disabled={saving || !hasChanges} onClick={handleSaveAccounts}>
                            {saving ? t('sites.saving') : t('common:save')}
                        </Button>
                    </div>
                }
            >
                <div class="u-flex-col u-gap-3">
                    <div class="u-flex u-flex-col u-gap-2">
                        {connectableAccounts.map((acc) => {
                            const isSelected = selectedAddresses.has(acc.address);
                            return (
                                <AccountListItem
                                    key={acc.address}
                                    account={acc}
                                    allAccounts={connectableAccounts}
                                    proxyRelationships={state.proxyRelationships}
                                    selected={isSelected}
                                    ariaLabel={`${isSelected ? 'Disconnect' : 'Connect'} ${acc.label}`}
                                    onClick={() => toggleAddress(acc.address)}
                                    showSelectionIndicator
                                />
                            );
                        })}
                    </div>
                </div>
            </BottomSheet>
            <ErrorSheet error={error} onClose={() => setError('')} />
        </div>
    );
}
