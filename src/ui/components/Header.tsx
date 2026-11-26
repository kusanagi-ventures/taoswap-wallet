/**
 * Reusable popup/approval UI: Header.
 */
import type { ComponentChildren } from 'preact';
import { canGoBack, pop } from '../lib/navigate';
import { ChevronLeftIcon } from './icons';

interface HeaderProps {
    title: ComponentChildren;
    showBack?: boolean;
    onBack?: () => void;
    onTitleClick?: () => void;
    right?: ComponentChildren;
    dataTourId?: string;
}

export function Header({ title, showBack, onBack, onTitleClick, right, dataTourId }: HeaderProps) {
    const showBackBtn = showBack ?? canGoBack.value;
    const isSidepanel = typeof document !== 'undefined' && document.documentElement.dataset.uiMode === 'sidepanel';

    return (
        <header class={`screen-header${isSidepanel ? ' screen-header--sticky' : ''}`} data-tour-id={dataTourId}>
            {showBackBtn ? (
                <button onClick={() => (onBack ?? pop)()} aria-label="Go back" class="screen-header__back">
                    <ChevronLeftIcon size={18} />
                </button>
            ) : (
                <div class="screen-header__spacer" />
            )}

            <h1
                class="screen-header__title"
                onClick={onTitleClick}
                role={onTitleClick ? 'button' : undefined}
                tabIndex={onTitleClick ? 0 : undefined}
                onKeyDown={
                    onTitleClick
                        ? (e: KeyboardEvent) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  onTitleClick();
                              }
                          }
                        : undefined
                }
            >
                {title}
            </h1>

            <div class="screen-header__right">{right}</div>
        </header>
    );
}
