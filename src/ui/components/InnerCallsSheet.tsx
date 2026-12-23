import { useState } from 'preact/hooks';
import { BottomSheet } from './BottomSheet';
import { CallExplorer } from './CallExplorer';
import { Button } from './ui';
import { ChevronRightIcon } from './icons';
import { useTranslation } from '../../i18n/useTranslation';
import { collectPreviewCalls } from '../../shared/call-labels';
import type { DecodedCallInfo } from '../../shared/messages';
import { truncateMiddle } from '../../shared/utils';

interface InnerCallsSheetProps {
    root: DecodedCallInfo;
    count: number;
    /** How many calls the card lists before the sheet is open. */
    previewLimit?: number;
}

export function InnerCallsSheet({ root, count, previewLimit }: InnerCallsSheetProps) {
    const { t } = useTranslation('approval');
    const [open, setOpen] = useState(false);
    const previews = collectPreviewCalls(root, previewLimit);

    return (
        <>
            <div class="nested-calls-card">
                <button
                    type="button"
                    data-surface="row"
                    data-interactive="true"
                    class="inner-calls-hint"
                    onClick={() => setOpen(true)}
                >
                    <span class="inner-calls-hint__text">{t('sign.innerCallsHint')}</span>
                    <span class="call-summary__count">{count}</span>
                    <ChevronRightIcon size={14} color="var(--text-3)" />
                </button>

                {previews.map((p, i) => (
                    <button
                        key={i}
                        type="button"
                        data-surface="row"
                        data-interactive="true"
                        class="inner-calls-preview-row"
                        onClick={() => setOpen(true)}
                    >
                        <span class="inner-calls-preview-row__label">{p.label}</span>
                        <span class="inner-calls-preview-row__detail">
                            {p.detail && <span>{p.detail}</span>}
                            {p.party && <span>{truncateMiddle(p.party, 8, 8)}</span>}
                        </span>
                    </button>
                ))}
            </div>

            <BottomSheet
                open={open}
                onClose={() => setOpen(false)}
                title={t('sign.innerCallsSheetTitle')}
                footer={
                    <Button variant="secondary" fullWidth onClick={() => setOpen(false)}>
                        {t('common:close')}
                    </Button>
                }
            >
                <CallExplorer root={root} />
            </BottomSheet>
        </>
    );
}
