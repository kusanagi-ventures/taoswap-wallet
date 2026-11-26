/**
 * Reusable UI: ToggleSwitch — visual-only toggle indicator.
 *
 * State is controlled via the `checked` prop (CSS class toggle).
 * Must be placed inside an interactive parent (e.g. <button role="switch">)
 * that handles click events and accessibility attributes.
 */
interface ToggleSwitchProps {
    checked: boolean;
    disabled?: boolean;
}

export function ToggleSwitch({ checked, disabled }: ToggleSwitchProps) {
    return (
        <span
            class={`toggle-switch${checked ? ' toggle-switch--on' : ''}${disabled ? ' toggle-switch--disabled' : ''}`}
            aria-hidden="true"
        >
            <span class="toggle-switch__track" />
        </span>
    );
}
