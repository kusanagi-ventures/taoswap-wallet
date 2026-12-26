import { i18n } from '../../i18n';
import { shouldShowIncapableExecutionSheetHint } from '../lib/execution-sheet-hint';

interface ExecutionSheetIncapableHintProps {
    items: ReadonlyArray<{ canExecute?: boolean }>;
    fallbackCapableCount?: number;
}

export function ExecutionSheetIncapableHint({ items, fallbackCapableCount = 0 }: ExecutionSheetIncapableHintProps) {
    if (!shouldShowIncapableExecutionSheetHint(items, fallbackCapableCount)) return null;
    return <div class="execution-sheet-hint">{i18n.t('common:execution.noCapableDelegatesInSheet')}</div>;
}
