import type { DecodedCallInfo } from '../../shared/messages';
import { formatCallTechnicalLabel, summarizeCall, BATCH_METHOD_NAMES } from '../../shared/call-labels';
import { formatCallArgs, innerCallRole } from '../lib/format';
import { Badge, CopyButton, Identicon } from './ui';
import { ChevronRightIcon } from './icons';
import { useTranslation } from '../../i18n/useTranslation';
import { DataSummaryRow } from './DataSummary';

const EMPTY_INNER_CALLS: readonly DecodedCallInfo[] = [];

function looksLikeSS58(value: string): boolean {
    return value.length >= 46 && value.startsWith('5');
}

interface CallSummaryProps {
    call: DecodedCallInfo;
    accounts?: ReadonlyArray<{ address: string; label: string }>;
    onSelectInnerCall?: (call: DecodedCallInfo) => void;
    /** Hide the leading technical badge when the label is already shown elsewhere (e.g. the sheet subtitle). */
    hideHeaderBadge?: boolean;
    /** Render decoded arguments as flat DataSummaryRow siblings. The caller owns the DataSummary container. */
    presentation?: 'default' | 'data-summary';
}

export function CallSummary({
    call,
    accounts,
    onSelectInnerCall,
    hideHeaderBadge,
    presentation = 'default',
}: CallSummaryProps) {
    const { t } = useTranslation('common');
    const label = formatCallTechnicalLabel(call.section, call.method);
    const formattedArgs = formatCallArgs(call.args, accounts, call);
    const innerCalls = call.innerCalls ?? EMPTY_INNER_CALLS;
    const isBatch = call.section === 'utility' && BATCH_METHOD_NAMES.has(call.method);
    const renderArgValue = (arg: (typeof formattedArgs)[number]) => (
        <>
            {arg.kind === 'address' && looksLikeSS58(arg.rawValue) && <Identicon address={arg.rawValue} size={16} />}
            {arg.value}
            {(arg.kind === 'address' || (arg.kind === 'plain' && arg.value !== arg.rawValue)) && (
                <CopyButton text={arg.rawValue} ariaLabel={t('common:copyAria', { label: arg.label })} size="sm" />
            )}
        </>
    );

    if (presentation === 'data-summary') {
        return (
            <>
                {!hideHeaderBadge && <DataSummaryRow label={<Badge variant="info">{label}</Badge>} variant="note" />}
                {formattedArgs.map((arg) => (
                    <DataSummaryRow
                        key={arg.label}
                        label={arg.label}
                        value={
                            <span class="u-inline-flex u-items-center u-justify-end u-gap-1 u-min-w-0">
                                {renderArgValue(arg)}
                            </span>
                        }
                        valueRole={arg.kind === 'amount' ? 'amount' : arg.kind === 'address' ? 'address' : 'text'}
                        tone={arg.kind === 'amount' ? 'success' : undefined}
                    />
                ))}
                {isBatch && innerCalls.length === 0 && (
                    <DataSummaryRow label={t('callExplorer.partialDecodeWarning')} variant="note" />
                )}
            </>
        );
    }

    return (
        <div class="call-summary">
            {(!hideHeaderBadge || innerCalls.length > 0) && (
                <div class="call-summary__header">
                    {!hideHeaderBadge && <Badge variant="info">{label}</Badge>}
                    {innerCalls.length > 0 && <span class="call-summary__count">{innerCalls.length}</span>}
                </div>
            )}

            {formattedArgs.length > 0 && (
                <div class="call-summary__args">
                    {formattedArgs.map((arg) => (
                        <div key={arg.label} class="call-summary__arg">
                            <span class="call-summary__arg-label">{arg.label}</span>
                            <span
                                class={`call-summary__arg-value${
                                    arg.kind === 'amount' ? ' call-summary__arg-value--amount' : ''
                                }`}
                            >
                                {renderArgValue(arg)}
                            </span>
                        </div>
                    ))}
                </div>
            )}

            {innerCalls.length > 0 && (
                <div class="call-summary__inner-calls">
                    {innerCalls.map((inner, i) => {
                        const preview = summarizeCall(inner);
                        const role = innerCallRole(call, i);
                        return (
                            <button
                                key={i}
                                type="button"
                                data-surface="row"
                                data-interactive="true"
                                class="u-flex u-items-center u-justify-between inner-call-row"
                                onClick={() => onSelectInnerCall?.(inner)}
                                disabled={!onSelectInnerCall}
                            >
                                <span class="u-text-sm">{role ? `${role}: ${preview.label}` : preview.label}</span>
                                <span class="inner-call-row__right">
                                    {preview.detail && <span class="inner-call-row__detail">{preview.detail}</span>}
                                    {onSelectInnerCall && <ChevronRightIcon size={14} color="var(--text-3)" />}
                                </span>
                            </button>
                        );
                    })}
                </div>
            )}

            {isBatch && innerCalls.length === 0 && (
                <p class="call-summary__partial-warning">{t('callExplorer.partialDecodeWarning')}</p>
            )}
        </div>
    );
}
