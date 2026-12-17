// The composer toolbar's two pickers: what the session may do, and on which model.

import { useEffect } from "react";
import { Check, ChevronDown, Cpu, ShieldCheck, ShieldOff, TriangleAlert } from "lucide-react";
import type { ModelList, PermissionMode } from "@sakana-gui/protocol";

import { formatTokens, t } from "../i18n";
import { Dropdown, MenuItem, MenuLabel, MenuSeparator } from "../ui";

const MODES: PermissionMode[] = ["read-only", "workspace-write", "full-access"];

/** The mode's badge: quiet for the confined ones, loud for Full access. */
export function modeLook(mode: PermissionMode): { label: string; className: string; icon: typeof ShieldCheck } {
  switch (mode) {
    case "full-access":
      return { label: t("mode.full-access"), className: "bg-warning-soft text-warning", icon: ShieldOff };
    case "read-only":
      return { label: t("mode.read-only"), className: "text-muted", icon: ShieldCheck };
    default:
      return { label: t("mode.workspace-write"), className: "text-muted", icon: ShieldCheck };
  }
}

export function ModePicker({
  value,
  onChange,
  sandboxEnforced,
  warning,
  openSignal = 0,
  onOpened,
}: {
  value: PermissionMode;
  onChange: (mode: PermissionMode) => void;
  /** Whether this host can confine shell commands at all. */
  sandboxEnforced: boolean;
  warning: string | null;
  /** Opens the menu when this changes to a non-zero value. */
  openSignal?: number;
  onOpened?: () => void;
}) {
  useEffect(() => {
    if (openSignal) onOpened?.();
  }, [openSignal, onOpened]);
  const look = modeLook(value);
  const Icon = look.icon;
  return (
    <Dropdown
      align="start"
      openSignal={openSignal}
      className="shrink-0"
      trigger={({ toggle }) => (
        <button
          type="button"
          onClick={toggle}
          title={t("mode.permission")}
          className={`flex h-7 items-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-[12.5px] font-medium transition-colors hover:bg-hover ${look.className}`}
        >
          <Icon className="h-3.5 w-3.5 shrink-0" />
          {/* The word goes first when the toolbar is tight; the shield stays. */}
          <span className="hidden @[400px]:inline">{look.label}</span>
          <ChevronDown className="h-3 w-3 shrink-0 opacity-60" />
        </button>
      )}
    >
      {(close) => (
        <div className="w-[340px]">
          <MenuLabel>{t("mode.permission")}</MenuLabel>
          {MODES.map((mode) => {
            const look = modeLook(mode);
            const Icon = look.icon;
            return (
              <button
                key={mode}
                type="button"
                role="menuitem"
                data-selected={value === mode || undefined}
                onClick={() => {
                  onChange(mode);
                  close();
                }}
                className={`flex w-full items-start gap-3 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-hover focus-visible:bg-hover focus-visible:outline-none ${
                  value === mode ? "bg-hover" : ""
                }`}
              >
                <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${mode === "full-access" ? "text-warning" : "text-muted"}`} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium">{look.label}</span>
                  <span className="block text-xs leading-relaxed text-muted">{t(`mode.${mode}.desc`)}</span>
                </span>
                {value === mode && <Check className="mt-1 h-4 w-4 shrink-0 text-accent" />}
              </button>
            );
          })}
          {!sandboxEnforced && (
            <>
              <MenuSeparator />
              <div className="flex items-start gap-2 px-2.5 py-2 text-xs leading-relaxed text-warning">
                <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{t("mode.noSandbox", { mode: t(`mode.${value === "full-access" ? "workspace-write" : value}`) })}</span>
              </div>
            </>
          )}
          {warning && value !== "full-access" && (
            <div className="px-2.5 pb-2 text-xs leading-relaxed text-warning">{t("mode.weakSandbox", { warning })}</div>
          )}
        </div>
      )}
    </Dropdown>
  );
}

export function ModelPicker({
  model,
  effort,
  models,
  onChange,
  openSignal = 0,
  onOpened,
}: {
  model: string;
  effort: string | null;
  models: ModelList | null;
  onChange: (model: string, effort: string | null) => void;
  /** Opens the menu when this changes to a non-zero value. */
  openSignal?: number;
  onOpened?: () => void;
}) {
  useEffect(() => {
    if (openSignal) onOpened?.();
  }, [openSignal, onOpened]);
  const list = models?.models ?? [];
  return (
    <Dropdown
      align="start"
      openSignal={openSignal}
      className="min-w-0 max-w-[260px]"
      trigger={({ toggle }) => (
        <button
          type="button"
          onClick={toggle}
          title={t("model.title")}
          className="flex h-7 w-full min-w-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-[12.5px] font-medium text-muted transition-colors hover:bg-hover hover:text-fg"
        >
          <Cpu className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{model}</span>
          {effort && <span className="hidden shrink-0 text-faint @xl:inline">· {effort}</span>}
          <ChevronDown className="h-3 w-3 shrink-0 opacity-60" />
        </button>
      )}
    >
      {(close) => (
        <div className="w-[340px]">
          <MenuLabel>{t("model.title")}</MenuLabel>
          {list.length === 0 && <div className="px-2.5 py-2 text-xs text-muted">{model}</div>}
          {list.map((entry) => (
            <div key={entry.id}>
              <MenuItem
                selected={entry.id === model}
                disabled={entry.reasoning_efforts.length === 0}
                onSelect={() => {
                  // Keep the effort when the model accepts it; else its first level.
                  const next = entry.reasoning_efforts.includes(effort ?? "") ? effort : (entry.reasoning_efforts[0] ?? null);
                  onChange(entry.id, next);
                  close();
                }}
                icon={<span className={`inline-block h-2 w-2 rounded-full ${entry.is_preferred ? "bg-accent" : "bg-border-strong"}`} />}
                hint={entry.context_window ? t("model.context", { window: formatTokens(entry.context_window) }) : undefined}
              >
                <span className="font-mono">{entry.id}</span>
                {entry.id === model && <Check className="ml-2 inline h-3.5 w-3.5 text-accent" />}
              </MenuItem>
              {entry.id === model && entry.reasoning_efforts.length > 1 && (
                <div className="flex items-center gap-1 px-2.5 pb-2 pl-9 pt-0.5">
                  <span className="mr-1 text-[11px] text-faint">{t("model.effort")}</span>
                  {entry.reasoning_efforts.map((level) => (
                    <button
                      key={level}
                      type="button"
                      onClick={() => {
                        onChange(entry.id, level);
                        close();
                      }}
                      className={`rounded-md px-2 py-0.5 text-[11.5px] font-medium transition-colors ${
                        effort === level ? "bg-accent-soft text-accent" : "text-muted hover:bg-hover"
                      }`}
                    >
                      {level}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
          {models?.error && <div className="px-2.5 pb-2 pt-1 text-xs text-warning">{models.error}</div>}
        </div>
      )}
    </Dropdown>
  );
}
