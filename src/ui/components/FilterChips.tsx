/**
 * Reusable popup/approval UI: FilterChips.
 */
export interface FilterChipDef {
    key: string;
    label: string;
    count: number;
}

interface FilterChipsProps {
    chips: FilterChipDef[];
    active: Set<string>;
    onToggle: (key: string) => void;
    allLabel?: string;
}

export function FilterChips({ chips, active, onToggle, allLabel }: FilterChipsProps) {
    if (chips.length === 0) return null;
    return (
        <div class="filter-chips">
            {allLabel && (
                <button
                    type="button"
                    data-surface="control"
                    data-interactive="true"
                    data-selected={active.size === 0 ? 'true' : undefined}
                    class={`filter-chip filter-chip--all${active.size === 0 ? ' filter-chip--active' : ''}`}
                    onClick={(e) => {
                        e.stopPropagation();
                        onToggle('all');
                    }}
                >
                    <span class="filter-chip__label">{allLabel}</span>
                </button>
            )}
            {chips.map((c) => (
                <button
                    key={c.key}
                    type="button"
                    data-surface="control"
                    data-interactive="true"
                    data-selected={active.has(c.key) ? 'true' : undefined}
                    class={`filter-chip filter-chip--${c.key}${active.has(c.key) ? ' filter-chip--active' : ''}`}
                    onClick={(e) => {
                        e.stopPropagation();
                        onToggle(c.key);
                    }}
                >
                    <span class="filter-chip__label">{c.label}</span>
                </button>
            ))}
        </div>
    );
}
