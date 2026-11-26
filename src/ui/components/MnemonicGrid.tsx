/**
 * Reusable popup/approval UI: MnemonicGrid.
 */
interface MnemonicGridProps {
    words: string[];
}

export function MnemonicGrid({ words }: MnemonicGridProps) {
    const dense = words.length > 12;

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: dense ? 'var(--sp-2)' : 'var(--sp-3)' }}>
            <div
                style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, 1fr)',
                    gap: dense ? 'var(--sp-1)' : 'var(--sp-2)',
                }}
            >
                {words.map((word, i) => (
                    <div
                        key={i}
                        class="u-flex u-items-center u-gap-2 u-bg-3 u-r-sm"
                        style={{
                            padding: dense ? 'var(--sp-1) var(--sp-2)' : 'var(--sp-2) var(--sp-3)',
                            fontSize: dense ? 'var(--fs-xs)' : 'var(--fs-sm)',
                        }}
                    >
                        <span class="u-color-3 u-text-xs" style={{ minWidth: '16px' }}>
                            {i + 1}
                        </span>
                        <span class="mono">{word}</span>
                    </div>
                ))}
            </div>
        </div>
    );
}
