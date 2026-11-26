/**
 * Popup screen: Multisig Add.
 */
import { pop, push } from '../../lib/navigate';
import { Header } from '../../components/Header';
import { EcosystemIcon } from '../../components/EcosystemIcon';
import { useTranslation } from '../../../i18n/useTranslation';

import { ListRowButton } from '../../components/SurfaceButton';
export function MultisigAdd() {
    const { t } = useTranslation('accounts');
    return (
        <div class="screen-body">
            <Header title={t('multisig.add.title')} onBack={() => pop()} />
            <div class="screen-content">
                <div class="list-group">
                    <ListRowButton onClick={() => push('multisig-create')}>
                        <div class="add-account-icon">
                            <EcosystemIcon name="multisig-create" size={20} color="currentColor" strokeWidth={2} />
                        </div>
                        <div class="u-text-left">
                            <div class="option-title">{t('multisig.add.createMultisig')}</div>
                            <div class="option-desc">{t('multisig.add.createMultisigDesc')}</div>
                        </div>
                    </ListRowButton>

                    <ListRowButton onClick={() => push('multisig-import-setup')}>
                        <div class="add-account-icon">
                            <EcosystemIcon name="multisig-import" size={20} color="currentColor" strokeWidth={2} />
                        </div>
                        <div class="u-text-left">
                            <div class="option-title">{t('multisig.add.importSetup')}</div>
                            <div class="option-desc">{t('multisig.add.importSetupDesc')}</div>
                        </div>
                    </ListRowButton>
                </div>
            </div>
        </div>
    );
}
