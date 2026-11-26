/**
 * Popup screen: Settings — Help.
 */
import { Header } from '../../components/Header';
import { EcosystemIcon } from '../../components/EcosystemIcon';
import { WalletAltIcon, GlobeIcon, ExternalLinkIcon, ChevronRightIcon, StarIcon } from '../../components/icons';
import { webext } from '../../../platform/browser';
import { APP_VERSION } from '../../../shared/constants';
import { TAO_APP_BASE_URL, TAO_APP_WALLET_URL, TAO_APP_PRIVACY_URL, TAO_APP_REVIEW_URL } from '../../../shared/links';
import { useTranslation } from '../../../i18n/useTranslation';
import { push } from '../../lib/navigate';

import { ListRowButton } from '../../components/SurfaceButton';
type AboutLink = {
    href: string;
    title: string;
    subtitle: string;
    icon: 'globe' | 'wallet' | 'shieldCheck' | 'star';
};

const ABOUT_LINKS_RAW: AboutLink[] = [
    { href: TAO_APP_BASE_URL, title: 'www.tao.app', subtitle: '', icon: 'globe' },
    { href: TAO_APP_WALLET_URL, title: 'wallet.tao.app', subtitle: '', icon: 'wallet' },
    { href: TAO_APP_PRIVACY_URL, title: '', subtitle: '', icon: 'shieldCheck' },
];

function LinkCardIcon({ kind }: { kind: AboutLink['icon'] }) {
    if (kind === 'star') return <StarIcon size={20} color="var(--accent)" />;
    if (kind === 'shieldCheck') {
        return <EcosystemIcon name="document" size={20} color="var(--accent)" strokeWidth={2} />;
    }
    if (kind === 'wallet') {
        return <WalletAltIcon size={20} color="var(--accent)" />;
    }
    return <GlobeIcon size={20} color="var(--accent)" />;
}

export function SettingsAbout() {
    const { t } = useTranslation('settings');
    const iconUrl = webext.runtime.getURL('icons/icon-128.png');

    const ABOUT_LINKS: AboutLink[] = [
        { ...ABOUT_LINKS_RAW[0], subtitle: t('help.taoAppSubtitle') },
        { ...ABOUT_LINKS_RAW[1], subtitle: t('help.walletSubtitle') },
        { ...ABOUT_LINKS_RAW[2], title: t('help.privacyPolicy'), subtitle: t('help.privacySubtitle') },
        { href: TAO_APP_REVIEW_URL, title: t('help.leaveReview'), subtitle: 'Chrome Web Store', icon: 'star' },
    ];

    return (
        <div class="screen-body">
            <Header title={t('help.title')} />
            <div class="screen-content">
                <div class="u-flex-col u-gap-2 u-items-center u-py-2">
                    <img src={iconUrl} alt={t('help.appName')} width={64} height={64} class="u-r-lg" />
                    <div class="u-text-center">
                        <div class="u-role-primary u-text-lg">{t('help.appName')}</div>
                        <div class="option-desc" style={{ marginTop: 'var(--sp-micro)' }}>
                            v{APP_VERSION}
                        </div>
                    </div>
                </div>

                <div class="u-flex-col u-gap-2 u-w-full u-text-center">
                    <p class="u-text-xs u-color-2 u-lh-relaxed u-m-0">{t('help.descriptionP1')}</p>
                    <p class="u-text-xs u-color-2 u-lh-relaxed u-m-0">{t('help.descriptionP2')}</p>
                    <p class="u-text-xs u-color-2 u-lh-relaxed u-m-0">{t('help.descriptionP3')}</p>
                    <p class="u-text-xs u-color-2 u-lh-relaxed u-m-0">{t('help.descriptionP4')}</p>
                </div>

                <div class="list-group u-w-full">
                    {ABOUT_LINKS.map((link) => (
                        <a
                            key={link.href}
                            href={link.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            class="list-row"
                            data-surface="row"
                            data-interactive="true"
                            style={{ textDecoration: 'none', color: 'inherit' }}
                        >
                            <LinkCardIcon kind={link.icon} />
                            <div class="u-flex-1 u-min-w-0">
                                <div class="account-label">{link.title}</div>
                                <div class="option-desc">{link.subtitle}</div>
                            </div>
                            <ExternalLinkIcon size={12} color="var(--text-3)" />
                        </a>
                    ))}
                    <ListRowButton type="button" onClick={() => push('settings-feedback')}>
                        <EcosystemIcon name="feedback" size={20} color="var(--accent)" strokeWidth={2} />
                        <div class="u-flex-1 u-min-w-0">
                            <div class="account-label">{t('menu.feedback')}</div>
                            <div class="option-desc">{t('menu.feedbackDesc')}</div>
                        </div>
                        <ChevronRightIcon size={14} color="var(--text-3)" />
                    </ListRowButton>
                </div>
            </div>
        </div>
    );
}
