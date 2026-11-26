import { i18n } from '../../i18n';
import { shouldShowIncapableExecutionSheetHint } from '../lib/execution-sheet-hint';

interface ExecutionSheetIncapableHintProps {
    items: ReadonlyArray<{ canExecute?: boolean }>;
    fallbackCapableCount?: number;
    message?: string;
}

export function ExecutionSheetIncapableHint({
    items,
    fallbackCapableCount = 0,
    message = i18n.t('execution.noCapableDelegatesInSheet', { ns: 'common' }),
}: ExecutionSheetIncapableHintProps) {
    if (!shouldShowIncapableExecutionSheetHint(items, fallbackCapableCount)) return null;
    return <div class="execution-sheet-hint">{message}</div>;
}
