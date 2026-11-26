import { useEffect, useMemo, useState } from 'preact/hooks';
import type { DecodedCallInfo } from '../../shared/messages';
import { formatCallTechnicalLabel } from '../../shared/call-labels';
import { formatDecodedCall } from '../lib/format';
import { ChevronLeftIcon } from './icons';
import { HighlightedJsonBlock } from './ui';
import { CallSummary } from './CallSummary';
import { SegmentedControl } from './SegmentedControl';
import { useTranslation } from '../../i18n/useTranslation';

type CallView = 'details' | 'json';

interface CallExplorerProps {
    root: DecodedCallInfo;
    accounts?: ReadonlyArray<{ address: string; label: string }>;
}

export function CallExplorer({ root, accounts }: CallExplorerProps) {
    const { t } = useTranslation('common');
    const [path, setPath] = useState<DecodedCallInfo[]>([root]);
    const [showJson, setShowJson] = useState(false);
    const [slideDirection, setSlideDirection] = useState<'forward' | 'back' | null>(null);

    useEffect(() => {
        setPath([root]);
        setSlideDirection(null);
    }, [root]);

    const current = path[path.length - 1];
    const parentLabel =
        path.length > 1 ? formatCallTechnicalLabel(path[path.length - 2].section, path[path.length - 2].method) : null;

    const handleDrillDown = (call: DecodedCallInfo) => {
        setSlideDirection('forward');
        setPath((prev) => [...prev, call]);
    };

    const handleBack = () => {
        setSlideDirection('back');
        setPath((prev) => prev.slice(0, -1));
    };

    const bodyClass =
        slideDirection === 'forward'
            ? 'call-explorer__body call-explorer__body--enter-forward'
            : slideDirection === 'back'
              ? 'call-explorer__body call-explorer__body--enter-back'
              : 'call-explorer__body';

    const viewOptions: { value: CallView; label: string }[] = [
        { value: 'details', label: t('callExplorer.showDetails') },
        { value: 'json', label: t('callExplorer.showJson') },
    ];

    const savantContextLines = useMemo(() => {
        const breadcrumb = path.map((c) => formatCallTechnicalLabel(c.section, c.method)).join(' > ');
        return [`Source: Call explorer`, `Call path: ${breadcrumb}`];
    }, [path]);

    return (
        <div class="call-explorer">
            <div class="call-explorer__tabs">
                <SegmentedControl
                    options={viewOptions}
                    value={showJson ? 'json' : 'details'}
                    onChange={(v) => setShowJson(v === 'json')}
                    size="sm"
                />
            </div>

            {parentLabel && (
                <div class="call-explorer__nav">
                    <button type="button" class="call-explorer__back" onClick={handleBack}>
                        <ChevronLeftIcon size={14} />
                        <span>{parentLabel}</span>
                    </button>
                </div>
            )}

            <div key={path.length} class={bodyClass} onAnimationEnd={() => setSlideDirection(null)}>
                {showJson ? (
                    <HighlightedJsonBlock
                        json={JSON.stringify(formatDecodedCall(current), null, 2)}
                        fill
                        savantContextLines={savantContextLines}
                    />
                ) : (
                    <CallSummary call={current} accounts={accounts} onSelectInnerCall={handleDrillDown} />
                )}
            </div>
        </div>
    );
}
