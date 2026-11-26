import { useState } from 'preact/hooks';
import type { ComponentChildren, CSSProperties } from 'preact';
import { ChevronDownIcon } from './icons';
import { Badge } from './ui';

interface CollapsibleSectionProps {
    class?: string;
    title: string;
    count: number;
    defaultExpanded?: boolean;
    hidden?: boolean;
    trailing?: ComponentChildren;
    onTrailingClick?: () => void;
    children: ComponentChildren;
}

export function CollapsibleSection({
    class: className,
    title,
    count,
    defaultExpanded = true,
    hidden,
    trailing,
    onTrailingClick,
    children,
}: CollapsibleSectionProps) {
    const [expanded, setExpanded] = useState(defaultExpanded);

    const rootStyle: CSSProperties | undefined = hidden ? { display: 'none' } : undefined;

    return (
        <div class={`collapsible-section${className ? ` ${className}` : ''}`} style={rootStyle}>
            <div class="collapsible-header">
                <button
                    type="button"
                    class="collapsible-header__toggle"
                    onClick={() => setExpanded((prev) => !prev)}
                    aria-expanded={expanded}
                    aria-label={`${title}${count > 0 ? `, ${count} items` : ''}`}
                >
                    <ChevronDownIcon
                        size={16}
                        class={`collapsible-header__chevron${expanded ? '' : ' collapsible-header__chevron--collapsed'}`}
                    />
                    <span class="collapsible-header__title">{title}</span>
                    {count > 0 && <Badge variant="default">{count}</Badge>}
                </button>
                {trailing && (
                    <span class="collapsible-header__trailing">
                        {onTrailingClick ? (
                            <button
                                type="button"
                                class="collapsible-header__trailing-action"
                                aria-label={`Open ${title}`}
                                onClick={onTrailingClick}
                            >
                                {trailing}
                            </button>
                        ) : (
                            trailing
                        )}
                    </span>
                )}
            </div>
            <div class="collapsible-section__body" style={expanded ? undefined : { display: 'none' }}>
                {children}
            </div>
        </div>
    );
}
