import { i18n } from '../../../../i18n';
import { BottomSheet } from '../../../components/BottomSheet';
import { Badge, Button, CopyButton } from '../../../components/ui';
import { DataSummary, DataSummaryRow } from '../../../components/DataSummary';
import type { StakingConfirmDetailsGroup } from './stakingConfirmDetails';

interface StakingConfirmDetailsSheetProps {
    open: boolean;
    onClose: () => void;
    title: string;
    operationLabel: string;
    groups: readonly StakingConfirmDetailsGroup[];
}

export function StakingConfirmDetailsSheet({
    open,
    onClose,
    title,
    operationLabel,
    groups,
}: StakingConfirmDetailsSheetProps) {
    return (
        <BottomSheet
            open={open}
            onClose={onClose}
            title={title}
            subtitle={<Badge variant="accent">{operationLabel}</Badge>}
            footer={
                <Button variant="secondary" fullWidth onClick={onClose}>
                    {i18n.t('common:close')}
                </Button>
            }
            contentClassName="u-overflow-auto u-p-2"
        >
            {groups.length > 0 && (
                <DataSummary>
                    {groups.flatMap((group) =>
                        group.items.map((item) => (
                            <DataSummaryRow
                                key={`${group.title}-${item.label}`}
                                label={item.label}
                                value={
                                    <span class="u-inline-flex u-items-center u-justify-end u-gap-1 u-min-w-0">
                                        {item.badge ? <Badge variant="info">{item.value}</Badge> : item.value}
                                        {item.copyValue && (
                                            <CopyButton
                                                text={item.copyValue}
                                                ariaLabel={i18n.t('common:copyAria', { label: item.label })}
                                                size="sm"
                                            />
                                        )}
                                    </span>
                                }
                                valueRole={item.mono ? 'address' : 'text'}
                            />
                        )),
                    )}
                </DataSummary>
            )}
        </BottomSheet>
    );
}
