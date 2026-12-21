import { useEffect, useState } from 'preact/hooks';
import { ALPHA_SYMBOL } from '../../../shared/constants';
import { catchDebug } from '../../../shared/logger';
import type { LendingPosition, SubnetMeta } from '../../../shared/types';
import { useTranslation } from '../../../i18n/useTranslation';
import { BottomSheet } from '../../components/BottomSheet';
import { SubnetIcon } from '../../components/SubnetIcon';
import { ListRow } from '../../components/SurfaceButton';
import { sendMessage } from '../../lib/api';
import { maskedValue } from '../../lib/balance-display';
import { displayCurrency, portfolio, showBalances, walletState } from '../../lib/store';

const NO_SUBNETS: ReadonlyMap<number, SubnetMeta> = new Map();

/** What the home's lending figure is made of, one row per position; null says they could not be read. */
export function LendingPositionsSheet({
    open,
    onClose,
    positions,
}: {
    open: boolean;
    onClose: () => void;
    positions: readonly LendingPosition[] | null;
}) {
    const { t } = useTranslation('home');
    const [subnets, setSubnets] = useState(NO_SUBNETS);

    useEffect(() => {
        if (!open) return;
        sendMessage('get_subnet_metadata', {})
            .then((list) => setSubnets(new Map(list.map((subnet) => [subnet.netuid, subnet]))))
            .catch(catchDebug('[LendingPositionsSheet]', 'get_subnet_metadata failed'));
    }, [open]);

    return (
        <BottomSheet open={open} onClose={onClose} title={t('tokenLending')} subtitle={t('lending.valueHint')}>
            {!positions && <p class="u-text-sm u-color-2 u-text-center u-p-4">{t('lending.unavailable')}</p>}
            <div class="list-group">
                {positions?.map(({ side, netuid, taoValue }) => {
                    const subnet = subnets.get(netuid);
                    return (
                        <ListRow key={`${side}:${netuid}`}>
                            <div class="list-row__action">
                                <SubnetIcon
                                    logoUrl={subnet?.logoUrl ?? ''}
                                    tokenSymbol={subnet?.tokenSymbol || ALPHA_SYMBOL}
                                />
                                <div class="u-flex-1 u-min-w-0">
                                    <div class="u-text-base u-role-display truncate">
                                        {subnet?.name ?? `SN${netuid}`}
                                    </div>
                                    <div class="u-text-xs u-color-3">
                                        SN{netuid} · {t(`lending.${side}`)}
                                    </div>
                                </div>
                                <div class="u-text-sm u-role-amount u-nowrap">
                                    {taoValue === null
                                        ? t('portfolio.noValue')
                                        : maskedValue(
                                              showBalances.value,
                                              taoValue,
                                              portfolio.value?.taoPriceInFiat ?? null,
                                              false,
                                              displayCurrency.value,
                                              portfolio.value?.fiatCurrency ?? walletState.value.fiatCurrency,
                                              true,
                                          )}
                                </div>
                            </div>
                        </ListRow>
                    );
                })}
            </div>
            {positions?.some(({ rootBacked }) => rootBacked) && (
                <p class="u-text-xs u-color-3 u-pt-2">{t('lending.rootBackedHint')}</p>
            )}
        </BottomSheet>
    );
}
