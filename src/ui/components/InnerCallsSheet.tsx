import { useState } from 'preact/hooks';
import { BottomSheet } from './BottomSheet';
import { CallExplorer } from './CallExplorer';
import { CallSummary } from './CallSummary';
import { Button } from './ui';
import { ChevronRightIcon } from './icons';
import { useTranslation } from '../../i18n/useTranslation';
import { collectPreviewCalls, summarizeCall } from '../../shared/call-labels';
import type { DecodedCallInfo } from '../../shared/messages';
import { truncateMiddle } from '../../shared/utils';
import { nestedCalls } from '../lib/format';

/** About as many lines of one argument as a card prints before it leads to the sheet. */
export const EXCERPT_LINES = 12;

interface InnerCallsSheetProps {
    root: DecodedCallInfo;
    count: number;
    accounts?: ReadonlyArray<{ address: string; label: string }>;
    /** Whether the card gives every call with all its arguments, before the sheet is open. */
    isComplete?: boolean;
}

export function InnerCallsSheet({ root, count, accounts, isComplete }: InnerCallsSheetProps) {
    const { t } = useTranslation('approval');
    /** The call that the sheet starts from. */
    const [opened, setOpened] = useState<DecodedCallInfo | null>(null);

    return (
        <>
            <div class="nested-calls-card">
                <button
                    type="button"
                    data-surface="row"
                    data-interactive="true"
                    class="inner-calls-hint"
                    onClick={() => setOpened(root)}
                >
                    <span class="inner-calls-hint__text">{t('sign.innerCallsHint')}</span>
                    <span class="call-summary__count">{count}</span>
                    <ChevronRightIcon size={14} color="var(--text-3)" />
                </button>

                {isComplete
                    ? nestedCalls(root).map(({ call, role }, i) => (
                          <div key={i} class="nested-call">
                              <div class="nested-call__label">
                                  {role && `${role}: `}
                                  {summarizeCall(call).label}
                              </div>
                              <CallSummary
                                  call={call}
                                  accounts={accounts}
                                  hideHeaderBadge
                                  presentation="data-summary"
                                  excerpt={{ lines: EXCERPT_LINES, onShowAll: () => setOpened(call) }}
                              />
                          </div>
                      ))
                    : collectPreviewCalls(root).map((p, i) => (
                          <button
                              key={i}
                              type="button"
                              data-surface="row"
                              data-interactive="true"
                              class="inner-calls-preview-row"
                              onClick={() => setOpened(root)}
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
                open={opened !== null}
                onClose={() => setOpened(null)}
                title={t('sign.innerCallsSheetTitle')}
                footer={
                    <Button variant="secondary" fullWidth onClick={() => setOpened(null)}>
                        {t('common:close')}
                    </Button>
                }
            >
                <CallExplorer root={opened ?? root} accounts={accounts} />
            </BottomSheet>
        </>
    );
}
