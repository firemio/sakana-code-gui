// What covers the app: the screens that stand between the user and a
// conversation (the runtime's address, the sign-in), the dialogs the store
// asks for, the shortcuts overlay, the command palette, and toasts.

import { useEffect, useState, type ReactNode } from "react";
import { CircleAlert, Check, ExternalLink, FileText, Fish, Info, Search, TriangleAlert, X } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { isRuntimeUrl, type FileContent } from "@sakana-gui/protocol";

import { basename, relativeTime, t, type Key } from "../i18n";
import { openExternal, pickFolder } from "../platform";
import { useApp } from "../store";
import { Button, IconButton, Kbd, Modal, Spinner } from "../ui";

const CONSOLE_URL = "https://console.sakana.ai";

/** A full-page card: the shell of every blocking screen. */
function Screen({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center bg-bg p-6">
      <div className="fade-up w-full max-w-[440px] rounded-2xl border border-border bg-raised p-8 shadow-panel">{children}</div>
    </div>
  );
}

function Brand() {
  return (
    <div className="mb-5 flex items-center gap-3">
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent-soft text-accent">
        <Fish className="h-5 w-5" />
      </div>
      <div>
        <div className="text-[17px] font-semibold tracking-tight">{t("app.name")}</div>
        <div className="text-[12px] text-faint">{t("app.unofficial")}</div>
      </div>
    </div>
  );
}

// ── Runtime address ─────────────────────────────────────────────────────

/** Seen in a browser: where is the runtime? */
export function ConnectScreen({ error }: { error: string | null }) {
  const [url, setUrl] = useState("");
  const [invalid, setInvalid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const connect = useApp((state) => state.boot);
  const submit = async (value: string) => {
    const trimmed = value.trim();
    if (!isRuntimeUrl(trimmed)) {
      setInvalid(t("connect.invalid"));
      return;
    }
    setBusy(true);
    setInvalid(null);
    const failure = await connect(trimmed);
    setBusy(false);
    if (failure) setInvalid(failure);
  };
  return (
    <Screen>
      <Brand />
      <h1 className="text-[20px] font-semibold tracking-tight">{t("connect.title")}</h1>
      <p className="mt-2 text-[13.5px] leading-relaxed text-muted">{t("connect.body")}</p>
      <form
        className="mt-5"
        onSubmit={(event) => {
          event.preventDefault();
          void submit(url);
        }}
      >
            <label className="mb-1.5 block text-[12.5px] font-medium" htmlFor="runtime-url">
          {t("connect.url")}
        </label>
        <input
          id="runtime-url"
          autoFocus
          value={url}
          spellCheck={false}
          onChange={(event) => setUrl(event.target.value)}
          placeholder={t("connect.placeholder")}
          className="w-full rounded-lg border border-border bg-inset px-3 py-2 font-mono text-[13px] outline-none focus:border-border-strong"
        />
        {(invalid || error) && <div className="mt-2 text-[12.5px] text-danger">{invalid ?? error}</div>}
        <Button variant="primary" type="submit" disabled={busy} className="mt-4 w-full justify-center">
          {busy ? <Spinner className="h-3.5 w-3.5 text-on-accent" /> : null}
          {busy ? t("connect.connecting") : t("connect.button")}
        </Button>
      </form>
      <div className="mt-5 rounded-lg bg-inset px-3 py-2 font-mono text-[12px] text-muted">{t("connect.howto")}</div>
    </Screen>
  );
}

// ── Sign-in ─────────────────────────────────────────────────────────────

/**
 * A browser sign-in under way: the address to open by hand where no browser
 * did, what to answer the browser when it asks — said before it does — and
 * the way back when the key does not come.
 */
export function WaitingForBrowser({ pasteInstead }: { pasteInstead: () => void }) {
  const { url, cancelLogin } = useApp(
    useShallow((state) => ({ url: state.login?.url, cancelLogin: state.cancelLogin })),
  );
  if (!url) return null;
  // Where Chrome and Edge keep a site's permissions, for the console the page is on.
  const site = encodeURIComponent(new URL(url).origin);
  return (
    <div className="text-[13px] text-muted">
      <div className="flex flex-wrap items-center gap-3">
        <Spinner />
        {t("signin.waiting")}
        <a
          href={url}
          onClick={(event) => {
            event.preventDefault();
            void openExternal(url).catch(() => undefined);
          }}
          className="text-accent underline"
        >
          {t("signin.openConsole")}
        </a>
        {/* At the end of the row, or of its own when the words before it fill the first. */}
        <Button variant="ghost" className="ml-auto" onClick={cancelLogin}>
          {t("signin.cancel")}
        </Button>
      </div>
      <p className="mt-2 text-[12px]">{t("signin.browserPermission")}</p>
      <p className="mt-2 text-[12px]">{t("signin.byHand")}</p>
      <code className="mt-1 block max-w-full rounded-md bg-inset px-2 py-1 font-mono text-[11.5px] break-all select-all text-faint">{url}</code>
      <details className="mt-2 text-[12px]">
        <summary className="cursor-pointer select-none hover:text-fg">{t("signin.notDelivered")}</summary>
        <p className="mt-1.5 leading-relaxed">{t("signin.notDeliveredBody")}</p>
        <code className="mt-1 block max-w-full rounded-md bg-inset px-2 py-1 font-mono text-[11.5px] break-all select-all text-faint">{`chrome://settings/content/siteDetails?site=${site}`}</code>
        <code className="mt-1 block max-w-full rounded-md bg-inset px-2 py-1 font-mono text-[11.5px] break-all select-all text-faint">{`edge://settings/privacy/sitePermissions/allSites/siteDetails?site=${site}`}</code>
        <p className="mt-1.5 leading-relaxed">{t("signin.notDeliveredEitherWay")}</p>
        <Button className="mt-2" onClick={pasteInstead}>
          {t("signin.pasteInstead")}
        </Button>
      </details>
    </div>
  );
}

/** The two ways to sign in, and the states between: a login in progress, or a key being pasted. */
export function SignInPanel() {
  const { login, startBrowserLogin, cancelLogin, setApiKey } = useApp(
    useShallow((state) => ({
      login: state.login,
      startBrowserLogin: state.startBrowserLogin,
      cancelLogin: state.cancelLogin,
      setApiKey: state.setApiKey,
    })),
  );
  const [key, setKey] = useState("");
  const [pasting, setPasting] = useState(false);
  const [saving, setSaving] = useState(false);

  if (login) {
    return (
      <WaitingForBrowser
        pasteInstead={() => {
          cancelLogin();
          setPasting(true);
        }}
      />
    );
  }
  if (pasting) {
    return (
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={async (event) => {
          event.preventDefault();
          const trimmed = key.trim();
          if (!trimmed) return;
          setSaving(true);
          await setApiKey(trimmed);
          setSaving(false);
          setKey("");
          setPasting(false);
        }}
      >
        <input
          autoFocus
          value={key}
          onChange={(event) => setKey(event.target.value)}
          placeholder={t("signin.keyPlaceholder")}
          spellCheck={false}
          autoComplete="off"
          className="w-[280px] rounded-lg border border-border bg-inset px-2.5 py-1.5 font-mono text-[12.5px] outline-none focus:border-border-strong"
        />
        <Button variant="primary" type="submit" disabled={!key.trim() || saving}>
          {t("signin.save")}
        </Button>
        <Button variant="ghost" onClick={() => setPasting(false)}>
          {t("signin.cancel")}
        </Button>
      </form>
    );
  }
  return (
    <div className="flex items-center gap-2">
      <Button variant="primary" onClick={() => void startBrowserLogin()}>
        {t("signin.browser")}
      </Button>
      <Button onClick={() => setPasting(true)}>{t("signin.paste")}</Button>
    </div>
  );
}

/** The gate in front of everything until there is a key. */
export function SignInScreen() {
  return (
    <Screen>
      <Brand />
      <h1 className="text-[20px] font-semibold tracking-tight">{t("signin.title")}</h1>
      <p className="mt-2 text-[13.5px] leading-relaxed text-muted">{t("signin.body")}</p>
      <div className="mt-5">
        <SignInPanel />
      </div>
      <a
        href={CONSOLE_URL}
        onClick={(event) => {
          event.preventDefault();
          void openExternal(CONSOLE_URL);
        }}
        className="mt-5 inline-flex items-center gap-1 text-[12.5px] text-accent underline"
      >
        {t("signin.getkey")} <ExternalLink className="h-3 w-3" />
      </a>
    </Screen>
  );
}

// ── Trust ───────────────────────────────────────────────────────────────

/** A project's instructions, listed for review before the agent loads them. */
function PromptFile({ path }: { path: string }) {
  const [open, setOpen] = useState(false);
  const [content, setContent] = useState<FileContent | null | undefined>(undefined);
  useEffect(() => {
    if (!open || content !== undefined) return;
    let cancelled = false;
    useApp.getState()
      .client?.call("fs.read_file", { path })
      .then((file) => {
        if (!cancelled) setContent(file);
      })
      .catch(() => {
        if (!cancelled) setContent(null);
      });
    return () => {
      cancelled = true;
    };
  }, [open, content, path]);
  const lines = content?.text ? content.text.replace(/\r\n/g, "\n").split("\n").slice(0, 120) : [];
  return (
    <div className="rounded-lg border border-border">
      <button type="button" onClick={() => setOpen((value) => !value)} className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-hover">
        <FileText className="h-3.5 w-3.5 shrink-0 text-faint" />
        <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{path}</span>
        <span className="shrink-0 text-[11.5px] text-faint">{open ? t("block.hideDetails") : t("trust.review")}</span>
      </button>
      {open && (
        <pre className="max-h-48 overflow-auto border-t border-border bg-inset px-3 py-2 font-mono text-[11.5px] leading-relaxed text-muted">
          {content === undefined ? t("files.loading") : content === null || content.text === null ? t("files.unreadable") : lines.join("\n")}
        </pre>
      )}
    </div>
  );
}

export function TrustDialog() {
  const { trust, resolveTrust } = useApp(useShallow((state) => ({ trust: state.trust, resolveTrust: state.resolveTrust })));
  if (!trust) return null;
  return (
    <Modal
      title={t("trust.title")}
      onClose={() => resolveTrust(false)}
      footer={
        <>
          <Button variant="ghost" onClick={() => resolveTrust(false)}>
            {t("trust.cancel")}
          </Button>
          <Button variant="primary" onClick={() => resolveTrust(true)}>
            {t("trust.accept")}
          </Button>
        </>
      }
    >
      <p className="text-[13.5px] leading-relaxed">{t("trust.body", { project: basename(trust.project) })}</p>
      <div className="mt-1 font-mono text-[12px] text-faint">{trust.project}</div>
      <div className="mb-2 mt-4 text-[12px] font-medium uppercase tracking-wide text-faint">{t("trust.files")}</div>
      <div className="space-y-1">
        {trust.promptFiles.length === 0 && <div className="text-[13px] text-muted">—</div>}
        {trust.promptFiles.map((path) => (
          <PromptFile key={path} path={path} />
        ))}
      </div>
    </Modal>
  );
}

// ── Confirmation ────────────────────────────────────────────────────────

export function ConfirmDialog() {
  const { confirm, resolveConfirm } = useApp(useShallow((state) => ({ confirm: state.confirm, resolveConfirm: state.resolveConfirm })));
  if (!confirm) return null;
  return (
    <Modal
      title={confirm.title}
      onClose={() => resolveConfirm(false)}
      width="max-w-md"
      footer={
        <>
          <Button variant="ghost" onClick={() => resolveConfirm(false)}>
            {t("confirm.cancel")}
          </Button>
          <Button variant={confirm.danger ? "danger" : "primary"} onClick={() => resolveConfirm(true)} autoFocus>
            {confirm.confirmLabel}
          </Button>
        </>
      }
    >
      <p className="text-[13.5px] leading-relaxed text-muted">{confirm.body}</p>
    </Modal>
  );
}

/** An attached or produced image, at full size. */
export function ImageViewer() {
  const { zoom, setZoom } = useApp(useShallow((state) => ({ zoom: state.zoom, setZoom: state.setZoom })));
  if (!zoom) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={zoom.alt || t("image.zoom")}
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/80 p-8"
      onClick={() => setZoom(null)}
      onKeyDown={(event) => {
        if (event.key === "Escape") setZoom(null);
      }}
      tabIndex={-1}
      ref={(node) => node?.focus()}
    >
      <img src={zoom.source} alt={zoom.alt} className="max-h-full max-w-full rounded-lg shadow-panel" onClick={(event) => event.stopPropagation()} />
      <div className="absolute right-4 top-4">
        <IconButton label={t("image.close")} onClick={() => setZoom(null)} className="bg-raised">
          <X className="h-4 w-4" />
        </IconButton>
      </div>
    </div>
  );
}

// ── Shortcuts ───────────────────────────────────────────────────────────

const SHORTCUTS: { title: Key; rows: { keys: string[]; label: Key }[] }[] = [
  {
    title: "shortcuts.global",
    rows: [
      { keys: ["Ctrl", "N"], label: "sc.newChat" },
      { keys: ["Ctrl", "O"], label: "sc.openProject" },
      { keys: ["Ctrl", "K"], label: "sc.search" },
      { keys: ["Ctrl", ","], label: "sc.settings" },
      { keys: ["Ctrl", "B"], label: "sc.sidebar" },
      { keys: ["Ctrl", "["], label: "sc.back" },
      { keys: ["Ctrl", "]"], label: "sc.forward" },
      { keys: ["Ctrl", "Shift", "["], label: "sc.prevSession" },
      { keys: ["Ctrl", "Shift", "]"], label: "sc.nextSession" },
      { keys: ["Ctrl", "."], label: "menu.toggleFiles" },
      { keys: ["Ctrl", "Shift", "M"], label: "mode.permission" },
      { keys: ["Ctrl", "I"], label: "model.title" },
      { keys: ["Ctrl", "/"], label: "sc.shortcuts" },
    ],
  },
  {
    title: "shortcuts.composer",
    rows: [
      { keys: ["Enter"], label: "sc.send" },
      { keys: ["Shift", "Enter"], label: "sc.newline" },
      { keys: ["Ctrl", "Enter"], label: "sc.steer" },
      { keys: ["↑", "↓"], label: "sc.history" },
      { keys: ["/"], label: "sc.menu" },
      { keys: ["Esc"], label: "sc.stop" },
    ],
  },
  {
    title: "shortcuts.transcript",
    rows: [{ keys: ["Ctrl", "End"], label: "sc.bottom" }],
  },
];

export function ShortcutsOverlay() {
  const open = useApp((state) => state.shortcutsOpen);
  const setShortcutsOpen = useApp((state) => state.setShortcutsOpen);
  if (!open) return null;
  return (
    <Modal title={t("shortcuts.title")} onClose={() => setShortcutsOpen(false)} width="max-w-3xl">
      <div className="grid grid-cols-1 gap-x-10 gap-y-5 sm:grid-cols-3">
        {SHORTCUTS.map((group) => (
          <div key={group.title}>
            <div className="mb-2 text-[11px] font-medium uppercase tracking-wide text-faint">{t(group.title)}</div>
            <div className="space-y-1.5">
              {group.rows.map((row) => (
                <div key={row.label} className="flex items-center justify-between gap-3">
                  <span className="text-[13px] text-muted">{t(row.label)}</span>
                  <span className="flex shrink-0 items-center gap-1">
                    {row.keys.map((key, index) => (
                      <span key={`${row.label}-${index}`} className="flex items-center gap-1">
                        {index > 0 && <span className="text-[10px] text-faint">+</span>}
                        <Kbd>{key}</Kbd>
                      </span>
                    ))}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}

// ── Command palette ─────────────────────────────────────────────────────

interface Command {
  id: string;
  label: string;
  hint?: string;
  run: () => void;
}

export function CommandPalette() {
  const open = useApp((state) => state.paletteOpen);
  const entries = useApp((state) => state.entries);
  const inSession = useApp((state) => state.active?.kind === "session");
  const running = useApp((state) => {
    const active = state.active;
    return active?.kind === "session" && state.sessions[active.id]?.status === "running";
  });
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  useEffect(() => {
    setQuery("");
    setIndex(0);
  }, [open]);
  if (!open) return null;

  const store = useApp.getState();
  const needle = query.trim().toLowerCase();
  const commands: Command[] = [
    { id: "new", label: t("menu.newChat"), hint: "Ctrl+N", run: () => store.newChat() },
    {
      id: "open",
      label: t("menu.openProject"),
      hint: "Ctrl+O",
      run: () => void pickFolder(t("app.openProject"), t("home.pickProject")).then((path) => (path ? store.openProject(path) : undefined)),
    },
    { id: "settings", label: t("menu.settings"), hint: "Ctrl+,", run: () => store.setSettingsOpen(true) },
    { id: "shortcuts", label: t("menu.shortcuts"), hint: "Ctrl+/", run: () => store.setShortcutsOpen(true) },
    { id: "sidebar", label: t("app.sidebar"), hint: "Ctrl+B", run: () => store.setSettings({ sidebarCollapsed: !store.settings.sidebarCollapsed }) },
    { id: "files", label: t("menu.toggleFiles"), hint: "Ctrl+.", run: () => void store.setFilePanel(!store.filePanel.open) },
    { id: "compact", label: t("menu.compact"), run: () => void store.compact() },
    { id: "fork", label: t("menu.fork"), run: () => void store.fork() },
    { id: "stop", label: t("sc.stop"), hint: "Esc", run: () => void store.interrupt() },
  ].filter((command) => {
    if ((command.id === "compact" || command.id === "fork") && !inSession) return false;
    if (command.id === "stop" && !running) return false;
    return !needle || command.label.toLowerCase().includes(needle);
  });
  const sessions = entries
    .filter((entry) => !needle || entry.title.toLowerCase().includes(needle) || entry.project.toLowerCase().includes(needle))
    .slice(0, 8);
  const total = commands.length + sessions.length;
  const current = Math.min(index, Math.max(0, total - 1));
  const run = (at: number) => {
    store.setPaletteOpen(false);
    if (at < commands.length) commands[at]?.run();
    else void store.showSession(sessions[at - commands.length]?.id as string);
  };
  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center bg-black/30 pt-[12vh]" onPointerDown={() => store.setPaletteOpen(false)}>
      <div
        role="dialog"
        aria-label={t("app.search")}
        className="fade-up flex max-h-[60vh] w-[620px] max-w-[92vw] flex-col overflow-hidden rounded-2xl border border-border bg-raised shadow-panel"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-border px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-faint" />
          <input
            autoFocus
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setIndex(total ? (current + 1) % total : 0);
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setIndex(total ? (current + total - 1) % total : 0);
              } else if (event.key === "Enter") {
                event.preventDefault();
                run(current);
              } else if (event.key === "Escape") {
                event.preventDefault();
                store.setPaletteOpen(false);
              }
            }}
            placeholder={t("app.searchPlaceholder")}
            className="flex-1 bg-transparent text-[14.5px] outline-none placeholder:text-faint"
          />
          <kbd className="rounded border border-border bg-inset px-1.5 font-sans text-[10.5px] text-faint">Esc</kbd>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2" role="listbox">
          {total === 0 && <div className="px-3 py-6 text-center text-[13px] text-muted">{t("palette.empty")}</div>}
          {commands.length > 0 && <div className="px-2.5 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-faint">{t("palette.commands")}</div>}
          {commands.map((command, at) => (
            <button
              key={command.id}
              type="button"
              role="option"
              aria-selected={current === at}
              onMouseEnter={() => setIndex(at)}
              onClick={() => run(at)}
              className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-[13px] transition-colors ${current === at ? "bg-hover" : ""}`}
            >
              <span className="flex-1">{command.label}</span>
              {command.hint && <span className="font-sans text-[11px] text-faint">{command.hint}</span>}
            </button>
          ))}
          {sessions.length > 0 && <div className="px-2.5 pb-1 pt-3 text-[11px] font-medium uppercase tracking-wide text-faint">{t("palette.sessions")}</div>}
          {sessions.map((entry, at) => {
            const position = commands.length + at;
            return (
              <button
                key={entry.id}
                type="button"
                role="option"
                aria-selected={current === position}
                onMouseEnter={() => setIndex(position)}
                onClick={() => run(position)}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors ${current === position ? "bg-hover" : ""}`}
              >
                <span className="flex-1 truncate text-[13px]">{entry.title}</span>
                <span className="shrink-0 font-mono text-[11px] text-faint">{basename(entry.project)}</span>
                {entry.status === "running" ? <Spinner className="h-3 w-3 shrink-0" /> : <span className="shrink-0 text-[11px] text-faint">{relativeTime(entry.updated_ms)}</span>}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ── Toasts ──────────────────────────────────────────────────────────────

const TOAST_ICON = {
  info: { icon: Info, className: "text-muted" },
  success: { icon: Check, className: "text-success" },
  error: { icon: CircleAlert, className: "text-danger" },
  attention: { icon: TriangleAlert, className: "text-warning" },
} as const;

export function Toasts() {
  const { toasts, dismissToast } = useApp(useShallow((state) => ({ toasts: state.toasts, dismissToast: state.dismissToast })));
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[75] flex w-[340px] flex-col gap-2">
      {toasts.map((toast) => {
        const look = TOAST_ICON[toast.kind];
        const Icon = look.icon;
        return (
          <div
            key={toast.id}
            role="status"
            className="toast pointer-events-auto flex items-start gap-3 rounded-xl border border-border bg-raised px-3.5 py-3 shadow-panel"
          >
            <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${look.className}`} />
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium">{toast.title}</div>
              {toast.body && <div className="mt-0.5 break-words text-[12px] leading-relaxed text-muted">{toast.body}</div>}
              {toast.action && (
                <button
                  type="button"
                  onClick={() => {
                    toast.action?.run();
                    dismissToast(toast.id);
                  }}
                  className="mt-1.5 rounded-md border border-border px-2 py-0.5 text-[12px] font-medium transition-colors hover:bg-hover"
                >
                  {toast.action.label}
                </button>
              )}
            </div>
            <IconButton label={t("common.close")} size="sm" onClick={() => dismissToast(toast.id)}>
              <X className="h-3.5 w-3.5" />
            </IconButton>
          </div>
        );
      })}
    </div>
  );
}
