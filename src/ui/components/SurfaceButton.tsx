import { createContext, type JSX, type Ref } from 'preact';
import { useContext, useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import { debug, errDetail } from '../../shared/logger';
import { nextRovingTarget } from './roving-focus';

type SurfaceRole = 'card' | 'control' | 'row';

type RadioActivation = () => unknown;
type RadioReselect = () => void;

type RadioGroupController = {
    activate: (option: HTMLElement, activation: RadioActivation, reselect?: RadioReselect) => void;
};

const RadioGroupContext = createContext<RadioGroupController | null>(null);

interface SurfaceButtonProps extends JSX.HTMLAttributes<HTMLButtonElement> {
    /** Null when a containing primitive owns the visual surface. */
    surface?: SurfaceRole | null;
    selected?: boolean;
    selectedTone?: 'accent' | 'warning';
    disabled?: boolean;
    type?: 'button' | 'submit' | 'reset';
    buttonRef?: Ref<HTMLButtonElement>;
    onReselect?: (event: JSX.TargetedMouseEvent<HTMLButtonElement>) => void;
}

/**
 * Native button for card, control, and row surfaces.
 *
 * Feature classes own layout only. Theme fill and interaction states are selected
 * from semantic surface tokens through the DOM data attributes below.
 */
export function SurfaceButton({
    surface = 'control',
    selected,
    selectedTone = 'accent',
    class: cls,
    type = 'button',
    buttonRef,
    disabled = false,
    role,
    'aria-disabled': ariaDisabled,
    'aria-pressed': ariaPressed,
    'aria-checked': ariaChecked,
    onClick,
    onReselect,
    ...rest
}: SurfaceButtonProps) {
    const radioGroup = useContext(RadioGroupContext);
    const managedRadio = role === 'radio' && radioGroup !== null;
    const supportsPressedState = role === undefined || role === 'button';

    const managedClick: JSX.MouseEventHandler<HTMLButtonElement> | undefined = managedRadio
        ? (event) => {
              radioGroup.activate(
                  event.currentTarget,
                  () =>
                      (onClick as ((event: JSX.TargetedMouseEvent<HTMLButtonElement>) => unknown) | undefined)?.(event),
                  onReselect ? () => onReselect(event) : undefined,
              );
          }
        : onClick;

    return (
        <button
            {...rest}
            ref={buttonRef}
            type={type}
            role={role}
            disabled={disabled}
            aria-disabled={disabled ? 'true' : ariaDisabled}
            aria-pressed={supportsPressedState ? (selected === undefined ? ariaPressed : selected) : undefined}
            aria-checked={ariaChecked}
            onClick={managedClick}
            data-surface={surface ?? undefined}
            data-interactive="true"
            data-selected={surface !== null && selected ? 'true' : undefined}
            data-selected-tone={surface !== null && selected ? selectedTone : undefined}
            data-radio-controlled-checked={managedRadio ? String(ariaChecked) === 'true' : undefined}
            class={cls}
        />
    );
}

type ListRowButtonProps = Omit<SurfaceButtonProps, 'surface'>;

type ListRowEventProp = Extract<keyof JSX.HTMLAttributes<HTMLDivElement>, `on${string}`>;
type ListRowInteractionProp = ListRowEventProp | 'role' | 'tabIndex' | 'tabindex' | 'autoFocus' | 'autofocus';

type ListRowProps = Omit<JSX.HTMLAttributes<HTMLDivElement>, ListRowInteractionProp> & {
    selected?: boolean;
    selectedTone?: 'accent' | 'warning';
};

function isListRowInteractionProp(name: string): boolean {
    const normalizedName = name.toLowerCase();
    return (
        normalizedName.startsWith('on') ||
        normalizedName === 'role' ||
        normalizedName === 'tabindex' ||
        normalizedName === 'autofocus'
    );
}

/** Shared row surface for compound rows that contain more than one interactive control. */
export function ListRow({ selected = false, selectedTone = 'accent', class: cls, ...rest }: ListRowProps) {
    const presentationProps = Object.fromEntries(
        Object.entries(rest).filter(([name]) => !isListRowInteractionProp(name)),
    ) as JSX.HTMLAttributes<HTMLDivElement>;

    return (
        <div
            {...presentationProps}
            data-surface="row"
            data-interactive="false"
            data-selected={selected ? 'true' : undefined}
            data-selected-tone={selected ? selectedTone : undefined}
            data-list-row="true"
            class={`list-row list-row--compound${cls ? ` ${cls}` : ''}`}
        />
    );
}

/**
 * Shared interactive row for navigation lists, picker lists, and sheet actions.
 *
 * Callers provide content and feature-specific geometry only. Fill, hover,
 * focus, selection, and disabled states belong to the row contract.
 */
export function ListRowButton({ class: cls, ...rest }: ListRowButtonProps) {
    return <SurfaceButton {...rest} surface="row" class={`list-row${cls ? ` ${cls}` : ''}`} data-list-row="true" />;
}

type ListRowActionProps = Omit<SurfaceButtonProps, 'surface' | 'selectedTone'>;

/** Primary selection action inside a compound ListRow. */
export function ListRowAction({ class: cls, ...rest }: ListRowActionProps) {
    return <SurfaceButton {...rest} surface={null} class={`list-row__action${cls ? ` ${cls}` : ''}`} />;
}

type RadioGroupProps = Omit<JSX.HTMLAttributes<HTMLDivElement>, 'role' | 'onKeyDown'>;

function getOwnedRadioOptions(group: HTMLElement, explicitlyOwnedIds: string | undefined): HTMLElement[] {
    if (explicitlyOwnedIds) {
        return explicitlyOwnedIds
            .split(/\s+/)
            .map((id) => group.ownerDocument.getElementById(id))
            .filter((option): option is HTMLElement => option instanceof HTMLElement && group.contains(option));
    }
    return Array.from(group.querySelectorAll<HTMLElement>('[role="radio"]')).filter(
        (option) => option.closest('[role="radiogroup"]') === group,
    );
}

function isRadioOptionDisabled(option: HTMLElement): boolean {
    return option.matches(':disabled') || option.getAttribute('aria-disabled') === 'true';
}

/* Reconciliation runs after every render of the group, and both attributes are matched by CSS,
   so writing one that already holds its value would invalidate style for the whole list on
   keystrokes that changed nothing — a search box above a long group does exactly that. */
function setRadioTabStop(options: HTMLElement[], tabStop: HTMLElement | undefined): void {
    for (const option of options) {
        const next = option === tabStop ? 0 : -1;
        if (option.tabIndex !== next) option.tabIndex = next;
    }
}

function setRadioChecked(options: HTMLElement[], checked: HTMLElement | undefined): void {
    for (const option of options) {
        const next = option === checked ? 'true' : 'false';
        if (option.getAttribute('aria-checked') !== next) option.setAttribute('aria-checked', next);
    }
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
    return (
        (typeof value === 'object' && value !== null && 'then' in value && typeof value.then === 'function') ||
        (typeof value === 'function' && 'then' in value && typeof value.then === 'function')
    );
}

type PendingRadioActivation = { target: HTMLElement };

function applyControlledRadioState(group: HTMLElement, options: HTMLElement[], focusTabStop: boolean): void {
    const selected = options.find((option) => option.getAttribute('data-radio-controlled-checked') === 'true');
    setRadioChecked(options, selected);

    const enabledOptions = options.filter((option) => !isRadioOptionDisabled(option));
    const selectedEnabled = selected && !isRadioOptionDisabled(selected) ? selected : undefined;
    const focused = options.find(
        (option) => option === group.ownerDocument.activeElement && !isRadioOptionDisabled(option),
    );
    const tabStop = selectedEnabled ?? focused ?? enabledOptions[0] ?? selected ?? options[0];
    setRadioTabStop(options, tabStop);
    if (focusTabStop) tabStop?.focus();
}

function applyOptimisticRadioState(options: HTMLElement[], target: HTMLElement): void {
    setRadioChecked(options, target);
    setRadioTabStop(options, target);
}

/** Keyboard and roving-tabindex owner for a stable single-selection group. */
export function RadioGroup({
    children,
    'aria-label': ariaLabel,
    'aria-labelledby': ariaLabelledBy,
    'aria-owns': ariaOwns,
    ...rest
}: RadioGroupProps) {
    const groupRef = useRef<HTMLDivElement>(null);
    const ownedIdsRef = useRef<string | undefined>(undefined);
    const pendingRef = useRef<PendingRadioActivation | null>(null);
    const explicitlyOwnedIds = typeof ariaOwns === 'string' && ariaOwns.trim() ? ariaOwns : undefined;
    ownedIdsRef.current = explicitlyOwnedIds;

    const controller = useMemo<RadioGroupController>(() => {
        const reconcile = (focusTabStop: boolean) => {
            const group = groupRef.current;
            if (!group) return;
            const options = getOwnedRadioOptions(group, ownedIdsRef.current);
            applyControlledRadioState(group, options, focusTabStop);
        };

        return {
            activate(option, activation, reselect) {
                const group = groupRef.current;
                if (!group || pendingRef.current || isRadioOptionDisabled(option)) return;

                const options = getOwnedRadioOptions(group, ownedIdsRef.current);
                if (!options.includes(option)) return;
                if (option.getAttribute('aria-checked') === 'true') {
                    reselect?.();
                    return;
                }

                const pending = { target: option };
                pendingRef.current = pending;
                applyOptimisticRadioState(options, option);

                const settle = () => {
                    if (pendingRef.current !== pending) return;
                    pendingRef.current = null;
                    queueMicrotask(() => reconcile(true));
                };
                const reject = (err: unknown) => {
                    debug('[RadioGroup]', 'radio activation failed', errDetail(err));
                    settle();
                };

                try {
                    const result = activation();
                    if (isPromiseLike(result)) void Promise.resolve(result).then(settle, reject);
                    else settle();
                } catch (err) {
                    reject(err);
                }
            },
        };
    }, []);

    useLayoutEffect(() => {
        const group = groupRef.current;
        if (!group) return;

        const options = getOwnedRadioOptions(group, explicitlyOwnedIds);
        const pending = pendingRef.current;
        if (pending && options.includes(pending.target)) applyOptimisticRadioState(options, pending.target);
        else applyControlledRadioState(group, options, false);
    });

    const handleKeyDown = (event: JSX.TargetedKeyboardEvent<HTMLDivElement>) => {
        const group = groupRef.current;
        const eventTarget = event.target;
        if (!group || !(eventTarget instanceof Element)) return;

        const source = eventTarget.closest<HTMLElement>('[role="radio"]');
        if (!source || isRadioOptionDisabled(source)) return;

        const options = getOwnedRadioOptions(group, explicitlyOwnedIds);
        if (!options.includes(source)) return;
        const enabledOptions = options.filter((option) => !isRadioOptionDisabled(option));
        if (!enabledOptions.includes(source)) return;

        const isSpaceActivation = event.key === ' ' || event.key === 'Spacebar';
        // A radio group is laid out either way, so both arrow axes walk it.
        const target = isSpaceActivation ? source : nextRovingTarget(enabledOptions, source, event.key, 'both');
        if (!target) return;

        event.preventDefault();
        if (pendingRef.current) return;
        target.focus();
        if (isSpaceActivation || target.getAttribute('aria-checked') !== 'true') target.click();
    };

    const behaviorOwner = (
        <div
            {...rest}
            ref={groupRef}
            role={explicitlyOwnedIds ? undefined : 'radiogroup'}
            aria-label={explicitlyOwnedIds ? undefined : ariaLabel}
            aria-labelledby={explicitlyOwnedIds ? undefined : ariaLabelledBy}
            onKeyDown={handleKeyDown}
        >
            {children}
        </div>
    );

    return (
        <RadioGroupContext.Provider value={controller}>
            {explicitlyOwnedIds && (
                <span
                    role="radiogroup"
                    aria-label={ariaLabel}
                    aria-labelledby={ariaLabelledBy}
                    aria-owns={explicitlyOwnedIds}
                />
            )}
            {behaviorOwner}
        </RadioGroupContext.Provider>
    );
}

type RadioRowProps = Omit<ListRowButtonProps, 'role' | 'aria-checked' | 'aria-pressed'> & {
    selected: boolean;
    compact?: boolean;
    showIndicator?: boolean;
    role?: 'radio' | 'button';
};

/** Shared single-selection row used by settings, pickers, and sheets. */
export function RadioRow({
    selected,
    compact = false,
    showIndicator = true,
    role = 'radio',
    class: cls,
    children,
    ...rest
}: RadioRowProps) {
    return (
        <ListRowButton
            {...rest}
            role={role}
            aria-checked={role === 'radio' ? selected : undefined}
            aria-pressed={role === 'button' ? selected : undefined}
            selected={selected}
            class={`${compact ? 'list-row--compact' : ''}${cls ? ` ${cls}` : ''}`}
        >
            {showIndicator && (
                <span class="radio-dot" aria-hidden="true">
                    {selected && <span class="radio-dot-inner" />}
                </span>
            )}
            {children}
        </ListRowButton>
    );
}

type PickerSurfaceRole = Extract<SurfaceRole, 'card' | 'control'>;

type PickerTriggerProps = Omit<SurfaceButtonProps, 'surface'> & {
    surface?: PickerSurfaceRole;
};

/** Shared trigger geometry and interaction contract for dialog-backed pickers. */
export function PickerTrigger({ class: cls, surface = 'card', ...rest }: PickerTriggerProps) {
    return (
        <SurfaceButton
            {...rest}
            surface={surface}
            class={`picker-surface picker-trigger${cls ? ` ${cls}` : ''}`}
            aria-haspopup="dialog"
        />
    );
}

type PickerDisplayProps = JSX.HTMLAttributes<HTMLDivElement> & {
    surface?: PickerSurfaceRole;
};

/** Static counterpart to PickerTrigger for picker-shaped summaries and loading states. */
export function PickerDisplay({ class: cls, surface = 'card', ...rest }: PickerDisplayProps) {
    return (
        <div
            {...rest}
            data-surface={surface}
            data-interactive="false"
            class={`picker-surface u-cursor-default${cls ? ` ${cls}` : ''}`}
        />
    );
}
