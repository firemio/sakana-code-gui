// Small primitives shared by every surface.

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { createPortal } from "react-dom";

import { t } from "./i18n";

/** A round icon button that explains itself on hover. */
export function IconButton({
  label,
  onClick,
  children,
  className = "",
  disabled,
  active,
  size = "md",
  ...rest
}: {
  label: string;
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  active?: boolean;
  size?: "sm" | "md";
  title?: string;
  "data-testid"?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      data-active={active || undefined}
      data-testid={rest["data-testid"]}
      className={`inline-flex shrink-0 items-center justify-center rounded-lg text-muted transition-colors duration-100 hover:bg-hover hover:text-fg active:bg-active disabled:pointer-events-none disabled:opacity-40 data-[active]:bg-active data-[active]:text-fg ${
        size === "sm" ? "h-7 w-7" : "h-8 w-8"
      } ${className}`}
    >
      {children}
    </button>
  );
}

/** A pill button. */
export function Button({
  variant = "default",
  className = "",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "default" | "primary" | "danger" | "ghost" }) {
  const look = {
    default: "border border-border bg-raised text-fg hover:bg-hover",
    primary: "bg-accent text-on-accent hover:bg-accent-hover disabled:bg-accent/50",
    danger: "bg-danger text-white hover:opacity-90 disabled:opacity-50",
    ghost: "text-muted hover:bg-hover hover:text-fg",
  }[variant];
  return (
    <button
      type="button"
      {...props}
      className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[13px] font-medium transition-colors duration-100 disabled:pointer-events-none disabled:opacity-50 ${look} ${className}`}
    />
  );
}

/** A keyboard key, as the shortcuts overlay shows it. */
export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-border bg-inset px-1.5 font-sans text-[11px] font-medium text-muted">
      {children}
    </kbd>
  );
}

/** A spinning ring, for work in progress. */
export function Spinner({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg className={`spin text-accent ${className}`} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.2" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/** A block that expands to its measured height, for collapsible details. */
export function Collapse({ open, children }: { open: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(open ? "auto" : "0px");
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (!open) {
      setHeight("0px");
      return;
    }
    setHeight(`${element.scrollHeight}px`);
    const observer = new ResizeObserver(() => setHeight(`${element.scrollHeight}px`));
    observer.observe(element);
    return () => observer.disconnect();
  }, [open]);
  return (
    <div
      ref={ref}
      style={{ height, overflow: "hidden", transition: open ? "height 160ms ease-out" : "height 120ms ease-in" }}
      aria-hidden={!open}
    >
      {children}
    </div>
  );
}

/** Run `handler` for a pointer press outside the element. */
export function useClickOutside<T extends HTMLElement>(handler: () => void, active = true) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!active) return;
    const onPointerDown = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) handler();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") handler();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [handler, active]);
  return ref;
}

/** A menu anchored below its trigger.
 *
 * Arrow keys move through its items, Enter picks one, Escape or a press
 * elsewhere closes it. */
export function Dropdown({
  trigger,
  children,
  align = "end",
  className = "",
  openSignal = 0,
}: {
  /** The button; receives the props that open the menu. */
  trigger: (props: { open: boolean; toggle: () => void }) => ReactNode;
  /** The menu's contents; receives a function that closes it. */
  children: (close: () => void) => ReactNode;
  align?: "start" | "end";
  className?: string;
  /** Opens the menu whenever this number changes to a non-zero value. */
  openSignal?: number;
}) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const anchor = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (openSignal) setOpen(true);
  }, [openSignal]);
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (anchor.current?.contains(target) || menu.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const items = () =>
    Array.from(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? []);

  return (
    <div ref={anchor} className={`relative ${className}`}>
      {trigger({ open, toggle: () => setOpen((value) => !value) })}
      {open &&
        createPortal(
          <div
            // Positioned under the trigger on mount, and again whenever it resizes.
            ref={(node) => {
              menu.current = node;
              if (!node) return;
              const rect = anchor.current?.getBoundingClientRect();
              if (!rect) return;
              const place = () => {
                const width = node.offsetWidth;
                const below = rect.bottom + 6;
                const height = node.offsetHeight;
                const flip = below + height > window.innerHeight - 8 && rect.top - 6 - height > 8;
                node.style.top = `${flip ? Math.max(8, rect.top - 6 - height) : below}px`;
                node.style.left = `${Math.max(8, Math.min(align === "end" ? rect.right - width : rect.left, window.innerWidth - width - 8))}px`;
                node.style.minWidth = `${Math.max(rect.width, 180)}px`;
              };
              place();
              new ResizeObserver(place).observe(node);
              // Start on the current item, else the first.
              const current = node.querySelector<HTMLElement>('[role="menuitem"][data-selected="true"]');
              (current ?? items()[0])?.focus();
            }}
            role="menu"
            onKeyDown={(event) => {
              const list = items();
              const current = list.findIndex((item) => item === document.activeElement);
              let next = current;
              if (event.key === "ArrowDown") next = current < 0 ? 0 : (current + 1) % list.length;
              else if (event.key === "ArrowUp") next = current < 0 ? list.length - 1 : (current + list.length - 1) % list.length;
              else if (event.key === "Home") next = 0;
              else if (event.key === "End") next = list.length - 1;
              else if (event.key === "Tab") {
                setOpen(false);
                return;
              } else return;
              event.preventDefault();
              event.stopPropagation();
              list[next]?.focus();
            }}
            className="fade-up fixed z-50 max-h-[70vh] overflow-y-auto rounded-xl border border-border bg-raised p-1 shadow-panel"
          >
            {children(close)}
          </div>,
          document.body,
        )}
    </div>
  );
}

/** One row of a menu. */
export function MenuItem({
  onSelect,
  danger,
  icon,
  children,
  hint,
  disabled,
  selected,
}: {
  onSelect?: () => void;
  danger?: boolean;
  icon?: ReactNode;
  children: ReactNode;
  hint?: string;
  disabled?: boolean;
  /** The option that is currently in effect; the menu opens focused on it. */
  selected?: boolean;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      data-selected={selected || undefined}
      disabled={disabled}
      onClick={onSelect}
      className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors duration-100 hover:bg-hover focus-visible:bg-hover focus-visible:outline-none disabled:opacity-40 ${
        danger ? "text-danger hover:bg-danger-soft" : "text-fg"
      }`}
    >
      {icon && <span className="text-muted [&>svg]:h-4 [&>svg]:w-4">{icon}</span>}
      <span className="flex-1 truncate">{children}</span>
      {hint && <span className="text-xs text-faint">{hint}</span>}
    </button>
  );
}

export function MenuSeparator() {
  return <div className="my-1 h-px bg-border" />;
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <div className="px-2.5 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-faint">{children}</div>;
}

/** A centered dialog over a dimmed page. */
export function Modal({
  title,
  onClose,
  children,
  width = "max-w-lg",
  footer,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  width?: string;
  footer?: ReactNode;
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    // Captured first, so a composer's own Escape handling yields to it.
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" onPointerDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        onPointerDown={(event) => event.stopPropagation()}
        className={`fade-up flex max-h-[86vh] w-full ${width} flex-col overflow-hidden rounded-2xl border border-border bg-raised shadow-panel`}
      >
        <div className="flex items-center justify-between gap-4 border-b border-border px-5 py-3.5">
          <h2 className="text-[15px] font-semibold">{title}</h2>
          <IconButton label={t("common.close")} onClick={onClose}>
            <X className="h-4 w-4" />
          </IconButton>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-border px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** A labeled row of a settings page. */
export function Row({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6 py-3">
      <div className="min-w-0">
        <div className="text-[13.5px] font-medium">{label}</div>
        {hint && <div className="mt-0.5 text-xs leading-relaxed text-muted">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

/** A segmented control. */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="inline-flex rounded-lg border border-border bg-inset p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => onChange(option.value)}
          className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors duration-100 ${
            value === option.value ? "bg-raised text-fg shadow-sm" : "text-muted hover:text-fg"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** A toggle switch. */
export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (checked: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 rounded-full transition-colors duration-150 ${checked ? "bg-accent" : "bg-border-strong"}`}
    >
      <span
        className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform duration-150 ${
          checked ? "translate-x-[18px]" : "translate-x-0.5"
        }`}
      />
    </button>
  );
}
