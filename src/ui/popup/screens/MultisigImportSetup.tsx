/**
 * Popup screen: Multisig ImportSetup.
 */
import { useState } from 'preact/hooks';
import { Header } from '../../components/Header';
import { Button, Textarea } from '../../components/ui';
import { PasswordInput } from '../../components/PasswordInput';
import { sendMessage } from '../../lib/api';
import { pop, push, switchTab } from '../../lib/navigate';
import { selectAccount, updateState } from '../../lib/store';
import { PREFIX } from '../../../background/multisig-sharing';
import { debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';

export function MultisigImportSetup() {
    const { t } = useTranslation('accounts');
    const [encryptedData, setEncryptedData] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [passphrase, setPassphrase] = useState('');
    const [importedForNetwork, setImportedForNetwork] = useState<string | null>(null);

    const trimmedData = encryptedData.trim();
    const canImport = trimmedData.startsWith(PREFIX) && passphrase.trim().length > 0;

    const handleImport = async () => {
        if (!canImport || loading) return;
        setLoading(true);
        setError(null);
        try {
            const result = await sendMessage('import_multisig_setup', {
                encryptedData: trimmedData,
                passphrase: passphrase.trim(),
            });
            updateState(result.state);

            if (result.importedForNetwork) {
                setImportedForNetwork(result.importedForNetwork);
                return;
            }

            const afterPrefix = trimmedData.slice(PREFIX.length);
            const colonIdx = afterPrefix.indexOf(':');
            if (colonIdx > 0) {
                const multisigAddress = afterPrefix.slice(0, colonIdx);
                selectAccount(multisigAddress);
                switchTab('home');
                push('multisig-details');
            } else {
                switchTab('home');
            }
        } catch (err) {
            debug('[MultisigImport]', 'import multisig setup failed', errDetail(err));
            const msg = (err as Error).message;
            setError(msg);
        } finally {
            setLoading(false);
        }
    };

    return (
        <div class="screen-body">
            <Header title={t('multisig.importTitle')} onBack={() => pop()} />
            <div class="screen-content">
                <div class="u-text-xs u-color-2 u-p-3 u-bg-2 u-r-md  u-lh-relaxed">
                    <div class="u-role-primary u-mb-2 u-color-1 u-text-sm">{t('multisig.importInfoTitle')}</div>
                    <div class="u-flex-col u-gap-1">
                        <div>· {t('multisig.importInfo1')}</div>
                        <div>· {t('multisig.importInfo2')}</div>
                        <div>· {t('multisig.importInfo3')}</div>
                    </div>
                </div>

                {importedForNetwork ? (
                    <div class="u-flex-col u-gap-4">
                        <div class="u-text-xs u-color-2 u-p-3 u-bg-2 u-r-md  u-lh-relaxed">
                            <div class="u-role-primary u-mb-1 u-color-1 u-text-sm">
                                {t('multisig.importSuccessTitle')}
                            </div>
                            <div>{t('multisig.importSuccessDesc', { network: importedForNetwork })}</div>
                        </div>
                    </div>
                ) : (
                    <>
                        <div class="u-flex-col u-gap-4">
                            <Textarea
                                placeholder={t('multisig.importPastePlaceholder', { prefix: PREFIX })}
                                value={encryptedData}
                                onInput={(e: Event) => {
                                    setEncryptedData((e.target as HTMLTextAreaElement).value);
                                    setError(null);
                                }}
                                rows={6}
                                autoSize={false}
                                textareaClass="u-role-address"
                                style={{ fontSize: 'var(--fs-sm)', minHeight: '120px' }}
                            />
                            <PasswordInput
                                value={passphrase}
                                onInput={setPassphrase}
                                placeholder={t('multisig.importPassphrasePlaceholder')}
                                onEnter={handleImport}
                            />
                            {error && <p class="u-color-3">{error}</p>}
                        </div>
                    </>
                )}
            </div>
            <div class="screen-footer">
                {importedForNetwork ? (
                    <Button fullWidth variant="secondary" onClick={() => switchTab('home')}>
                        {t('multisig.importDone')}
                    </Button>
                ) : (
                    <Button variant="primary" fullWidth disabled={!canImport || loading} onClick={handleImport}>
                        {loading ? t('multisig.importing') : t('multisig.importButton')}
                    </Button>
                )}
            </div>
        </div>
    );
}
