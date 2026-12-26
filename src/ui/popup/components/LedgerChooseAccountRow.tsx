/**
 * Reusable popup/approval UI: LedgerChooseAccountRow.
 */
import type { JSX } from 'preact';
import { Badge, Checkbox, CopyButton, Identicon, Tooltip } from '../../components/ui';
import { BalanceSpinner } from '../../components/BalanceSpinner';
import { PencilIcon } from '../../components/icons';
import { formatTao } from '../../lib/format';
import { TruncatedAddress } from '../../components/TruncatedAddress';
import { RenameInput } from '../../components/RenameInput';
import type { LedgerAccountCandidate } from '../../../shared/types';
import { i18n } from '../../../i18n';

export interface LedgerChooseAccountRowProps {
    account: LedgerAccountCandidate;
    label: string;
    isSelected: boolean;
    isEditing: boolean;
    editValue: string;
    onEditValue: (value: string) => void;
    onSaveRename: () => void;
    onCancelRename: () => void;
    onStartRename: (e: JSX.TargetedMouseEvent<HTMLButtonElement>) => void;
    onToggleSelect: () => void;
    balance?: { available: number | null; staked: number | null };
    balanceLoading?: boolean;
}

export function LedgerChooseAccountRow({
    account,
    label,
    isSelected,
    isEditing,
    editValue,
    onEditValue,
    onSaveRename,
    onCancelRename,
    onStartRename,
    onToggleSelect,
    balance,
    balanceLoading,
}: LedgerChooseAccountRowProps) {
    const selectable = !account.exists;
    const selectionAriaLabel = `${i18n.t('common:selectAccountSheetTitle')} ${label}`;

    const onLeftActivate = () => {
        if (!selectable || isEditing) return;
        onToggleSelect();
    };

    const onLeftKeyDown = (e: JSX.TargetedKeyboardEvent<HTMLDivElement>) => {
        if (!selectable || isEditing) return;
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onToggleSelect();
        }
    };

    return (
        <div
            class="ledger-choose-account-row u-flex u-items-center u-gap-3 u-p-3"
            style={{ opacity: account.exists ? 0.6 : 1 }}
        >
            <div
                class={`u-flex u-flex-1 u-min-w-0 u-items-center u-gap-3${selectable && !isEditing ? ' u-cursor-pointer' : ''}`}
                role={selectable ? 'button' : undefined}
                tabIndex={selectable && !isEditing ? 0 : undefined}
                aria-pressed={selectable ? isSelected : undefined}
                aria-label={selectable ? selectionAriaLabel : undefined}
                onClick={onLeftActivate}
                onKeyDown={onLeftKeyDown}
            >
                <Identicon address={account.address} size={36} />
                <div class="u-flex-1 u-overflow-hidden">
                    <div class="u-flex u-items-center u-gap-1">
                        {isEditing ? (
                            <RenameInput
                                value={editValue}
                                onInput={onEditValue}
                                onSave={onSaveRename}
                                onCancel={onCancelRename}
                                class="u-w-full"
                            />
                        ) : (
                            <>
                                <div class="account-label truncate">{label}</div>
                                {account.watchOnly && (
                                    <Badge variant="warning">{i18n.t('accounts:add.watchOnlyShort')}</Badge>
                                )}
                            </>
                        )}
                    </div>
                    <TruncatedAddress address={account.address} class="account-address" />
                </div>
            </div>
            <div
                class="u-flex-shrink-0 u-flex u-items-center u-gap-1"
                onClick={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
            >
                {account.exists && <Badge variant="success">{i18n.t('common:added')}</Badge>}
                <Tooltip text={i18n.t('common:rename')} position="bottom">
                    <button
                        type="button"
                        onClick={onStartRename}
                        aria-label={`Rename ${label}`}
                        class="account-action-btn u-cursor-pointer"
                    >
                        <PencilIcon size={14} />
                    </button>
                </Tooltip>
                <CopyButton text={account.address} ariaLabel={i18n.t('common:copyAddress')} />
                {balanceLoading && !balance ? (
                    <BalanceSpinner />
                ) : balance ? (
                    <div class="u-flex-col u-gap-1 u-text-right u-flex-shrink-0 u-pr-2">
                        <div class="u-text-xs u-color-2 u-role-address u-nowrap">
                            {i18n.t('common:balance')}: <span class="u-color-3">{'\u03C4'}</span>
                            {formatTao(balance.available) ?? '—'}
                        </div>
                        <div class="u-text-xs u-color-2 u-role-address u-nowrap">
                            {i18n.t('common:stake')}: <span class="u-color-3">{'\u03C4'}</span>
                            {formatTao(balance.staked) ?? '—'}
                        </div>
                    </div>
                ) : null}
                <Checkbox
                    checked={isSelected}
                    ariaLabel={selectionAriaLabel}
                    disabled={account.exists}
                    onChange={() => {
                        if (!account.exists) onToggleSelect();
                    }}
                />
            </div>
        </div>
    );
}
