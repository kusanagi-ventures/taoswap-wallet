/**
 * PositionPicker — select a staked subnet position from a BottomSheet.
 * Extracted from duplicated code in StakeAction (unstake + swap tabs).
 */
import { useState, useEffect, useMemo } from 'preact/hooks';
import { BottomSheet } from '../../../components/BottomSheet';
import { SubnetIcon } from '../../../components/SubnetIcon';
import { ChevronDownIcon, CheckIcon } from '../../../components/icons';
import { Badge, Input, OrbitSpinner } from '../../../components/ui';
import { ListRowButton, PickerTrigger } from '../../../components/SurfaceButton';
import { formatAmount } from '../../../lib/format';
import { raoToTaoString } from '../../../../shared/utils';
import { ALPHA_SYMBOL, ROOT_SUBNET, STAKING_POSITIONS_FILTERS_KEY } from '../../../../shared/constants';
import type { StakePositionEntry, SubnetMeta } from '../../../../shared/types';
import { i18n } from '../../../../i18n';

/** A rao balance is a plain integer string; anything else is not a number we can state. */
const RAO_DIGITS = /^\d+$/;

const UNREAD: StakePositionEntry[] = [];

export interface PositionPickerProps {
    value: number | null;
    onChange: (netuid: number) => void;
    /** Undefined until they are read. */
    positions: StakePositionEntry[] | undefined;
    subnets: SubnetMeta[];
    label?: string;
    open?: boolean;
    onClose?: () => void;
    renderTrigger?: boolean;
    sortBy?: 'stake' | 'netuid';
    /** Optional Available TAO row (liquid free balance — not Root stake). */
    availableTaoLabel?: string;
    /** Free TAO behind the "Available TAO" row, so the row states its amount like every other. */
    availableTaoRao?: string | null;
    availableTaoSelected?: boolean;
    onSelectAvailableTao?: () => void;
    /**
     * Subnets the current operation cannot use, judged by the caller with the project's own rule.
     * They stay listed, because they are holdings, but they cannot be picked: offering a source
     * the form is about to refuse is worse than saying so up front.
     */
    unusableNetuids?: readonly number[];
    /** Subnets holding nothing but dust, hidden while the shared Skip dust preference is on. */
    dustNetuids?: readonly number[];
}

export function PositionPicker({
    value,
    onChange,
    positions: read,
    subnets,
    label = i18n.t('staking:picker.selectPosition'),
    open: controlledOpen,
    onClose: controlledOnClose,
    renderTrigger = true,
    sortBy = 'stake',
    availableTaoLabel,
    availableTaoRao,
    availableTaoSelected = false,
    onSelectAvailableTao,
    unusableNetuids,
    dustNetuids,
}: PositionPickerProps) {
    const positions = read ?? UNREAD;
    const [internalOpen, setInternalOpen] = useState(false);
    const [search, setSearch] = useState('');
    // The same preference the staked positions screen keeps, read from the same place, so the two
    // screens agree about whether dust is on show.
    const [skipDust, setSkipDust] = useState(true);

    useEffect(() => {
        chrome.storage.local.get(STAKING_POSITIONS_FILTERS_KEY).then((result) => {
            const cached = result[STAKING_POSITIONS_FILTERS_KEY] as { skipDust?: boolean } | undefined;
            if (cached && typeof cached.skipDust === 'boolean') setSkipDust(cached.skipDust);
        });
    }, []);

    const toggleSkipDust = () => {
        setSkipDust((v) => {
            const next = !v;
            chrome.storage.local.set({ [STAKING_POSITIONS_FILTERS_KEY]: { skipDust: next, savedAt: Date.now() } });
            return next;
        });
    };
    // A balance the wallet cannot read is left unstated rather than thrown from inside the sheet.
    const availableTaoDisplay = useMemo(
        () =>
            availableTaoRao != null && RAO_DIGITS.test(availableTaoRao)
                ? raoToTaoString(BigInt(availableTaoRao))
                : null,
        [availableTaoRao],
    );
    const isOpen = controlledOpen !== undefined ? controlledOpen : internalOpen;
    const handleOpen = () => {
        setSearch('');
        if (controlledOpen === undefined) setInternalOpen(true);
    };
    const handleClose = () => {
        setSearch('');
        if (controlledOnClose) controlledOnClose();
        else setInternalOpen(false);
    };

    const allAggregated = useMemo(() => {
        const map = new Map<number, number>();
        for (const pos of positions) {
            map.set(pos.netuid, (map.get(pos.netuid) ?? 0) + pos.alphaAmount);
        }
        return [...map.entries()]
            .map(([netuid, totalAlpha]) => ({ netuid, totalAlpha }))
            .sort((a, b) => (sortBy === 'stake' ? b.totalAlpha - a.totalAlpha : a.netuid - b.netuid));
    }, [positions, sortBy]);

    const filtered = useMemo(() => {
        const withoutDust =
            skipDust && dustNetuids?.length
                ? allAggregated.filter((agg) => !dustNetuids.includes(agg.netuid))
                : allAggregated;
        if (!search.trim()) return withoutDust;
        const q = search.toLowerCase();
        return withoutDust.filter((agg) => {
            const meta = subnets.find((s) => s.netuid === agg.netuid);
            return (meta?.name ?? '').toLowerCase().includes(q) || String(agg.netuid).includes(q);
        });
    }, [allAggregated, search, subnets, skipDust, dustNetuids]);

    const solePositionNetuid = allAggregated.length === 1 ? allAggregated[0].netuid : null;

    useEffect(() => {
        if (availableTaoSelected || value !== null || solePositionNetuid === null) return;
        onChange(solePositionNetuid);
    }, [availableTaoSelected, solePositionNetuid, value]);

    const selectedMeta = value !== null ? subnets.find((s) => s.netuid === value) : undefined;
    const selectedAgg = value !== null ? allAggregated.find((a) => a.netuid === value) : null;

    const handleSelect = (netuid: number) => {
        onChange(netuid);
        handleClose();
    };

    return (
        <>
            {renderTrigger && (
                <div>
                    <label class="form-label">{label}</label>
                    <PickerTrigger aria-label={i18n.t('common:chooseAriaLabel', { name: label })} onClick={handleOpen}>
                        <SubnetIcon
                            logoUrl={selectedMeta?.logoUrl ?? ''}
                            tokenSymbol={selectedMeta?.tokenSymbol ?? ''}
                        />
                        <div class="u-flex-1 u-min-w-0">
                            <div class="u-text-sm u-role-primary">
                                {selectedMeta?.name ??
                                    (value !== null ? `Subnet ${value}` : i18n.t('staking:picker.selectPosition'))}
                            </div>
                            {value !== null && <div class="u-text-xs u-color-3">SN {value}</div>}
                        </div>
                        {selectedAgg && (
                            <span class="value-amount u-nowrap">
                                {formatAmount(selectedAgg.totalAlpha)} {selectedMeta?.tokenSymbol || ALPHA_SYMBOL}
                            </span>
                        )}
                        <ChevronDownIcon size={16} color="var(--text-3)" />
                    </PickerTrigger>
                </div>
            )}

            <BottomSheet open={isOpen} onClose={handleClose} title={i18n.t('staking:picker.positionSheetTitle')}>
                <div class="u-sheet-sticky-top u-pb-3">
                    <Input
                        placeholder={i18n.t('staking:picker.searchPositions')}
                        value={search}
                        onInput={(e: Event) => setSearch((e.target as HTMLInputElement).value)}
                        suffix={
                            dustNetuids?.length ? (
                                <button
                                    type="button"
                                    class={`badge ${skipDust ? 'badge--accent' : 'badge--outline'}`}
                                    aria-pressed={skipDust}
                                    onClick={toggleSkipDust}
                                >
                                    {skipDust && <CheckIcon size={10} color="var(--accent)" />}
                                    {i18n.t('staking:positions.skipDust')}
                                </button>
                            ) : undefined
                        }
                    />
                </div>
                <div class="u-flex-col u-gap-2">
                    {availableTaoLabel && onSelectAvailableTao && (
                        <div class="list-group u-mb-2">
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
                        </div>
                    )}
                    {!read ? (
                        <div class="center u-p-4">
                            <OrbitSpinner />
                        </div>
                    ) : filtered.length === 0 && !(availableTaoLabel && onSelectAvailableTao) ? (
                        <div class="u-text-sm u-color-3 u-text-center u-p-4">
                            {i18n.t('staking:picker.noPositions')}
                        </div>
                    ) : filtered.length === 0 ? null : (
                        <div class="list-group token-row-group">
                            {filtered.map((agg) => {
                                const meta = subnets.find((s) => s.netuid === agg.netuid);
                                const unusable = unusableNetuids?.includes(agg.netuid) ?? false;
                                return (
                                    <ListRowButton
                                        key={agg.netuid}
                                        type="button"
                                        class=" u-w-full u-text-left"
                                        disabled={unusable}
                                        aria-disabled={unusable}
                                        onClick={() => {
                                            if (unusable) return;
                                            handleSelect(agg.netuid);
                                        }}
                                    >
                                        <SubnetIcon
                                            logoUrl={meta?.logoUrl ?? ''}
                                            tokenSymbol={meta?.tokenSymbol ?? ''}
                                        />
                                        <div class="u-flex-1 u-min-w-0">
                                            <div class="u-text-sm u-role-primary">
                                                {meta?.name ?? `Subnet ${agg.netuid}`}
                                            </div>
                                            <div class="u-text-xs u-color-3 u-flex u-items-center u-gap-1">
                                                <span>SN {agg.netuid}</span>
                                                {unusable && (
                                                    <Badge variant="warning">{i18n.t('staking:picker.dust')}</Badge>
                                                )}
                                            </div>
                                        </div>
                                        <span class="value-amount u-nowrap">
                                            {formatAmount(agg.totalAlpha)} {meta?.tokenSymbol || ALPHA_SYMBOL}
                                        </span>
                                    </ListRowButton>
                                );
                            })}
                        </div>
                    )}
                </div>
            </BottomSheet>
        </>
    );
}
