/**
 * Shared ledger setup and account-picker panels for LedgerConnect and OnboardLedger.
 */
import type { ComponentChildren, JSX } from 'preact';
import { useId } from 'preact/hooks';
import { Button, Spinner } from '../../components/ui';
import { LedgerIcon, ICON_LG } from '../../components/icons';
import { ledgerConnectSetupWaitMessage, type LedgerErrorCode } from '../../../shared/ledger-errors';
import { filterIndexListInput } from '../../lib/input-filters';
import { LedgerChooseAccountRow } from './LedgerChooseAccountRow';
import { defaultLedgerAccountLabel } from '../../lib/account-labels';
import { i18n } from '../../../i18n';
import type { LedgerAccountCandidate, LedgerConnectedDevice } from '../../../shared/types';

interface LedgerSetupPanelProps {
    devices: LedgerConnectedDevice[];
    appOpen: boolean;
    loading: boolean;
    accountsLength: number;
    ledgerFlowError: string;
    errorCode: LedgerErrorCode | null;
    onCheckAppOpen: (force?: boolean) => void;
    beforeContent?: ComponentChildren;
}

export function LedgerSetupPanel({
    devices,
    appOpen,
    loading,
    accountsLength,
    ledgerFlowError,
    errorCode,
    onCheckAppOpen,
    beforeContent,
}: LedgerSetupPanelProps) {
    return (
        <>
            {beforeContent}
            <div class="u-flex u-items-center u-justify-center u-r-lg onboarding-hero-icon onboarding-hero-icon--ledger">
                <LedgerIcon size={ICON_LG} color="var(--ledger)" />
            </div>
            <div class="u-text-center">
                <div class="u-lh-relaxed u-color-2 u-text-sm">{i18n.t('onboarding:ledger.connectSubtitle')}</div>
            </div>

            {devices.length === 0 && !ledgerFlowError && (
                <p class="u-text-center u-text-sm u-color-2 u-lh-relaxed u-m-0">
                    {i18n.t('onboarding:ledger.chromePrompt')}
                </p>
            )}

            {devices.length > 0 && (
                <>
                    <div class="list-group">
                        {devices.map((device, idx) => (
                            <div
                                key={`${device.vendorId}-${device.productId}-${idx}`}
                                class="list-row"
                                data-surface="row"
                                data-interactive="false"
                            >
                                <div class="home-network-dot u-flex-shrink-0" />
                                <LedgerIcon size={16} color="var(--ledger)" />
                                <span class="account-label">
                                    {device.productName || i18n.t('onboarding:ledger.deviceFallback')}
                                </span>
                            </div>
                        ))}
                    </div>

                    {!appOpen && !loading && (
                        <div class="u-col-center u-gap-3 u-text-center u-py-2">
                            <Spinner size={24} />
                            <div class="u-text-sm u-color-2 u-lh-relaxed">
                                {ledgerConnectSetupWaitMessage(errorCode)}
                            </div>
                            <Button variant="ghost" size="sm" onClick={() => void onCheckAppOpen(true)}>
                                {i18n.t('onboarding:ledger.checkNow')}
                            </Button>
                        </div>
                    )}

                    {appOpen && loading && accountsLength === 0 && (
                        <div class="u-col-center u-gap-3 u-text-center u-py-2">
                            <Spinner size={24} />
                            <div class="u-text-sm u-color-2 u-lh-relaxed">
                                {i18n.t('onboarding:ledger.loadingAccounts')}
                            </div>
                        </div>
                    )}
                </>
            )}
        </>
    );
}

export function LedgerAuthorizeFooter({ loading, onAuthorize }: { loading: boolean; onAuthorize: () => void }) {
    return (
        <div class="screen-footer">
            <Button variant="ledger" fullWidth onClick={() => void onAuthorize()} disabled={loading}>
                <LedgerIcon size={16} />
                {loading ? i18n.t('onboarding:ledger.connecting') : i18n.t('onboarding:ledger.authorizeDevice')}
            </Button>
        </div>
    );
}

interface LedgerChooseAccountsPanelProps {
    scrollRef: { current: HTMLDivElement | null };
    accounts: LedgerAccountCandidate[];
    selectedAddresses: Set<string>;
    accountLabels: Record<string, string>;
    balanceMap: Map<string, { available: number | null; staked: number | null }>;
    balancesLoading: boolean;
    editingName: string | null;
    editValue: string;
    onEditValue: (value: string) => void;
    onSaveRename: () => void;
    onCancelRename: () => void;
    onStartRename: (address: string, currentLabel: string, e: Event) => void;
    onToggleSelect: (address: string) => void;
    sequentialCount: number;
    byIndexInput: string;
    onByIndexInput: (value: string) => void;
    loading: boolean;
    appOpen: boolean;
    onLoadMoreSequential: () => void;
    onLoadByIndex: () => void;
    primaryAction: {
        label: string;
        loadingLabel: string;
        onClick: () => void;
        disabled: boolean;
        loading: boolean;
    };
    beforeContent?: ComponentChildren;
    footerClass?: string;
}

export function LedgerChooseAccountsPanel({
    scrollRef,
    accounts,
    selectedAddresses,
    accountLabels,
    balanceMap,
    balancesLoading,
    editingName,
    editValue,
    onEditValue,
    onSaveRename,
    onCancelRename,
    onStartRename,
    onToggleSelect,
    sequentialCount,
    byIndexInput,
    onByIndexInput,
    loading,
    appOpen,
    onLoadMoreSequential,
    onLoadByIndex,
    primaryAction,
    beforeContent,
    footerClass = 'screen-footer u-flex-col u-gap-2',
}: LedgerChooseAccountsPanelProps) {
    const indexInputId = useId();
    const hasIndexInput = /\d/.test(byIndexInput);

    return (
        <>
            <div class="screen-content u-gap-4 u-overflow-hidden u-py-3">
                {beforeContent}
                <div class="u-text-center">
                    <div class="u-lh-relaxed u-color-2 u-text-sm">
                        {i18n.t('onboarding:ledger.chooseAccountsSubtitle')}
                    </div>
                </div>
                <div
                    ref={scrollRef}
                    class="u-flex-1 u-flex-col u-overflow-y-auto u-gap-2 u-min-w-0 ledger-accounts-scroll"
                >
                    {accounts.map((account) => {
                        const isSelected = selectedAddresses.has(account.address);
                        const isEditing = editingName === account.address;
                        const label = accountLabels[account.address] || defaultLedgerAccountLabel(account.accountIndex);

                        return (
                            <LedgerChooseAccountRow
                                key={account.address}
                                account={account}
                                label={label}
                                isSelected={isSelected}
                                isEditing={isEditing}
                                editValue={editValue}
                                onEditValue={onEditValue}
                                onSaveRename={onSaveRename}
                                onCancelRename={onCancelRename}
                                onStartRename={(e: JSX.TargetedMouseEvent<HTMLButtonElement>) =>
                                    onStartRename(account.address, label, e)
                                }
                                onToggleSelect={() => onToggleSelect(account.address)}
                                balance={balanceMap.get(account.address)}
                                balanceLoading={balancesLoading && !balanceMap.has(account.address)}
                            />
                        );
                    })}
                </div>
            </div>

            <div class={footerClass}>
                <Button variant="secondary" fullWidth disabled={loading || !appOpen} onClick={onLoadMoreSequential}>
                    {loading ? (
                        <>
                            <Spinner size={14} /> {i18n.t('common:loading')}
                        </>
                    ) : (
                        i18n.t('onboarding:ledger.loadMore', { count: sequentialCount })
                    )}
                </Button>

                <div class="option-desc u-text-center">{i18n.t('onboarding:ledger.orLoadByIndex')}</div>

                <div class="u-flex u-gap-2 u-items-stretch">
                    <input
                        id={indexInputId}
                        placeholder={i18n.t('onboarding:ledger.indexPlaceholder')}
                        value={byIndexInput}
                        inputMode="numeric"
                        pattern="[0-9,\\s]*"
                        onInput={(e: Event) => filterIndexListInput(e, onByIndexInput)}
                        data-surface="control"
                        data-interactive="true"
                        class="u-flex-1 u-min-w-0 u-bg-3  u-r-md u-py-3 u-px-4 u-color-1 u-text-base ledger-index-field"
                    />
                    <Button
                        variant="secondary"
                        fullWidth
                        onClick={onLoadByIndex}
                        disabled={loading || !appOpen || !hasIndexInput}
                        class="u-flex-1 u-min-w-0 ledger-index-field"
                    >
                        {i18n.t('onboarding:ledger.loadByIndex')}
                    </Button>
                </div>

                <Button variant="primary" fullWidth disabled={primaryAction.disabled} onClick={primaryAction.onClick}>
                    {primaryAction.loading ? primaryAction.loadingLabel : primaryAction.label}
                </Button>
            </div>
        </>
    );
}
