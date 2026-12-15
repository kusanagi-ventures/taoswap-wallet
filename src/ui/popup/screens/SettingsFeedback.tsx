/**
 * Popup screen: Settings — Feedback.
 */
import { Header } from '../../components/Header';
import { EcosystemIcon } from '../../components/EcosystemIcon';
import { DiscordIcon, ExternalLinkIcon, StarIcon } from '../../components/icons';
import {
    FEEDBACK_DISCORD_URL,
    FEEDBACK_EMAIL_ADDRESS,
    FEEDBACK_EMAIL_URL,
    STORE_REVIEW_URL,
} from '../../../shared/links';
import { useTranslation } from '../../../i18n/useTranslation';

export function SettingsFeedback() {
    const { t } = useTranslation('settings');

    return (
        <div class="screen-body">
            <Header title={t('feedback.title')} />
            <div class="screen-content">
                <p class="sheet-text u-m-0">{t('feedback.description')}</p>
                <div class="list-group">
                    {STORE_REVIEW_URL && (
                        <a
                            href={STORE_REVIEW_URL}
                            target="_blank"
                            rel="noopener noreferrer"
                            class="list-row"
                            data-surface="row"
                            data-interactive="true"
                            style={{ textDecoration: 'none', color: 'inherit' }}
                        >
                            <StarIcon size={20} color="var(--text-2)" />
                            <div class="u-flex-1 u-min-w-0">
                                <div class="account-label">{t('help.leaveReview')}</div>
                                <div class="option-desc">Chrome Web Store</div>
                            </div>
                            <ExternalLinkIcon size={12} color="var(--text-3)" />
                        </a>
                    )}
                    <a
                        href={FEEDBACK_DISCORD_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        class="list-row"
                        data-surface="row"
                        data-interactive="true"
                        style={{ textDecoration: 'none', color: 'inherit' }}
                    >
                        <DiscordIcon size={20} color="var(--text-2)" />
                        <div class="u-flex-1 u-min-w-0">
                            <div class="account-label">{t('feedback.discord')}</div>
                            <div class="option-desc">{t('feedback.discordDesc')}</div>
                        </div>
                        <ExternalLinkIcon size={12} color="var(--text-3)" />
                    </a>
                    <a
                        href={FEEDBACK_EMAIL_URL}
                        class="list-row"
                        data-surface="row"
                        data-interactive="true"
                        style={{ textDecoration: 'none', color: 'inherit' }}
                    >
                        <EcosystemIcon name="feedback" size={20} color="var(--text-2)" strokeWidth={2} />
                        <div class="u-flex-1 u-min-w-0">
                            <div class="account-label">{t('feedback.email')}</div>
                            <div class="option-desc">{FEEDBACK_EMAIL_ADDRESS}</div>
                        </div>
                    </a>
                </div>
            </div>
        </div>
    );
}
