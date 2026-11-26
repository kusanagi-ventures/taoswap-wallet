/**
 * Metadata export sheet for pure proxy accounts.
 */
import { BottomSheet } from '../../components/BottomSheet';
import { Button, CopyButton } from '../../components/ui';
import { formatExtrinsicIndexDecimal } from '../../lib/format';
import { formatPureProxyMetaForExport } from '../../../shared/utils';
import type { PureProxyMeta } from '../../../shared/types';
import { i18n } from '../../../i18n';

interface PureProxyMetaExportProps {
    open: boolean;
    onClose: () => void;
    address: string;
    meta: PureProxyMeta;
    onError?: (msg: string) => void;
}

export function PureProxyMetaExport({ open, onClose, address, meta, onError }: PureProxyMetaExportProps) {
    return (
        <BottomSheet open={open} onClose={onClose} title={i18n.t('accounts:pureProxy.exportMetadataTitle')}>
            <div class="u-flex-col u-gap-3">
                <div class="u-flex u-items-center u-gap-2">
                    <span class="detail-label">{i18n.t('common:address')}</span>
                    <span class="u-flex-1 u-min-w-0 truncate u-role-address u-text-sm u-color-1">{address}</span>
                </div>
                <div class="u-flex u-items-center u-gap-2">
                    <span class="detail-label">{i18n.t('accounts:pureProxy.metaSpawner')}</span>
                    <span class="u-flex-1 u-min-w-0 truncate u-role-address u-text-sm u-color-1">{meta.spawner}</span>
                </div>
                <div class="u-flex u-items-center u-gap-2">
                    <span class="detail-label">{i18n.t('common:pending.proxyType')}</span>
                    <span class="u-flex-1 u-min-w-0 u-role-address u-text-sm u-color-1">{meta.proxyType}</span>
                </div>
                <div class="u-flex u-items-center u-gap-2">
                    <span class="detail-label">{i18n.t('accounts:pureProxy.metaSpawnerIndex')}</span>
                    <span class="u-flex-1 u-min-w-0 u-role-address u-text-sm u-color-1">{meta.spawnerIndex}</span>
                </div>
                <div class="u-flex u-items-center u-gap-2">
                    <span class="detail-label">{i18n.t('accounts:pureProxy.metaCreationHeight')}</span>
                    <span class="u-flex-1 u-min-w-0 u-role-address u-text-sm u-color-1">{meta.creationHeight}</span>
                </div>
                <div class="u-flex u-items-center u-gap-2">
                    <span class="detail-label">{i18n.t('accounts:pureProxy.metaExtrinsicIndex')}</span>
                    <span class="u-flex-1 u-min-w-0 u-role-address u-text-sm u-color-1">
                        {formatExtrinsicIndexDecimal(meta.creationExtrinsicIndex)}
                    </span>
                </div>
            </div>
            <div class="u-flex u-items-center u-gap-3 u-mt-4">
                <CopyButton
                    prominent
                    text={formatPureProxyMetaForExport(meta, address)}
                    label={i18n.t('common:copy')}
                    copiedLabel={i18n.t('common:copied')}
                    onCopyError={() => onError?.('Failed to copy')}
                    ariaLabel={i18n.t('accounts:pureProxy.copyMetadataAriaLabel')}
                />
                <Button variant="primary" fullWidth onClick={onClose}>
                    {i18n.t('common:done')}
                </Button>
            </div>
        </BottomSheet>
    );
}
