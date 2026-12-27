/**
 * Popup screen: Settings — .
 */
import { useState } from 'preact/hooks';
import { push, replace } from '../../lib/navigate';
import { activeAccount, pendingTabVisible, walletState } from '../../lib/store';
import { APP_VERSION, passkeyMethodName } from '../../../shared/constants';
import {
    ShieldIcon,
    ShieldCheckIcon,
    CodeBracketsIcon,
    InfoCircleIcon,
    TrashIcon,
    ChevronRightIcon,
    HelpCircleIcon,
} from '../../components/icons';
import { DEFAULT_STAKING_PREFERENCES, stakingSettingsDesc } from '../../../shared/staking-preferences';
import { Header } from '../../components/Header';
import { EcosystemIcon } from '../../components/EcosystemIcon';
import { useTranslation } from '../../../i18n/useTranslation';
import { canUseSidePanelApi } from '../../lib/ui-mode';
import { BottomSheet } from '../../components/BottomSheet';
import { WALLET_REFERENCE_TOURS } from '../../tour/tourRegistry';
import { requestProductTourReplay } from '../../tour/tourReplay';
import { TOUR_TARGETS } from '../../tour/tourTargets';

import { ListRowButton } from '../../components/SurfaceButton';
type NavigableSettingsTarget =
    | 'accounts'
    | 'settings-security'
    | 'settings-account-backup'
    | 'settings-network'
    | 'settings-staking'
    | 'sites'
    | 'settings-display'
    | 'settings-developer'
    | 'settings-about'
    | 'settings-account-delete';
type SettingsTarget = NavigableSettingsTarget | 'guided-tours';

export function Settings() {
    const { t } = useTranslation('settings');
    const devMode = walletState.value.developerMode;
    const stakingPrefs = walletState.value.stakingPreferences ?? DEFAULT_STAKING_PREFERENCES;
    const [referenceOpen, setReferenceOpen] = useState(false);
    const referenceTours = WALLET_REFERENCE_TOURS.filter(
        ({ tourId }) =>
            (tourId !== 'homeFirstAccount' || Boolean(activeAccount.value)) &&
            (tourId !== 'pending' || pendingTabVisible.value),
    );

    const menuItems: {
        id: SettingsTarget;
        label: string;
        icon: (props: any) => any;
        desc: string;
        accent?: boolean;
        danger?: boolean;
        onSelect?: () => void;
    }[] = [
        {
            id: 'accounts',
            label: t('menu.accounts'),
            desc: t('menu.accountsDesc'),
            icon: ({ size, color }: { size: number; color: string }) => (
                <EcosystemIcon name="accounts" size={size} color={color} strokeWidth={1.8} />
            ),
            onSelect: () => push('accounts'),
        },
        {
            id: 'settings-account-backup',
            label: t('menu.backup'),
            desc: t('menu.backupDesc'),
            icon: ({ size, color }: { size: number; color: string }) => (
                <EcosystemIcon name="backup" size={size} color={color} strokeWidth={2} />
            ),
        },
        {
            id: 'settings-security',
            label: t('menu.security'),
            desc: t('menu.securityDesc', { method: passkeyMethodName(walletState.value.passkeyAuthenticatorType) }),
            icon: ShieldIcon,
        },
        {
            id: 'settings-network',
            label: t('menu.network'),
            desc: t('menu.networkDesc'),
            icon: ({ size, color }: { size: number; color: string }) => (
                <EcosystemIcon name="node" size={size} color={color} strokeWidth={2} />
            ),
        },
        {
            id: 'settings-staking',
            label: t('menu.staking'),
            desc: stakingSettingsDesc(stakingPrefs),
            icon: ShieldCheckIcon,
        },
        {
            id: 'sites',
            label: t('menu.sites'),
            desc: t('menu.sitesDesc'),
            icon: ({ size, color }: { size: number; color: string }) => (
                <EcosystemIcon name="site" size={size} color={color} strokeWidth={2} />
            ),
        },
        {
            id: 'settings-display',
            label: t('menu.appearance'),
            desc: canUseSidePanelApi() ? t('menu.appearanceDescFull') : t('menu.appearanceDescSimple'),
            icon: ({ size, color }: { size: number; color: string }) => (
                <EcosystemIcon name="theme" size={size} color={color} strokeWidth={2} />
            ),
        },
        {
            id: 'settings-developer',
            label: t('menu.developer'),
            desc: devMode ? t('menu.developerDescActive') : t('menu.developerDescInactive'),
            icon: CodeBracketsIcon,
            accent: devMode,
        },
        {
            id: 'guided-tours',
            label: t('tour:reference.title'),
            desc: t('tour:reference.subtitle'),
            icon: HelpCircleIcon,
            onSelect: () => setReferenceOpen(true),
        },
        { id: 'settings-about', label: t('menu.help'), desc: `v${APP_VERSION}`, icon: InfoCircleIcon },
        {
            id: 'settings-account-delete',
            label: t('menu.deleteWallet'),
            desc: t('menu.deleteWalletDesc'),
            icon: TrashIcon,
            danger: true,
        },
    ];
    const menuGroups: Array<{ label: string | null; ids: SettingsTarget[] }> = [
        { label: t('groupWallet'), ids: ['accounts', 'settings-account-backup'] },
        { label: t('groupSecurity'), ids: ['settings-security', 'sites'] },
        { label: t('groupAppearance'), ids: ['settings-display'] },
        { label: t('groupNetwork'), ids: ['settings-network', 'settings-staking'] },
        { label: t('groupAdvanced'), ids: ['settings-developer'] },
        { label: t('groupHelp'), ids: ['guided-tours', 'settings-about'] },
        { label: t('dangerZone'), ids: ['settings-account-delete'] },
    ];

    const renderItem = (item: (typeof menuItems)[number]) => {
        const iconBackground = item.danger ? 'var(--danger-soft)' : item.accent ? 'var(--warning-soft)' : 'var(--bg-3)';
        const iconColor = item.danger ? 'var(--danger)' : item.accent ? 'var(--warning)' : 'var(--text-2)';
        return (
            <ListRowButton
                key={item.id}
                onClick={item.onSelect ?? (() => push(item.id as NavigableSettingsTarget))}
                data-tour-id={item.id === 'guided-tours' ? TOUR_TARGETS.settings.reference : undefined}
            >
                <div
                    class="u-flex-center u-flex-shrink-0 u-r-sm"
                    style={{ width: 32, height: 32, background: iconBackground }}
                >
                    <item.icon size={20} color={iconColor} />
                </div>
                <div class="u-flex-1 u-min-w-0">
                    <div class={item.danger ? 'account-label u-color-danger' : 'account-label'}>{item.label}</div>
                    <div class="option-desc">{item.desc}</div>
                </div>
                <ChevronRightIcon size={14} color="var(--text-3)" />
            </ListRowButton>
        );
    };

    return (
        <div class="screen-body">
            <Header title={t('title')} showBack={false} dataTourId={TOUR_TARGETS.settings.overview} />
            <div class="screen-content u-pb-2">
                {menuGroups.map((group) => {
                    const items = group.ids.map((id) => menuItems.find((item) => item.id === id)!);
                    const isDanger = items.some((item) => item.danger);
                    return (
                        <section key={group.label ?? group.ids.join('-')} class="u-flex-col">
                            {group.label && (
                                <div class={isDanger ? 'section-label u-mt-1 u-color-danger' : 'section-label u-mt-1'}>
                                    {group.label}
                                </div>
                            )}
                            <div class="list-group">{items.map(renderItem)}</div>
                        </section>
                    );
                })}
            </div>
            <BottomSheet
                open={referenceOpen}
                onClose={() => setReferenceOpen(false)}
                title={t('tour:reference.title')}
                subtitle={t('tour:reference.subtitle')}
                closeLabel={t('tour:common.close')}
            >
                <div class="list-group">
                    {referenceTours.map((reference) => (
                        <ListRowButton
                            key={reference.tourId}
                            type="button"
                            onClick={() => {
                                setReferenceOpen(false);
                                replace(reference.rootScreen);
                                requestProductTourReplay(reference.tourId);
                            }}
                        >
                            <div class="u-flex-1 u-min-w-0 u-text-left">
                                <div class="account-label">{t(`tour:${reference.labelKey}`)}</div>
                                <div class="option-desc">{t(`tour:${reference.descriptionKey}`)}</div>
                            </div>
                            <ChevronRightIcon size={14} color="var(--text-3)" />
                        </ListRowButton>
                    ))}
                </div>
            </BottomSheet>
        </div>
    );
}
