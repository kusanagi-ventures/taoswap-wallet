/**
 * Popup screen: AddAccount.
 */
import { push } from '../../lib/navigate';
import { Header } from '../../components/Header';
import { EcosystemIcon } from '../../components/EcosystemIcon';
import { MultisigGroupIcon, LedgerIcon, VaultIcon } from '../../components/icons';
import { useTranslation } from '../../../i18n/useTranslation';

import { ListRowButton } from '../../components/SurfaceButton';
export function AddAccount() {
    const { t } = useTranslation('accounts');
    return (
        <div class="screen-body">
            <Header title={t('add.title')} />
            <div class="screen-content add-account-groups">
                <div class="section-label add-account-group-label">{t('add.standardAccounts')}</div>
                <div class="list-group">
                    <ListRowButton onClick={() => push('account-generate')}>
                        <div class="add-account-icon">
                            <EcosystemIcon name="create-account" size={20} color="var(--accent)" strokeWidth={2} />
                        </div>
                        <div>
                            <div class="option-title">{t('add.generateNew')}</div>
                            <div class="option-desc">{t('add.generateNewDesc')}</div>
                        </div>
                    </ListRowButton>
                    <ListRowButton onClick={() => push('account-import')}>
                        <div class="add-account-icon">
                            <EcosystemIcon name="import-account" size={20} color="var(--accent)" strokeWidth={2} />
                        </div>
                        <div>
                            <div class="option-title">{t('add.importExisting')}</div>
                            <div class="option-desc">{t('add.importExistingDesc')}</div>
                        </div>
                    </ListRowButton>
                    <ListRowButton onClick={() => push('watch-add')}>
                        <div class="add-account-icon">
                            <EcosystemIcon name="watch-only" size={20} color="var(--accent)" strokeWidth={2} />
                        </div>
                        <div>
                            <div class="option-title">{t('add.watchOnlyShort')}</div>
                            <div class="option-desc">{t('add.watchOnlyDescShort')}</div>
                        </div>
                    </ListRowButton>
                </div>

                <div class="section-label add-account-group-label">{t('add.advanced')}</div>
                <div class="list-group">
                    <ListRowButton onClick={() => push('proxy-add')}>
                        <div class="add-account-icon">
                            <EcosystemIcon name="proxy" size={20} color="var(--accent)" strokeWidth={1.8} />
                        </div>
                        <div>
                            <div class="option-title">{t('add.addProxy')}</div>
                            <div class="option-desc">{t('add.addProxyDesc')}</div>
                        </div>
                    </ListRowButton>
                    <ListRowButton onClick={() => push('multisig-add')}>
                        <div class="add-account-icon add-account-icon--multisig">
                            <MultisigGroupIcon size={20} color="var(--multisig)" />
                        </div>
                        <div class="u-text-left">
                            <div class="option-title">{t('add.addMultisig')}</div>
                            <div class="option-desc">{t('add.addMultisigDesc')}</div>
                        </div>
                    </ListRowButton>
                </div>

                <div class="section-label add-account-group-label">{t('add.externalSigners')}</div>
                <div class="list-group">
                    <ListRowButton onClick={() => push('account-ledger')}>
                        <div class="add-account-icon add-account-icon--ledger">
                            <LedgerIcon size={20} />
                        </div>
                        <div class="u-text-left">
                            <div class="option-title">{t('add.ledger')}</div>
                            <div class="option-desc">{t('add.connectLedgerDesc')}</div>
                        </div>
                    </ListRowButton>
                    <ListRowButton onClick={() => push('account-vault')}>
                        <div class="add-account-icon add-account-icon--vault">
                            <VaultIcon size={20} color="var(--vault)" />
                        </div>
                        <div class="u-text-left">
                            <div class="option-title">{t('add.polkadotVault')}</div>
                            <div class="option-desc">{t('add.polkadotVaultDesc')}</div>
                        </div>
                    </ListRowButton>
                </div>
            </div>
        </div>
    );
}
