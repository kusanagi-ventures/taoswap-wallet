import { useState, useEffect, useCallback, useMemo } from 'preact/hooks';
import { sendMessage } from '../../lib/api';
import { subnetDetailPrefill, walletState } from '../../lib/store';
import { parseSubnetDetailRouteParams } from '../lib/subnetDetailRoute';
import { openStakingEntry } from '../../lib/staking-navigation';
import { useFavoriteSubnets } from '../../lib/useFavoriteSubnets';
import { useTranslation } from '../../../i18n/useTranslation';
import { Header } from '../../components/Header';
import { FavoriteStarButton } from '../../components/FavoriteStarButton';
import { OrbitSpinner, Button, CopyButton } from '../../components/ui';
import { SubnetIcon, SubnetOwnerIcon } from '../../components/SubnetIcon';
import { ChangeBadge } from '../../components/ChangeBadge';
import { GitHubIcon, DiscordIcon, GlobeIcon } from '../../components/icons';
import { formatTaoAbbreviated, formatTaoPriceCompact, truncateMiddle } from '../../lib/format';
import { ROOT_SUBNET } from '../../../shared/constants';
import { safeIdentityUrl } from '../../../shared/identity-links';
import type { SubnetDetailData } from '../../../shared/messages';
import { debug, errDetail } from '../../../shared/logger';

export function SubnetDetail() {
    const { t, language } = useTranslation('subnetDetail');
    const genesisHash = walletState.value.network.genesisHash;
    const { isFavorite, toggleFavorite } = useFavoriteSubnets(genesisHash);
    // A link opened from outside carries the subnet number in the URL. The in-memory prefill from
    // Discover always wins; the memo keeps the fallback a stable object so it cannot churn effects.
    const routePrefill = useMemo(() => parseSubnetDetailRouteParams(window.location.search), []);
    const prefill = subnetDetailPrefill.value ?? routePrefill;
    const prefillNetuid = prefill?.netuid;
    const prefillPriceTao = prefill?.priceTao;
    const prefillSelectedChangePeriod = prefill?.selectedChangePeriod;
    const prefillSelectedChangePct = prefill?.selectedChangePct;
    const prefillEmissionPct = prefill?.emissionPct;
    const [data, setData] = useState<SubnetDetailData | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const fetchData = useCallback(async () => {
        if (prefillNetuid === undefined || prefillSelectedChangePeriod === undefined) {
            setError(t('errorNoSubnetSelected'));
            setLoading(false);
            return;
        }
        try {
            const result = await sendMessage('get_subnet_detail', {
                netuid: prefillNetuid,
                priceTao: prefillPriceTao ?? null,
                selectedChangePeriod: prefillSelectedChangePeriod,
                selectedChangePct: prefillSelectedChangePct ?? null,
                emissionPct: prefillEmissionPct ?? null,
            });
            setData(result);
            setError(null);
        } catch (err) {
            debug('[SubnetDetail]', 'fetch failed', errDetail(err));
            setError(t('errorLoading'));
        } finally {
            setLoading(false);
        }
    }, [
        language,
        prefillNetuid,
        prefillPriceTao,
        prefillSelectedChangePeriod,
        prefillSelectedChangePct,
        prefillEmissionPct,
    ]);

    useEffect(() => {
        setLoading(true);
        fetchData();
    }, [fetchData]);

    function handleStake() {
        if (!data) return;
        openStakingEntry({ operation: 'stake', netuid: data.netuid, navigation: 'preserve-history' });
    }

    if (loading) {
        return (
            <div class="screen-body">
                <Header title={t('title')} />
                <div class="screen-content u-flex u-items-center u-justify-center">
                    <OrbitSpinner />
                </div>
            </div>
        );
    }

    if (error || !data) {
        return (
            <div class="screen-body">
                <Header title={t('title')} />
                <div class="screen-content u-flex u-flex-col u-items-center u-justify-center u-gap-3 u-py-8">
                    <p class="u-color-3">{error ?? t('errorLoading')}</p>
                    <Button variant="ghost" size="sm" onClick={() => void fetchData()}>
                        {t('tryAgain')}
                    </Button>
                </div>
            </div>
        );
    }

    return (
        <div class="screen-body">
            <Header title={t('title')} />
            <div class="screen-content u-flex u-flex-col subnet-detail-page">
                {/* About card */}
                <div class="card card--has-badge u-flex u-flex-col u-gap-3">
                    <span class="card__badge card__badge--left">{t('section.about')}</span>
                    <div class="u-flex u-items-center u-gap-2">
                        <SubnetIcon logoUrl={data.logoUrl ?? ''} tokenSymbol={data.tokenSymbol} xl />
                        <div class="u-flex u-flex-col u-flex-1 u-min-w-0 subnet-detail-about-meta">
                            <div class="u-flex u-items-center u-justify-between">
                                <span class="u-role-primary subnet-detail-about-name">{data.name}</span>
                                <span class="subnet-detail-watchlist-action">
                                    <span class="u-text-sm u-color-3">
                                        {isFavorite(data.netuid)
                                            ? t('discover:watchlist.remove')
                                            : t('discover:watchlist.add')}
                                    </span>
                                    <FavoriteStarButton
                                        netuid={data.netuid}
                                        isFavorite={isFavorite(data.netuid)}
                                        onToggle={toggleFavorite}
                                        size={18}
                                    />
                                </span>
                            </div>
                            <div class="u-flex u-items-center u-justify-between">
                                <span class="u-color-3">{t('field.subnetNumber', { netuid: data.netuid })}</span>
                                <PriceDisplay priceTao={data.priceTao} netuid={data.netuid} t={t} />
                            </div>
                            <div class="u-flex u-items-center u-justify-between">
                                <span class="u-color-3">
                                    {t('field.alphaSymbol')}{' '}
                                    <span class="subnet-detail-alpha-symbol">{data.tokenSymbol}</span>
                                </span>
                                <ChangeBadge
                                    value={data.selectedChangePct}
                                    periodLabel={t(`period.${data.selectedChangePeriod}`)}
                                    showPeriod
                                    figureFace="amount"
                                />
                            </div>
                        </div>
                    </div>
                    {data.description && (
                        <>
                            <div class="divider" />
                            <p class="u-color-2">{data.description}</p>
                        </>
                    )}
                    {hasLinks(data.links) && (
                        <>
                            <div class="divider" />
                            <div class="subnet-detail-links">
                                {data.links.github && (
                                    <a
                                        href={data.links.github}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        class="subnet-detail-links__badge"
                                    >
                                        <GitHubIcon size={12} /> GitHub
                                    </a>
                                )}
                                {data.links.discord && (
                                    <a
                                        href={data.links.discord}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        class="subnet-detail-links__badge"
                                    >
                                        <DiscordIcon size={12} /> Discord
                                    </a>
                                )}
                                {data.links.website && (
                                    <a
                                        href={data.links.website}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        class="subnet-detail-links__badge"
                                    >
                                        <GlobeIcon size={12} /> {t('field.website')}
                                    </a>
                                )}
                            </div>
                        </>
                    )}
                </div>

                {/* Overview card */}
                <div class="card card--has-badge subnet-detail-grid">
                    <span class="card__badge card__badge--left">{t('section.overview')}</span>
                    <GridCell
                        label={t('field.marketCap')}
                        value={data.marketCapTao != null ? `${formatTaoAbbreviated(data.marketCapTao)} τ` : '—'}
                    />
                    <GridCell
                        label={t('field.emission')}
                        value={data.emissionPct != null ? `${data.emissionPct.toFixed(2)}%` : '—'}
                    />
                    <GridCell label={t('field.taoInPool')} value={`${formatTaoAbbreviated(data.taoInPool)} τ`} />
                    <GridCell label={t('field.volume')} value={`${formatTaoAbbreviated(data.subnetVolume ?? 0)} τ`} />
                    <GridCell
                        label={t('field.validators')}
                        value={data.validatorCount != null ? `${data.validatorCount} / ${data.maxValidators}` : '—'}
                    />
                    <GridCell
                        label={t('field.miners')}
                        value={
                            data.numUids != null && data.validatorCount != null
                                ? `${data.numUids - data.validatorCount}`
                                : '—'
                        }
                    />
                </div>

                {/* Owner card */}
                <div class="card card--has-badge">
                    <span class="card__badge card__badge--left">{t('section.owner')}</span>
                    <div class="subnet-detail-section__body">
                        {data.ownerName && (
                            <div class="u-flex u-items-center u-gap-2">
                                <SubnetOwnerIcon imageUrl={data.ownerImage} />
                                <span class="u-role-medium">{data.ownerName}</span>
                            </div>
                        )}
                        {data.ownerDescription && (
                            <>
                                <p class="u-color-2">{data.ownerDescription}</p>
                                <div class="divider" />
                            </>
                        )}
                        <div class="u-flex u-items-center u-justify-between">
                            <span class="u-color-3">{t('field.coldkey')}</span>
                            <div class="u-flex u-items-center u-gap-1">
                                <span class="u-role-amount">{truncateMiddle(data.ownerColdkey, 5, 4)}</span>
                                <CopyButton text={data.ownerColdkey} size="sm" />
                            </div>
                        </div>
                        <div class="u-flex u-items-center u-justify-between">
                            <span class="u-color-3">{t('field.hotkey')}</span>
                            <div class="u-flex u-items-center u-gap-1">
                                <span class="u-role-amount">{truncateMiddle(data.ownerHotkey, 5, 4)}</span>
                                <CopyButton text={data.ownerHotkey} size="sm" />
                            </div>
                        </div>
                        {hasOwnerLinks(data) && (
                            <>
                                <div class="divider" />
                                <div class="subnet-detail-links">
                                    {data.ownerGithub && (
                                        <a
                                            href={data.ownerGithub}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            class="subnet-detail-links__badge"
                                        >
                                            <GitHubIcon size={12} /> GitHub
                                        </a>
                                    )}
                                    {data.ownerDiscord && <OwnerDiscordBadge value={data.ownerDiscord} />}
                                    {data.ownerUrl && (
                                        <a
                                            href={data.ownerUrl}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            class="subnet-detail-links__badge"
                                        >
                                            <GlobeIcon size={12} /> {t('field.website')}
                                        </a>
                                    )}
                                </div>
                            </>
                        )}
                    </div>
                </div>
            </div>

            {/* Footer: CTA + info */}
            <div class="screen-footer">
                <Button onClick={handleStake} class="u-w-full">
                    {t('stakeIn', { name: data.name })}
                </Button>
            </div>
        </div>
    );
}

function PriceDisplay({
    priceTao,
    netuid,
    t,
}: {
    priceTao: number | null;
    netuid: number;
    t: (key: string) => string;
}) {
    if (netuid === ROOT_SUBNET.netuid) {
        return <span class="u-role-amount">{t('field.rootPrice')}</span>;
    }
    if (priceTao === null) {
        return <span class="u-color-3">{t('field.noPrice')}</span>;
    }
    return <span class="u-role-amount">{formatTaoPriceCompact(priceTao)} τ</span>;
}

function GridCell({ label, value }: { label: string; value: string }) {
    return (
        <div class="subnet-detail-grid__cell">
            <span class="subnet-detail-grid__label">{label}</span>
            <span class="subnet-detail-grid__value">{value}</span>
        </div>
    );
}

function OwnerDiscordBadge({ value }: { value: string }) {
    const url = safeIdentityUrl('discord', value);
    if (url) {
        return (
            <a href={url} target="_blank" rel="noopener noreferrer" class="subnet-detail-links__badge">
                <DiscordIcon size={12} /> Discord
            </a>
        );
    }
    return (
        <span class="subnet-detail-links__badge" title={value}>
            <DiscordIcon size={12} /> {value}
        </span>
    );
}

function hasLinks(links: SubnetDetailData['links']): boolean {
    return Boolean(links.website || links.github || links.discord);
}

function hasOwnerLinks(data: SubnetDetailData): boolean {
    return Boolean(data.ownerUrl || data.ownerGithub || data.ownerDiscord);
}
