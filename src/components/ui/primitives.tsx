"use client";

import { Accordion } from "@base-ui/react/accordion";
import { ContextMenu as BaseContextMenu } from "@base-ui/react/context-menu";
import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { Menu as BaseMenu } from "@base-ui/react/menu";
import { Popover as BasePopover } from "@base-ui/react/popover";
import { Select as BaseSelect } from "@base-ui/react/select";
import { Switch as BaseSwitch } from "@base-ui/react/switch";
import { Tabs as BaseTabs } from "@base-ui/react/tabs";
import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import type * as React from "react";
import { useId, useState, type ButtonHTMLAttributes, type ComponentProps, type ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";
import { clsx } from "clsx";
import { useSlidingPill } from "./sliding-pill";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  loading?: boolean;
  "data-sound"?: string;
}

type PointerFeedbackHandlers = Pick<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "onPointerDown" | "onPointerUp" | "onPointerCancel" | "onBlur"
>;

function usePointerFeedback(disabled: boolean | undefined, handlers: PointerFeedbackHandlers = {}) {
  return {
    onPointerDown(event: React.PointerEvent<HTMLButtonElement>) {
      handlers.onPointerDown?.(event);
      if (!disabled && event.button === 0) {
        const target = event.currentTarget;
        target.dataset.pointerPressed = "true";
        // No pointer capture: capturing the press retargets the compat
        // mouse events and breaks Base UI's mousedown-opened menu trigger.
        // Clear the pressed state on the next window pointerup instead.
        window.addEventListener(
          "pointerup",
          () => {
            delete target.dataset.pointerPressed;
          },
          { once: true },
        );
      }
    },
    onPointerUp(event: React.PointerEvent<HTMLButtonElement>) {
      handlers.onPointerUp?.(event);
      delete event.currentTarget.dataset.pointerPressed;
    },
    onPointerCancel(event: React.PointerEvent<HTMLButtonElement>) {
      handlers.onPointerCancel?.(event);
      delete event.currentTarget.dataset.pointerPressed;
    },
    onLostPointerCapture(event: React.PointerEvent<HTMLButtonElement>) {
      delete event.currentTarget.dataset.pointerPressed;
    },
    onBlur(event: React.FocusEvent<HTMLButtonElement>) {
      handlers.onBlur?.(event);
      delete event.currentTarget.dataset.pointerPressed;
    },
  };
}

export function Button({ variant = "secondary", className, disabled, loading = false, onPointerDown, onPointerUp, onPointerCancel, onBlur, ...props }: ButtonProps) {
  const unavailable = disabled || loading;
  const feedback = usePointerFeedback(unavailable, { onPointerDown, onPointerUp, onPointerCancel, onBlur });
  return (
    <button
      {...props}
      {...feedback}
      className={clsx("ui-button", `ui-button--${variant}`, className)}
      aria-busy={loading || undefined}
      disabled={unavailable}
    />
  );
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  "aria-label": string;
  active?: boolean;
  "data-sound"?: string;
}

export function IconButton({ className, disabled, active = false, onPointerDown, onPointerUp, onPointerCancel, onBlur, ...props }: IconButtonProps) {
  const feedback = usePointerFeedback(disabled, { onPointerDown, onPointerUp, onPointerCancel, onBlur });
  return (
    <button
      {...props}
      {...feedback}
      className={clsx("ui-icon-button", className)}
      data-active={active || undefined}
      disabled={disabled}
      type={props.type ?? "button"}
    />
  );
}

export function ToolbarButton({
  className,
  active = false,
  disabled,
  onPointerDown,
  onPointerUp,
  onPointerCancel,
  onBlur,
  ...props
}: IconButtonProps) {
  const feedback = usePointerFeedback(disabled, { onPointerDown, onPointerUp, onPointerCancel, onBlur });
  return (
    <button
      {...props}
      {...feedback}
      className={clsx("ui-toolbar-button", className)}
      aria-pressed={active}
      disabled={disabled}
      type={props.type ?? "button"}
    />
  );
}

export function Badge({
  children,
  tone,
  className,
}: {
  children: ReactNode;
  tone?: "neutral" | "success" | "warning" | "danger" | "accent";
  className?: string;
}) {
  return <span className={clsx("ui-badge", tone && tone !== "neutral" && `ui-badge--${tone}`, className)}>{children}</span>;
}

interface TextFieldProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "size"> {
  label: string;
  error?: string;
  hint?: string;
  inputClassName?: string;
}

export function TextField({ label, error, hint, id, inputClassName, ...props }: TextFieldProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const descriptionId = `${inputId}-description`;
  const errorId = `${inputId}-error`;
  return (
    <div className="ui-field">
      <label htmlFor={inputId}>{label}</label>
      <input
        {...props}
        id={inputId}
        className={clsx("ui-input", inputClassName)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : hint ? descriptionId : undefined}
      />
      {hint && !error ? <span id={descriptionId} className="field-hint">{hint}</span> : null}
      {error ? <span id={errorId} className="field-error">{error}</span> : null}
    </div>
  );
}

interface NumberFieldProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type" | "size"> {
  label: string;
  suffix?: string;
  error?: string;
  hint?: string;
}

export function NumberField({ label, suffix, error, hint, id, className, value, onChange, onBlur, ...props }: NumberFieldProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const descriptionId = `${inputId}-description`;
  const errorId = `${inputId}-error`;
  const [draft, setDraft] = useState<string | null>(null);
  const displayed = draft !== null ? draft : (value ?? "");

  return (
    <div className="ui-field">
      <label htmlFor={inputId}>{label}</label>
      <div className="ui-number-wrap">
        <input
          {...props}
          id={inputId}
          type="number"
          value={displayed}
          onChange={(e) => {
            const raw = e.currentTarget.value;
            // Strip leading zeros on integers ("0100" -> "100") while keeping "0" and decimals ("0.5").
            const normalized = raw.replace(/^(-?)0+(\d)/, "$1$2");
            setDraft(normalized);
            if (normalized === "" || normalized === "-" || normalized === "." || normalized === "-.") return;
            if (normalized !== raw) e.currentTarget.value = normalized;
            onChange?.(e);
          }}
          onBlur={(e) => {
            setDraft(null);
            onBlur?.(e);
          }}
          className={clsx("ui-input ui-number-input", className)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : hint ? descriptionId : undefined}
        />
        {suffix ? <span className="ui-number-suffix">{suffix}</span> : null}
      </div>
      {hint && !error ? <span id={descriptionId} className="field-hint">{hint}</span> : null}
      {error ? <span id={errorId} className="field-error">{error}</span> : null}
    </div>
  );
}

interface SelectFieldProps {
  label: string;
  options: ReadonlyArray<{ label: string; value: string }>;
  value?: string;
  defaultValue?: string;
  name?: string;
  hint?: string;
  error?: string;
  disabled?: boolean;
  required?: boolean;
  onValueChange?: (value: string) => void;
}

export function SelectField({
  label,
  options,
  value,
  defaultValue,
  name,
  hint,
  error,
  disabled,
  required,
  onValueChange,
}: SelectFieldProps) {
  const generatedId = useId();
  const descriptionId = `${generatedId}-description`;
  const errorId = `${generatedId}-error`;
  return (
    <div className="ui-field">
      <BaseSelect.Root
        items={options}
        value={value}
        defaultValue={defaultValue}
        onValueChange={(nextValue) => {
          if (typeof nextValue === "string") onValueChange?.(nextValue);
        }}
        name={name}
        disabled={disabled}
        required={required}
      >
        <BaseSelect.Label className="ui-field-label">{label}</BaseSelect.Label>
        <BaseSelect.Trigger
          className="ui-select-trigger"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : hint ? descriptionId : undefined}
        >
          <BaseSelect.Value placeholder="Choose an option" />
          <BaseSelect.Icon><ChevronDown size={16} aria-hidden="true" /></BaseSelect.Icon>
        </BaseSelect.Trigger>
        <BaseSelect.Portal>
          <BaseSelect.Positioner className="ui-select-positioner" sideOffset={4}>
            <BaseSelect.Popup className="ui-select-popup">
              <BaseSelect.List className="ui-select-list">
                {options.map((option) => (
                  <BaseSelect.Item key={option.value} value={option.value} className="ui-select-item">
                    <BaseSelect.ItemIndicator className="ui-select-indicator"><Check size={14} aria-hidden="true" /></BaseSelect.ItemIndicator>
                    <BaseSelect.ItemText>{option.label}</BaseSelect.ItemText>
                  </BaseSelect.Item>
                ))}
              </BaseSelect.List>
            </BaseSelect.Popup>
          </BaseSelect.Positioner>
        </BaseSelect.Portal>
      </BaseSelect.Root>
      {hint && !error ? <span id={descriptionId} className="field-hint">{hint}</span> : null}
      {error ? <span id={errorId} className="field-error">{error}</span> : null}
    </div>
  );
}

export function SliderField({
  label,
  value,
  min,
  max,
  step,
  onChange,
  unit,
  id,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  id?: string;
  onChange: (value: number) => void;
}) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  return (
    <div className="ui-field">
      <label htmlFor={inputId} className="slider-label">
        <span>{label}</span>
        <output className="code-value" htmlFor={inputId}>{value}{unit ? ` ${unit}` : ""}</output>
      </label>
      <input
        id={inputId}
        className="ui-range"
        type="range"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
      />
    </div>
  );
}

export function SwitchField({
  label,
  checked,
  onCheckedChange,
  disabled,
}: {
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  const [armed, setArmed] = useState(false);

  return (
    <div className="ui-switch-row">
      <span>{label}</span>
      <BaseSwitch.Root
        checked={checked}
        onCheckedChange={(next) => {
          setArmed(true);
          onCheckedChange(next);
        }}
        disabled={disabled}
        className={clsx("ui-switch", armed && "is-init")}
        aria-label={label}
      >
        <BaseSwitch.Thumb className="ui-switch-thumb" />
      </BaseSwitch.Root>
    </div>
  );
}

export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onValueChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<{ label: string; value: T }>;
  onValueChange: (value: T) => void;
}) {
  const activeIndex = options.findIndex((option) => option.value === value);
  const { barRef, pillRef, setItemRef } = useSlidingPill(activeIndex, options.length);

  return (
    <div ref={barRef} className="ui-segmented" role="group" aria-label={label}>
      <span ref={pillRef} className="t-tabs-pill ui-segmented-pill" aria-hidden="true" />
      {options.map((option, index) => (
        <button
          key={option.value}
          ref={setItemRef(index)}
          type="button"
          className="ui-segment-button"
          aria-pressed={value === option.value}
          onClick={() => onValueChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function TreeRow({
  children,
  selected = false,
  depth = 0,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { selected?: boolean; depth?: number }) {
  return (
    <button
      {...props}
      type={props.type ?? "button"}
      className={clsx("ui-tree-row", className)}
      data-selected={selected}
      style={{ paddingInlineStart: `calc(var(--space-2) + ${depth} * var(--space-4))`, ...props.style }}
    >
      {children}
    </button>
  );
}

export function AccordionSection({
  title,
  children,
  defaultOpen = false,
}: {
  title: string;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen ?? false);
  const panelId = useId();

  return (
    <div className="ui-accordion t-acc" data-open={open ? "true" : "false"}>
      <button
        type="button"
        className="ui-accordion-summary"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
      >
        <span>{title}</span>
        <span className="t-acc-chevron ui-accordion-chevron" aria-hidden="true">
          <ChevronDown size={15} />
        </span>
      </button>
      <div id={panelId} className="t-acc-panel" aria-hidden={!open} inert={!open || undefined}>
        <div className="t-acc-panel-inner">
          <div className="ui-accordion-content">{children}</div>
        </div>
      </div>
    </div>
  );
}

export const MenuRoot = BaseMenu.Root;
export const MenuPortal = BaseMenu.Portal;
export const MenuTrigger = BaseMenu.Trigger;
export function MenuPositioner({ className, ...props }: ComponentProps<typeof BaseMenu.Positioner>) {
  return <BaseMenu.Positioner {...props} className={clsx("ui-menu-positioner", className)} />;
}
export const MenuSeparator = BaseMenu.Separator;

export function MenuPopup({ className, ...props }: ComponentProps<typeof BaseMenu.Popup>) {
  return <BaseMenu.Popup {...props} className={clsx("ui-menu-popup", className)} />;
}

export function MenuItem({ className, "data-sound": dataSound, ...props }: ComponentProps<typeof BaseMenu.Item> & { "data-sound"?: string }) {
  return <BaseMenu.Item {...props} data-sound={dataSound} className={clsx("ui-menu-item", className)} />;
}

export const ContextMenuRoot = BaseContextMenu.Root;
export const ContextMenuTrigger = BaseContextMenu.Trigger;
export const ContextMenuPortal = BaseContextMenu.Portal;
export function ContextMenuPositioner({ className, ...props }: ComponentProps<typeof BaseContextMenu.Positioner>) {
  return <BaseContextMenu.Positioner {...props} className={clsx("ui-menu-positioner", className)} />;
}
export const ContextMenuSeparator = BaseContextMenu.Separator;

export function ContextMenuPopup({ className, ...props }: ComponentProps<typeof BaseContextMenu.Popup>) {
  return <BaseContextMenu.Popup {...props} className={clsx("ui-context-popup", className)} />;
}

export function ContextMenuItem({ className, ...props }: ComponentProps<typeof BaseContextMenu.Item>) {
  return <BaseContextMenu.Item {...props} className={clsx("ui-context-item", className)} />;
}

export const PopoverRoot = BasePopover.Root;
export const PopoverTrigger = BasePopover.Trigger;
export const PopoverPortal = BasePopover.Portal;
export const PopoverPositioner = BasePopover.Positioner;

export function PopoverPopup({ className, ...props }: ComponentProps<typeof BasePopover.Popup>) {
  return <BasePopover.Popup {...props} className={clsx("ui-popover-popup", className)} />;
}

export const DialogRoot = BaseDialog.Root;
export const DialogTrigger = BaseDialog.Trigger;
export const DialogClose = BaseDialog.Close;
export const DialogPortal = BaseDialog.Portal;

export function DialogBackdrop({ className, ...props }: ComponentProps<typeof BaseDialog.Backdrop>) {
  return <BaseDialog.Backdrop {...props} className={clsx("ui-dialog-backdrop", className)} />;
}

export function DialogPopup({ className, ...props }: ComponentProps<typeof BaseDialog.Popup>) {
  return <BaseDialog.Popup {...props} className={clsx("ui-dialog-popup", className)} />;
}

export function DialogTitle({ className, ...props }: ComponentProps<typeof BaseDialog.Title>) {
  return <BaseDialog.Title {...props} className={clsx("ui-dialog-title", className)} />;
}

export const DialogDescription = BaseDialog.Description;
export const TooltipProvider = BaseTooltip.Provider;
export const TooltipRoot = BaseTooltip.Root;
export const TooltipTrigger = BaseTooltip.Trigger;
export const TooltipPortal = BaseTooltip.Portal;
export const TooltipPositioner = BaseTooltip.Positioner;

export function TooltipPopup({ className, ...props }: ComponentProps<typeof BaseTooltip.Popup>) {
  return <BaseTooltip.Popup {...props} className={clsx("ui-tooltip-popup", className)} />;
}

export const TabsRoot = BaseTabs.Root;
export const TabsPanel = BaseTabs.Panel;

export function TabsList({ className, ...props }: ComponentProps<typeof BaseTabs.List>) {
  return <BaseTabs.List {...props} className={clsx("ui-tabs-list", className)} />;
}

export function TabsTab({ className, ...props }: ComponentProps<typeof BaseTabs.Tab>) {
  return <BaseTabs.Tab {...props} className={clsx("ui-tabs-tab", className)} />;
}

export function TabsIndicator({ className, ...props }: ComponentProps<typeof BaseTabs.Indicator>) {
  return <BaseTabs.Indicator {...props} className={clsx("ui-tabs-indicator", className)} />;
}

export function SurfaceLabel({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={clsx("ui-label", className)}>{children}</div>;
}

export function useFieldId(prefix: string) {
  const id = useId();
  return `${prefix}-${id}`;
}

export const BaseAccordion = Accordion;
