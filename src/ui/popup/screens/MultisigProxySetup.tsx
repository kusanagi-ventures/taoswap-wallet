/**
 * Popup screen: Multisig Proxy Setup — navigation hub for proxy and pure-proxy flows.
 */
import { useState } from 'preact/hooks';
import { Header } from '../../components/Header';
import { Button, Identicon } from '../../components/ui';
import { pop, push } from '../../lib/navigate';
import {
    pureProxySetupMultisigAddress,
    pureProxySetupPrefill,
    walletState,
    createProxyPrefilledReal,
    proxyImportPrefilledReal,
    createProxyLockedReal,
    proxyImportLockedMode,
} from '../../lib/store';
import { TruncatedAddress } from '../../components/TruncatedAddress';
import { isMultisig } from '../../../shared/types';
import { SegmentedControl } from '../../components/SegmentedControl';
import { useTranslation } from '../../../i18n/useTranslation';
import { PickerDisplay } from '../../components/SurfaceButton';

type ProxyKind = 'regular' | 'pure';

export function MultisigProxySetup() {
    const { t } = useTranslation('accounts');
    const [proxyKind, setProxyKind] = useState<ProxyKind>('regular');

    const PROXY_KIND_OPTIONS = [
        { value: 'regular' as ProxyKind, label: t('multisig.proxyKindProxy') },
        { value: 'pure' as ProxyKind, label: t('multisig.proxyKindPure') },
    ] as const;

    const state = walletState.value;
    const multisigAddress = pureProxySetupMultisigAddress.value;
    const accounts = state?.accounts ?? [];
    const multisigAccount = multisigAddress ? accounts.find((a) => a.address === multisigAddress) : null;
    const multisigAsMultisig = multisigAccount && isMultisig(multisigAccount) ? multisigAccount : null;

    if (!multisigAddress) {
        return (
            <div class="screen-body">
                <Header title={t('multisig.proxySetupTitle')} onBack={() => pop()} />
                <div class="screen-content u-flex-center">
                    <div class="u-color-3">{t('multisig.noMultisigAddress')}</div>
                    <Button fullWidth variant="primary" onClick={() => pop()}>
                        {t('common:back')}
                    </Button>
                </div>
            </div>
        );
    }

    if (!multisigAsMultisig) {
        return (
            <div class="screen-body">
                <Header title={t('multisig.proxySetupTitle')} onBack={() => pop()} />
                <div class="screen-content u-flex-center">
                    <div class="u-color-3">{t('multisig.multisigNotFound')}</div>
                    <Button fullWidth variant="primary" onClick={() => pop()}>
                        {t('common:back')}
                    </Button>
                </div>
            </div>
        );
    }

    return (
        <div class="screen-body">
            <Header
                title={t('multisig.proxySetupTitle')}
                onBack={() => {
                    pureProxySetupMultisigAddress.value = '';
                    pop();
                }}
            />
            <div class="screen-content">
                <div class="u-flex-col u-gap-4">
                    <div>
                        <label class="form-label form-label--emphasis">{t('multisig.multisigFieldLabel')}</label>
                        <PickerDisplay surface="control">
                            <Identicon address={multisigAddress} size={28} />
                            <div class="u-flex-1 u-min-w-0">
                                <div class="account-label truncate">
                                    {multisigAccount?.label ?? t('multisig.multisigFieldLabel')}
                                </div>
                                <TruncatedAddress address={multisigAddress} class="account-address" />
                            </div>
                        </PickerDisplay>
                    </div>

                    <SegmentedControl options={PROXY_KIND_OPTIONS} value={proxyKind} onChange={setProxyKind} />

                    {proxyKind === 'regular' && (
                        <div class="u-flex-col u-gap-4 u-mt-2">
                            <div class="description-text">{t('multisig.regularProxyDesc')}</div>
                            <Button
                                fullWidth
                                variant="primary"
                                onClick={() => {
                                    createProxyPrefilledReal.value = multisigAddress;
                                    createProxyLockedReal.value = true;
                                    push('proxy-create');
                                }}
                            >
                                {t('multisig.createNewProxy')}
                            </Button>
                            <Button
                                fullWidth
                                variant="secondary"
                                onClick={() => {
                                    proxyImportPrefilledReal.value = multisigAddress;
                                    proxyImportLockedMode.value = 'proxy';
                                    push('proxy-import');
                                }}
                            >
                                {t('multisig.importExistingProxy')}
                            </Button>
                        </div>
                    )}

                    {proxyKind === 'pure' && (
                        <div class="u-flex-col u-gap-4 u-mt-2">
                            <div class="description-text">{t('multisig.pureProxyDesc')}</div>
                            <Button
                                fullWidth
                                variant="primary"
                                onClick={() => {
                                    pureProxySetupMultisigAddress.value = multisigAddress;
                                    pureProxySetupPrefill.value = { mode: 'create' };
                                    push('pure-proxy-create');
                                }}
                            >
                                {t('multisig.createNewPureProxy')}
                            </Button>
                            <Button
                                fullWidth
                                variant="secondary"
                                onClick={() => {
                                    proxyImportLockedMode.value = 'pure';
                                    push('proxy-import');
                                }}
                            >
                                {t('multisig.importPureProxy')}
                            </Button>
                            <Button
                                fullWidth
                                variant="secondary"
                                onClick={() => {
                                    pureProxySetupMultisigAddress.value = multisigAddress;
                                    pureProxySetupPrefill.value = { mode: 'existing' };
                                    push('pure-proxy-create');
                                }}
                            >
                                {t('multisig.attachFromSignatory')}
                            </Button>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
