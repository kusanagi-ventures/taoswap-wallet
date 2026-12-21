import { useDecodeCallData } from '../../../lib/useDecodeCallData';
import { InnerCallsSheet } from '../../../components/InnerCallsSheet';
import { useTranslation } from '../../../../i18n/useTranslation';

/** Every call a signature covers: none is left for the signer to look for. */
export function InnerCallsList({ methodHex }: { methodHex: string }) {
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
    if (innerCalls.length === 0) return null;

    return (
        <div class="sign-card">
            <InnerCallsSheet root={data!} count={innerCalls.length} previewLimit={Infinity} />
        </div>
    );
}
