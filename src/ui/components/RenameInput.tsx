import { useEffect, useId, useRef } from 'preact/hooks';

interface RenameInputProps {
    value: string;
    onInput: (val: string) => void;
    onSave: () => void;
    onCancel: () => void;
    autoFocus?: boolean;
    class?: string;
}

export function RenameInput({ value, onInput, onSave, onCancel, autoFocus = true, class: cls }: RenameInputProps) {
    const inputRef = useRef<HTMLInputElement>(null);
    const inputId = useId();

    useEffect(() => {
        if (!autoFocus) return;
        const timer = setTimeout(() => {
            inputRef.current?.focus();
            inputRef.current?.select();
        }, 0);
        return () => clearTimeout(timer);
    }, [autoFocus]);

    return (
        <input
            ref={inputRef}
            id={inputId}
            type="text"
            value={value}
            onInput={(e) => onInput((e.target as HTMLInputElement).value)}
            onBlur={onSave}
            onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') onSave();
                if (e.key === 'Escape') onCancel();
            }}
            onClick={(e) => e.stopPropagation()}
            class={`rename-input${cls ? ` ${cls}` : ''}`}
        />
    );
}
