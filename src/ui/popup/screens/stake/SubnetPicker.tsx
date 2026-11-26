/**
 * Reusable component: SubnetPicker — select a subnet from BottomSheet.
 */
import { useState, useEffect, useMemo } from 'preact/hooks';
import { sendMessage } from '../../../lib/api';
import { BottomSheet } from '../../../components/BottomSheet';
import { Button, Input, OrbitSpinner } from '../../../components/ui';
import { ListRowButton, PickerTrigger } from '../../../components/SurfaceButton';
import { ChevronDownIcon, CheckIcon } from '../../../components/icons';
import { SubnetListItem } from '../../../components/SubnetListItem';
import { formatAmount } from '../../../lib/format';
import { SubnetIcon } from '../../../components/SubnetIcon';
import type { SubnetMeta, StakePositionEntry } from '../../../../shared/types';
import { raoToTaoString } from '../../../../shared/utils';
import { debug, errDetail } from '../../../../shared/logger';
import { ROOT_SUBNET, STAKING_SUBNET_STAKED_KEY, PICKER_FILTER_TTL_MS } from '../../../../shared/constants';

import { getStakeForNetuid } from './stakeHelpers';
import { i18n } from '../../../../i18n';

/** A rao balance is a plain integer string; anything else is not a number we can state. */
const RAO_DIGITS = /^\d+$/;

interface SubnetPickerProps {
    value: number | null;
    onChange: (netuid: number) => void;
    label?: string;
    excludeNetuid?: number;
    excludeNetuids?: number[];
    positions?: StakePositionEntry[];
    open?: boolean;
    onClose?: () => void;
    renderTrigger?: boolean;
    forceStakedOnly?: boolean;
    availableTaoLabel?: string;
    /** Free TAO behind the "Available TAO" row, so the row states its amount like every other. */
    availableTaoRao?: string | null;
    availableTaoSelected?: boolean;
    onSelectAvailableTao?: () => void;
}

export function SubnetPicker({
    value,
    onChange,
    label = i18n.t('staking:form.subnetLabel'),
    excludeNetuid,
    excludeNetuids,
    positions,
    open: controlledOpen,
    onClose: controlledOnClose,
    renderTrigger = true,
    forceStakedOnly = false,
    availableTaoLabel,
    availableTaoRao,
    availableTaoSelected = false,
    onSelectAvailableTao,
}: SubnetPickerProps) {
    const [internalOpen, setInternalOpen] = useState(false);
    const isOpen = controlledOpen !== undefined ? controlledOpen : internalOpen;
    const handleOpen = () => {
        if (controlledOpen === undefined) setInternalOpen(true);
    };
    const handleClose = () => {
        if (controlledOnClose) controlledOnClose();
        else setInternalOpen(false);
    };
    const [subnets, setSubnets] = useState<SubnetMeta[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [search, setSearch] = useState('');
    // A balance the wallet cannot read is left unstated rather than thrown from inside the sheet.
    const availableTaoDisplay = useMemo(
        () =>
            availableTaoRao != null && RAO_DIGITS.test(availableTaoRao)
                ? raoToTaoString(BigInt(availableTaoRao))
                : null,
        [availableTaoRao],
    );
    const [stakedOnly, setStakedOnly] = useState(false);

    useEffect(() => {
        chrome.storage.local.get(STAKING_SUBNET_STAKED_KEY).then((result) => {
            const cached = result[STAKING_SUBNET_STAKED_KEY] as { stakedOnly: boolean; savedAt: number } | undefined;
            if (cached && Date.now() - cached.savedAt < PICKER_FILTER_TTL_MS) {
                setStakedOnly(!!cached.stakedOnly);
            }
        });
    }, []);

    const fetchSubnets = () => {
        setLoading(true);
        setError('');
        sendMessage('get_subnet_metadata', {})
            .then((data) => {
                setSubnets(data);
                setLoading(false);
            })
            .catch((err) => {
                debug('[SubnetPicker]', 'fetch subnet metadata failed', errDetail(err));
                setError(err instanceof Error ? err.message : 'Failed to load subnets');
                setLoading(false);
            });
    };

    useEffect(() => {
        fetchSubnets();
    }, []);

    useEffect(() => {
        if (isOpen) {
            setSearch('');
            fetchSubnets();
        }
    }, [isOpen]);

    const getStakeForSubnet = (netuid: number): number | null => {
        if (!positions) return null;
        return getStakeForNetuid(netuid, positions);
    };

    const filtered = subnets
        .filter((s) => s.isActive !== false)
        .filter((s) => excludeNetuid === undefined || s.netuid !== excludeNetuid)
        .filter((s) => !excludeNetuids || !excludeNetuids.includes(s.netuid))
        .filter((s) => {
            if ((stakedOnly || forceStakedOnly) && positions) {
                const stake = getStakeForSubnet(s.netuid);
                if (stake === null || stake === 0) return false;
            }
            if (!search.trim()) return true;
            const q = search.toLowerCase();
            return s.name.toLowerCase().includes(q) || String(s.netuid).includes(q);
        })
        .sort((a, b) => {
            const stakeA = getStakeForSubnet(a.netuid) ?? 0;
            const stakeB = getStakeForSubnet(b.netuid) ?? 0;
            if (stakeA > 0 && stakeB === 0) return -1;
            if (stakeA === 0 && stakeB > 0) return 1;
            return 0;
        });

    const selectedSubnet = subnets.find((s) => s.netuid === value);
    const displayLabel = selectedSubnet
        ? selectedSubnet.name
        : value !== null
          ? `Subnet ${value}`
          : i18n.t('staking:picker.selectSubnet');
    const triggerStake = selectedSubnet ? getStakeForSubnet(selectedSubnet.netuid) : null;

    return (
        <>
            {renderTrigger && (
                <div>
                    <label class="form-label">{label}</label>
                    <PickerTrigger
                        aria-label={
                            value === null ? i18n.t('staking:picker.selectSubnet') : `Change ${label}: ${displayLabel}`
                        }
                        onClick={handleOpen}
                    >
                        {selectedSubnet ? (
                            <SubnetIcon
                                logoUrl={selectedSubnet.logoUrl}
                                tokenSymbol={selectedSubnet.tokenSymbol}
                                large
                            />
                        ) : (
                            <span class="subnet-icon subnet-icon--lg" aria-hidden="true">
                                <span class="subnet-icon__dot" />
                            </span>
                        )}
                        <div class="u-flex-1 u-min-w-0">
                            <div class="u-text-sm u-role-primary">{displayLabel}</div>
                            {selectedSubnet && <div class="u-text-xs u-color-3">SN {selectedSubnet.netuid}</div>}
                        </div>
                        {triggerStake != null && (
                            <span class="value-amount">
                                {formatAmount(triggerStake)} {selectedSubnet!.tokenSymbol}
                            </span>
                        )}
                        <ChevronDownIcon size={16} color="var(--text-3)" />
                    </PickerTrigger>
                </div>
            )}

            <BottomSheet
                open={isOpen}
                onClose={handleClose}
                title={i18n.t('staking:picker.selectSubnet')}
                footer={
                    <Button variant="secondary" fullWidth onClick={handleClose}>
                        {i18n.t('staking:picker.cancel')}
                    </Button>
                }
            >
                <div class="u-sheet-sticky-top u-pb-3">
                    <Input
                        placeholder={i18n.t('staking:picker.searchSubnets')}
                        value={search}
                        onInput={(e: Event) => setSearch((e.target as HTMLInputElement).value)}
                        suffix={
                            positions &&
                            !forceStakedOnly && (
                                <button
                                    type="button"
                                    class={`badge ${stakedOnly ? 'badge--accent' : 'badge--outline'}`}
                                    onClick={() => {
                                        const next = !stakedOnly;
                                        setStakedOnly(next);
                                        chrome.storage.local.set({
                                            [STAKING_SUBNET_STAKED_KEY]: { stakedOnly: next, savedAt: Date.now() },
                                        });
                                    }}
                                >
                                    {stakedOnly && <CheckIcon size={10} color="var(--accent)" />}
                                    {i18n.t('staking:picker.staked')}
                                </button>
                            )
                        }
                    />
                </div>

                {loading ? (
                    <div class="center u-p-4">
                        <OrbitSpinner />
                    </div>
                ) : error ? (
                    <div class="u-text-center u-p-4">
                        <div class="u-text-xs u-color-danger u-mb-2">{error}</div>
                        <Button variant="ghost" size="sm" class="u-text-xs" onClick={fetchSubnets}>
                            {i18n.t('staking:picker.retry')}
                        </Button>
                    </div>
                ) : (
                    <div class="list-group">
                        {availableTaoLabel && onSelectAvailableTao && (
                            <ListRowButton
                                type="button"
                                class="u-w-full u-text-left"
                                selected={availableTaoSelected}
                                onClick={() => {
                                    onSelectAvailableTao();
                                    handleClose();
                                }}
                            >
                                <SubnetIcon logoUrl="" tokenSymbol={ROOT_SUBNET.tokenSymbol} />
                                <div class="u-flex-1 u-min-w-0">
                                    <div class="u-text-sm u-role-primary">{availableTaoLabel}</div>
                                </div>
                                {availableTaoDisplay && (
                                    <span class="value-amount u-ml-auto">
                                        {availableTaoDisplay} {ROOT_SUBNET.tokenName}
                                    </span>
                                )}
                            </ListRowButton>
                        )}
                        {filtered.map((subnet) => (
                            <SubnetListItem
                                key={subnet.netuid}
                                netuid={subnet.netuid}
                                name={subnet.name}
                                logoUrl={subnet.logoUrl}
                                tokenSymbol={subnet.tokenSymbol}
                                stakeAlpha={getStakeForSubnet(subnet.netuid)}
                                onClick={() => {
                                    onChange(subnet.netuid);
                                    handleClose();
                                }}
                            />
                        ))}
                        {filtered.length === 0 && !loading && !(availableTaoLabel && onSelectAvailableTao) && (
                            <div class="u-text-sm u-color-3 u-text-center u-p-4">
                                {i18n.t('staking:picker.noSubnets')}
                            </div>
                        )}
                    </div>
                )}
            </BottomSheet>
        </>
    );
}
