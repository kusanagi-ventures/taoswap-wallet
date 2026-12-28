/**
 * Popup screen: Multisig ImportSetup.
 */
import { useState } from 'preact/hooks';
import { Header } from '../../components/Header';
import { Button, Textarea } from '../../components/ui';
import { PasswordInput } from '../../components/PasswordInput';
import { WarningCallout } from '../../components/WarningCallout';
import { sendMessage } from '../../lib/api';
import { pop, push, switchTab } from '../../lib/navigate';
import { selectAccount, updateState } from '../../lib/store';
import { useIsMounted } from '../../lib/useIsMounted';
import { PREFIX } from '../../../background/multisig-sharing';
import { getNetworkChainLabel } from '../../../shared/constants';
import type { ImportMultisigSetupResult, LeftOutPureProxy } from '../../../shared/messages';
import { debug, errDetail } from '../../../shared/logger';
import { useTranslation } from '../../../i18n/useTranslation';

const LEFT_OUT: [LeftOutPureProxy['reason'], string][] = [
    ['controller', 'multisig.importNotControlled'],
    ['terms', 'multisig.importLeftOut'],
    ['unread', 'multisig.importUnread'],
];

const Addresses = ({ of }: { of: string[] }) => (
    <>
        {of.map((address) => (
            <div key={address} class="u-role-address u-break-word">
                {address}
            </div>
        ))}
    </>
);

/** What an import has to say: the network to join, and the pure proxies left out or shared with others. */
function ImportNotes({ state, importedForNetwork, leftOut = [], otherControllers = [] }: ImportMultisigSetupResult) {
    const { t } = useTranslation('accounts');
    const network = importedForNetwork ?? getNetworkChainLabel(state.network.genesisHash);
    return (
        <div class="u-flex-col u-gap-3 u-text-xs u-color-2 u-p-3 u-bg-2 u-r-md u-lh-relaxed">
            <div class="u-role-primary u-color-1 u-text-sm">{t('multisig.importSuccessTitle')}</div>
            {importedForNetwork && <div>{t('multisig.importSuccessDesc', { network })}</div>}
            {otherControllers.map(({ address, controllers }) => (
                <div key={address} class="u-flex-col u-gap-1">
                    <WarningCallout messages={[t('multisig.importOtherControllers', { address })]} />
                    <Addresses of={controllers} />
                </div>
            ))}
            {LEFT_OUT.map(([reason, text]) => {
                const addresses = leftOut.filter((pure) => pure.reason === reason).map(({ address }) => address);
                return addresses.length === 0 ? null : (
                    <div key={reason} class="u-flex-col u-gap-1">
                        <div>{t(text, { network })}</div>
                        <Addresses of={addresses} />
                    </div>
                );
            })}
        </div>
    );
}

export function MultisigImportSetup() {
    const { t } = useTranslation('accounts');
    const isMounted = useIsMounted();
    const [encryptedData, setEncryptedData] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [passphrase, setPassphrase] = useState('');
    const [noted, setNoted] = useState<ImportMultisigSetupResult | null>(null);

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
            if (!isMounted()) return;

            if (result.importedForNetwork || result.leftOut || result.otherControllers) {
                setNoted(result);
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
                {noted ? (
                    <ImportNotes {...noted} />
                ) : (
                    <>
                        <div class="u-text-xs u-color-2 u-p-3 u-bg-2 u-r-md  u-lh-relaxed">
                            <div class="u-role-primary u-mb-2 u-color-1 u-text-sm">{t('multisig.importInfoTitle')}</div>
                            <div class="u-flex-col u-gap-1">
                                <div>· {t('multisig.importInfo1')}</div>
                                <div>· {t('multisig.importInfo2')}</div>
                                <div>· {t('multisig.importInfo3')}</div>
                            </div>
                        </div>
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
                            <p class="u-text-xs u-color-2 u-m-0">{t('multisig.importNames')}</p>
                            {error && <p class="u-color-3">{error}</p>}
                        </div>
                    </>
                )}
            </div>
            <div class="screen-footer">
                {noted ? (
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
