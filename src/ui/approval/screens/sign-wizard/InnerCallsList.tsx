import { useDecodeCallData } from '../../../lib/useDecodeCallData';
import { CallSummary } from '../../../components/CallSummary';
import { InnerCallsSheet } from '../../../components/InnerCallsSheet';
import { useTranslation } from '../../../../i18n/useTranslation';
import type { VaultAccountPublicInfo } from '../../../../shared/types';

/** Every call a signature covers, or the arguments of a lone one: none is left for the signer to look for. */
export function InnerCallsList({ methodHex, accounts }: { methodHex: string; accounts: VaultAccountPublicInfo[] }) {
    const { t } = useTranslation('approval');
    const { data, loading, error } = useDecodeCallData(methodHex, t('sign.innerCallsError'));

    const innerCalls = data?.innerCalls ?? [];

    if (error)
        return (
            <div class="sign-card">
                <p class="u-color-3 u-text-sm">{error}</p>
            </div>
        );
    if (loading)
        return (
            <div class="sign-card">
                <p class="u-color-3 u-text-sm">{t('sign.innerCallsLoading')}</p>
            </div>
        );
    if (!data || (innerCalls.length === 0 && data.args.length === 0)) return null;

    return (
        <div class="sign-card">
            {innerCalls.length > 0 ? (
                <InnerCallsSheet root={data} count={innerCalls.length} previewLimit={Infinity} />
            ) : (
                <CallSummary call={data} accounts={accounts} hideHeaderBadge />
            )}
        </div>
    );
}
