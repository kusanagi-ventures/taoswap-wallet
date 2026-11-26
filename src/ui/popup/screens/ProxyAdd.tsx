/**
 * Popup screen: ProxyAdd.
 */
import { pop, push } from '../../lib/navigate';
import { Header } from '../../components/Header';
import { PlusCircleIcon, DownloadIcon, SearchIcon } from '../../components/icons';
import {
    pureProxySetupMultisigAddress,
    pureProxySetupPrefill,
    createProxyLockedReal,
    proxyImportLockedMode,
} from '../../lib/store';
import { useTranslation } from '../../../i18n/useTranslation';

import { ListRowButton } from '../../components/SurfaceButton';
export function ProxyAdd() {
    const { t } = useTranslation('accounts');
    return (
        <div class="screen-body">
            <Header title={t('proxy.add.title')} onBack={() => pop()} />
            <div class="screen-content">
                <div class="list-group">
                    <ListRowButton
                        onClick={() => {
                            createProxyLockedReal.value = false;
                            push('proxy-create');
                        }}
                    >
                        <div class="add-account-icon">
                            <PlusCircleIcon size={20} />
                        </div>
                        <div class="u-text-left">
                            <div class="option-title">{t('proxy.add.createProxy')}</div>
                            <div class="option-desc">{t('proxy.add.createProxyDesc')}</div>
                        </div>
                    </ListRowButton>

                    <ListRowButton
                        onClick={() => {
                            pureProxySetupMultisigAddress.value = '';
                            pureProxySetupPrefill.value = null;
                            push('pure-proxy-create');
                        }}
                    >
                        <div class="add-account-icon">
                            <PlusCircleIcon size={20} />
                        </div>
                        <div class="u-text-left">
                            <div class="option-title">{t('proxy.add.createPureProxy')}</div>
                            <div class="option-desc">{t('proxy.add.createPureProxyDesc')}</div>
                        </div>
                    </ListRowButton>

                    <ListRowButton
                        onClick={() => {
                            proxyImportLockedMode.value = null;
                            push('proxy-import');
                        }}
                    >
                        <div class="add-account-icon">
                            <DownloadIcon size={20} />
                        </div>
                        <div class="u-text-left">
                            <div class="option-title">{t('proxy.add.importProxy')}</div>
                            <div class="option-desc">{t('proxy.add.importProxyDesc')}</div>
                        </div>
                    </ListRowButton>

                    <ListRowButton onClick={() => push('proxy-discover')}>
                        <div class="add-account-icon">
                            <SearchIcon size={20} />
                        </div>
                        <div class="u-text-left">
                            <div class="option-title">{t('proxy.add.discoverDelegates')}</div>
                            <div class="option-desc">{t('proxy.add.discoverDelegatesDesc')}</div>
                        </div>
                    </ListRowButton>
                </div>
            </div>
        </div>
    );
}
