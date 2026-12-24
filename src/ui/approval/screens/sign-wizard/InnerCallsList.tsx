import type { DecodeResult } from '../../../lib/useDecodeCallData';
import { hasOwnArgs } from '../../../lib/format';
import { CallSummary } from '../../../components/CallSummary';
import { DataSummary } from '../../../components/DataSummary';
import { InnerCallsSheet } from '../../../components/InnerCallsSheet';
import { Button } from '../../../components/ui';
import { useTranslation } from '../../../../i18n/useTranslation';
import type { VaultAccountPublicInfo } from '../../../../shared/types';

/** Every call a signature covers and the arguments beside them: none is left for the signer to look for. */
export function InnerCallsList({ calls, accounts }: { calls: DecodeResult; accounts: VaultAccountPublicInfo[] }) {
    const { t } = useTranslation('approval');
    const { data, loading, error, retry } = calls;

    const innerCalls = data?.innerCalls ?? [];

    if (error)
        return (
            <div class="sign-card u-flex u-items-center u-justify-between u-gap-2">
                <p class="u-color-3 u-text-sm">{error}</p>
                <Button variant="secondary" size="sm" onClick={retry}>
                    {t('retry')}
                </Button>
            </div>
        );
    if (loading)
        return (
            <div class="sign-card">
                <p class="u-color-3 u-text-sm">{t('sign.innerCallsLoading')}</p>
            </div>
        );
    if (!data || (innerCalls.length === 0 && data.args.length === 0)) return null;

    if (innerCalls.length === 0)
        return (
            <div class="sign-card">
                <CallSummary call={data} accounts={accounts} hideHeaderBadge />
            </div>
        );

    return (
        <div class="sign-card">
            {hasOwnArgs(data) && (
                <DataSummary>
                    <CallSummary call={data} accounts={accounts} hideHeaderBadge presentation="data-summary" />
                </DataSummary>
            )}
            <InnerCallsSheet root={data} count={innerCalls.length} previewLimit={Infinity} />
        </div>
    );
}
