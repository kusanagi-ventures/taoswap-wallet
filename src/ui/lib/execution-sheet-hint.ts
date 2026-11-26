export function shouldShowIncapableExecutionSheetHint(
    items: ReadonlyArray<{ canExecute?: boolean }>,
    fallbackCapableCount = 0,
): boolean {
    return items.length > 0 && !items.some((item) => item.canExecute !== false) && fallbackCapableCount === 0;
}
