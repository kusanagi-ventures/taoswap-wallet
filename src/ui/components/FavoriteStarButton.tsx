import { useTranslation } from '../../i18n/useTranslation';
import { StarIcon, StarFilledIcon } from './icons';

interface FavoriteStarButtonProps {
    netuid: number;
    isFavorite: boolean;
    onToggle: (netuid: number) => void;
    size?: number;
    class?: string;
}

export function FavoriteStarButton({
    netuid,
    isFavorite,
    onToggle,
    size = 16,
    class: className,
}: FavoriteStarButtonProps) {
    const { t } = useTranslation('discover');
    const label = isFavorite ? t('watchlist.remove') : t('watchlist.add');
    const Icon = isFavorite ? StarFilledIcon : StarIcon;
    const cls = `favorite-star-btn${isFavorite ? ' favorite-star-btn--active' : ''}${className ? ` ${className}` : ''}`;

    return (
        <button
            type="button"
            class={cls}
            aria-label={label}
            aria-pressed={isFavorite}
            onClick={(e) => {
                e.stopPropagation();
                onToggle(netuid);
            }}
        >
            <Icon size={size} color="currentColor" />
        </button>
    );
}
