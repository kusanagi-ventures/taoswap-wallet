import { useState } from 'preact/hooks';
import { TxVerificationStatus } from './TxVerificationStatus';
/**
 * Full-screen operation result shell: Header + content + footer.
 */
import { Header } from './Header';
import { Button } from './ui';
import { CheckIcon, ClockIcon, CrossIcon, WarningTriangleIcon } from './icons';
import { CopyButton } from './ui';
import { truncateMiddle } from '../lib/format';
import { debug, errDetail } from '../../shared/logger';
import { HASH_DISPLAY, RESULT_ICON_SIZE } from '../../shared/constants';
import { canGoBack } from '../lib/navigate';
import { i18n } from '../../i18n';
import { resolveTranslation } from '../../i18n/resolve-translation';
import type { OperationDetailsParams } from '../../shared/operation-details';
import type { TxOperationStatus } from '../../shared/types';
import {
    buildHashRowsFromPrefetchedUrls,
    type OperationResultAction,
    type OperationResultDetail,
    type OperationResultHash,
    type OperationResultItem,
    type OperationResultScreenProps,
    type OperationResultSection,
    type OperationResultTone,
} from '../lib/result-builders';

function HashRow({ hashRow, className }: { hashRow: OperationResultHash; className?: string }) {
    const label = `${hashRow.labelPrefix}: ${truncateMiddle(hashRow.hash, HASH_DISPLAY.truncateHead, HASH_DISPLAY.truncateTail)}`;
    return (
        <div class={className}>
            {hashRow.url ? (
                <a
                    href={hashRow.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="u-role-address u-color-2 op-result-tx-link"
                >
                    {label}
                </a>
            ) : (
                <span class="u-role-address u-color-2">{label}</span>
            )}
            <CopyButton text={hashRow.hash} ariaLabel={hashRow.copyAriaLabel} size="sm" />
        </div>
    );
}

function ResultIcon({ tone }: { tone: OperationResultTone }) {
    return (
        <div class={`proxy-result-icon proxy-result-icon--${tone}`}>
            {tone === 'success' ? (
                <CheckIcon size={RESULT_ICON_SIZE} color="var(--success)" />
            ) : tone === 'warning' ? (
                <WarningTriangleIcon size={RESULT_ICON_SIZE} color="var(--warning)" />
            ) : tone === 'pending' ? (
                <ClockIcon size={RESULT_ICON_SIZE} color="var(--info)" />
            ) : (
                <CrossIcon size={RESULT_ICON_SIZE} color="var(--danger)" />
            )}
        </div>
    );
}

function DetailRow({ detail }: { detail: OperationResultDetail }) {
    const displayValue =
        detail.truncate != null
            ? truncateMiddle(detail.value, detail.truncate.head, detail.truncate.tail)
            : detail.value;

    return (
        <div class={detail.className ?? 'result-subtitle'}>
            {detail.label && <span class="u-color-2">{detail.label}</span>}
            {detail.copyable ? (
                <div class="u-flex u-items-center u-gap-2">
                    <span class="u-role-address u-color-2 u-break-all">{displayValue}</span>
                    <CopyButton
                        text={detail.copyValue ?? detail.value}
                        ariaLabel={
                            detail.label
                                ? i18n.t('common:copyAria', { label: detail.label })
                                : i18n.t('common:copyValueAria')
                        }
                        size="sm"
                    />
                </div>
            ) : (
                <span class={detail.className ? undefined : 'u-break-all'}>{displayValue}</span>
            )}
        </div>
    );
}

function ResultSectionBlock({ section }: { section: OperationResultSection }) {
    return (
        <div class="op-result op-result--single">
            <ResultIcon tone={section.tone} />
            <div class={`proxy-result-title${section.tone === 'error' ? ' u-color-danger' : ''}`}>{section.title}</div>
            {section.message && <div class="result-subtitle u-text-center">{section.message}</div>}
            {section.hashes?.map((hashRow) => (
                <HashRow
                    key={`${hashRow.kind}-${hashRow.hash}`}
                    hashRow={hashRow}
                    className="u-flex u-items-center u-gap-2 result-hash"
                />
            ))}
            {section.error && <div class="op-result-error-box">{section.error}</div>}
        </div>
    );
}

function BatchItemRow({ item }: { item: OperationResultItem }) {
    if (item.tone === 'error' && item.error) {
        return <div class="op-result-error-box">{item.error}</div>;
    }

    const hashRows = buildHashRowsFromPrefetchedUrls({
        txHash: item.txHash,
        txUrl: item.txUrl,
        blockHash: item.blockHash,
        blockUrl: item.blockUrl,
    });

    return (
        <>
            {hashRows.map((hashRow) => (
                <HashRow
                    key={`${hashRow.kind}-${hashRow.hash}`}
                    hashRow={hashRow}
                    className="u-flex u-items-center u-gap-2"
                />
            ))}
        </>
    );
}

async function runAction(action: OperationResultAction): Promise<void> {
    try {
        await action.onClick();
    } catch (err) {
        debug('[OperationResultScreen]', 'action handler failed', errDetail(err));
    }
}

async function openBlockDetails(params: OperationDetailsParams): Promise<void> {
    try {
        const { openOperationDetailsTab } = await import('../lib/operation-details-tab');
        await openOperationDetailsTab(params);
    } catch (err) {
        debug('[OperationResultScreen]', 'open block details tab failed', errDetail(err));
    }
}

function ViewBlockDetailsButton({ params, size }: { params: OperationDetailsParams; size?: 'sm' | 'md' }) {
    return (
        <Button variant="secondary" size={size} fullWidth onClick={() => void openBlockDetails(params)}>
            {i18n.t('common:operationResult.viewBlockDetails')}
        </Button>
    );
}

function ActionButton({ action, size }: { action: OperationResultAction; size?: 'sm' | 'md' }) {
    return (
        <Button
            variant={action.variant ?? 'primary'}
            size={size}
            fullWidth={action.fullWidth ?? true}
            onClick={() => void runAction(action)}
        >
            {action.label}
        </Button>
    );
}

export function OperationResultScreen({
    txOperation,
    headerTitle,
    showBack = false,
    useNavStackBack = false,
    onBack,
    model,
    primaryAction,
    secondaryActions,
    layout = 'screen',
    footerButtonSize,
}: OperationResultScreenProps) {
    const [verified, setVerified] = useState<TxOperationStatus | null>(null);
    const resolvedShowBack = useNavStackBack ? canGoBack.value : showBack;
    const isNested = model.sections != null && model.sections.length > 0;

    const renderContent = () => {
        if (isNested) {
            return (
                <div class="op-result op-result--two-level">
                    {model.sections!.map((section, index) => (
                        <ResultSectionBlock key={`${section.title}-${index}`} section={section} />
                    ))}
                    {model.items?.map((item, index) => (
                        <BatchItemRow key={`batch-${index}`} item={item} />
                    ))}
                </div>
            );
        }

        return (
            <div class="op-result op-result--single">
                <ResultIcon tone={model.tone} />
                {model.title && (
                    <div class={`proxy-result-title${model.tone === 'error' ? ' u-color-danger' : ''}`}>
                        {model.title}
                    </div>
                )}
                {model.message && <div class="result-subtitle u-text-center">{model.message}</div>}
                {model.details?.map((detail, index) => (
                    <DetailRow key={`detail-${index}`} detail={detail} />
                ))}
                {model.hashes?.map((hashRow) => (
                    <HashRow
                        key={`${hashRow.kind}-${hashRow.hash}`}
                        hashRow={hashRow}
                        className="u-flex u-items-center u-gap-2 result-hash"
                    />
                ))}
                {model.error && <div class="op-result-error-box">{resolveTranslation(model.error)}</div>}
                {model.items?.map((item, index) => (
                    <BatchItemRow key={`batch-${index}`} item={item} />
                ))}
            </div>
        );
    };

    const hasInspect = model.inspect != null;
    // What this screen read again replaces the outcome the operation ended with.
    const readAgain = verified?.operationId === txOperation?.operationId ? verified : null;
    const inspect = model.inspect && {
        ...model.inspect,
        innerError:
            model.inspect.innerError && resolveTranslation(readAgain ? readAgain.error : model.inspect.innerError),
        innerUnknown: (readAgain ?? txOperation)?.dispatchOutcome === 'unknown' || undefined,
    };
    const hasFooter = primaryAction != null || (secondaryActions?.length ?? 0) > 0 || hasInspect;
    const buttonSize = footerButtonSize ?? (layout === 'wizard' ? 'sm' : undefined);
    const stackFooter = (secondaryActions?.length ?? 0) > 0 || hasInspect;

    const footer = hasFooter ? (
        <>
            {secondaryActions?.map((action, index) => (
                <ActionButton key={`secondary-${index}`} action={action} size={buttonSize} />
            ))}
            {inspect && <ViewBlockDetailsButton params={inspect} size={buttonSize} />}
            {primaryAction && <ActionButton action={primaryAction} size={buttonSize} />}
        </>
    ) : null;

    if (layout === 'wizard') {
        return (
            <>
                <div class="wizard-step-scroll">
                    <div class="wizard-step-body">
                        {renderContent()}
                        <TxVerificationStatus operation={txOperation} onVerified={setVerified} />
                    </div>
                </div>
                {hasFooter && (
                    <div class={`wizard-step-footer${stackFooter ? ' u-flex-col u-gap-2' : ''}`}>{footer}</div>
                )}
            </>
        );
    }

    return (
        <div class="screen-body">
            <Header title={headerTitle} showBack={resolvedShowBack} onBack={onBack} />
            <div class="screen-content">
                {renderContent()}
                <TxVerificationStatus operation={txOperation} onVerified={setVerified} />
            </div>
            {hasFooter && <div class={`screen-footer${stackFooter ? ' u-flex-col u-gap-2' : ''}`}>{footer}</div>}
        </div>
    );
}
