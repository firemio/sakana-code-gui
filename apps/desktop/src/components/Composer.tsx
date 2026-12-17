// The composer: where the user writes.
//
// Enter sends (or Shift+Enter, by setting); while a turn runs, a message
// waits in the queue or steers the running turn with Ctrl+Enter. A `/` opens
// the command menu, a paperclip or a dropped file attaches.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from "react";
import { ArrowUp, CornerDownLeft, Paperclip, Square, X, Gauge } from "lucide-react";
import type { AttachmentPreview, SessionConfig, SessionState } from "@sakana-gui/protocol";
import { contextShare, nearCompactLimit, stripPragmas } from "@sakana-gui/protocol";

import { formatTokens, getLang, t } from "../i18n";
import { pickFiles } from "../platform";
import { useApp } from "../store";
import { useShallow } from "zustand/react/shallow";
import { ModePicker, ModelPicker } from "./Pickers";
import { Kbd, Spinner } from "../ui";

/** What `/name` does, in this app rather than in the model. */
interface SlashCommand {
  name: string;
  description: string;
  /** Takes a free-text argument after the name. */
  arg?: string;
  run: (arg: string) => void | Promise<void>;
}

const lastReply = (session: SessionState | undefined): string => {
  for (let i = (session?.blocks.length ?? 0) - 1; i >= 0; i--) {
    const block = session?.blocks[i];
    if (block?.type === "assistant" && !block.streaming && block.text.trim()) return stripPragmas(block.text);
  }
  return "";
};

/** Grow the textarea with its text, up to a cap, after which it scrolls.
 *
 * The text is measured in a hidden mirror laid out like the textarea: a
 * textarea's own `scrollHeight` means different things in different engines. */
function useAutosize(value: string, placeholder: string) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    const measure = mirror.current;
    if (!element || !measure) return;
    const fit = () => {
      const style = getComputedStyle(element);
      const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      measure.style.font = style.font;
      measure.style.padding = style.padding;
      measure.style.width = `${element.clientWidth}px`;
      measure.textContent = value || placeholder || " ";
      const cap = Math.round(window.innerHeight * 0.38);
      const wanted = Math.ceil(measure.getBoundingClientRect().height);
      const height = Math.min(Math.max(wanted, padding + parseFloat(style.lineHeight)), cap);
      element.style.height = `${height}px`;
      element.style.overflowY = wanted > cap ? "auto" : "hidden";
      element.scrollTop = element.scrollHeight;
    };
    fit();
    // Web fonts change the metrics once they are in.
    document.fonts?.ready.then(fit).catch(() => undefined);
  }, [value, placeholder]);
  return { ref, mirror };
}

/** A pill over an element, on hover. */
export function Tip({ text, children }: { text: string; children: ReactNode }) {
  return (
    <span className="group/tip relative inline-flex">
      {children}
      <span className="pointer-events-none absolute bottom-full left-1/2 z-40 mb-1.5 hidden -translate-x-1/2 whitespace-nowrap rounded-md border border-border bg-raised px-2 py-1 text-[11.5px] text-fg shadow-panel group-hover/tip:block">
        {text}
      </span>
    </span>
  );
}

export function Composer() {
  const { active, settings, models, system, send, interrupt, compact, setSteering, setMode, setModel, pickerRequest, clearPickerRequest } = useApp(
    useShallow((state) => ({
      active: state.active,
      settings: state.settings,
      models: state.models,
      system: state.system,
      send: state.send,
      interrupt: state.interrupt,
      compact: state.compact,
      setSteering: state.setSteering,
      setMode: state.setMode,
      setModel: state.setModel,
      pickerRequest: state.pickerRequest,
      clearPickerRequest: state.clearPickerRequest,
    })),
  );
  const session = useApp((state) => (active?.kind === "session" ? state.sessions[active.id] : undefined));
  const scratchPath = useApp((state) => state.appInfo?.scratch_workspace);
  const sessionRef = useRef(session);
  sessionRef.current = session;

  const [draft, setDraft] = useState("");
  const [attachments, setAttachments] = useState<AttachmentPreview[]>([]);
  const [sending, setSending] = useState(false);
  // A `/model` asks the picker to open; cleared once it has, so the next ask
  // is a fresh signal.
  const pickerTick = pickerRequest === "model" ? 1 : 0;
  const modeTick = pickerRequest === "mode" ? 1 : 0;
  const historyAt = useRef(-1);
  const historyDraft = useRef("");

  const running = session?.status === "running";
  const config: SessionConfig = session?.info?.config ?? (active?.kind === "draft" ? active.config : {});
  const mode = config.permission_mode ?? "workspace-write";
  const model = session?.info?.config.model ?? config.model ?? models?.default_model ?? "";
  const effort = session?.info?.config.reasoning_effort ?? config.effort ?? null;
  const usage = session?.usage ?? null;
  const share = contextShare(usage);
  const compactAt = usage?.contextWindow ? Math.min(1, usage.compactLimit / usage.contextWindow) : 1;

  const scratch = active?.kind === "draft" && active.project === scratchPath;
  const { ref: textarea, mirror } = useAutosize(draft, scratch ? t("composer.placeholderChat") : t("composer.placeholder"));

  // A message that did not leave (the project was not trusted) comes back
  // where it was written.
  const attach = async (paths: string[]) => {
    const store = useApp.getState();
    const previewed = await Promise.all(paths.map((path) => store.previewAttachment(path)));
    setAttachments((current) => [...current, ...previewed.filter((a): a is AttachmentPreview => a !== null)]);
  };
  useEffect(
    () =>
      useApp.subscribe((state, previous) => {
        if (!state.unsent || state.unsent === previous.unsent) return;
        const unsent = state.takeUnsent();
        if (!unsent) return;
        setDraft((current) => current || unsent.text);
        if (unsent.attachments?.length) void attach(unsent.attachments);
        textarea.current?.focus();
      }),
    [],
  );

  const commands = useMemo<SlashCommand[]>(() => {
    const store = useApp.getState();
    const id = active?.kind === "session" ? active.id : undefined;
    const builtins: SlashCommand[] = [
      { name: "help", description: t("slash.help"), run: () => store.setShortcutsOpen(true) },
      { name: "compact", description: t("slash.compact"), run: () => void store.compact() },
      { name: "model", description: t("slash.model"), run: () => useApp.setState({ pickerRequest: "model" }) },
      { name: "mode", description: t("mode.permission"), run: () => useApp.setState({ pickerRequest: "mode" }) },
      { name: "effort", description: t("slash.effort"), arg: "high|xhigh", run: (arg) => {
          if (arg) void store.setModel(model, arg);
        } },
      { name: "rename", description: t("slash.rename"), arg: "name", run: (arg) => {
          if (id) void store.renameSession(id, arg);
        } },
      { name: "fork", description: t("slash.fork"), run: () => void store.fork() },
      { name: "copy", description: t("slash.copy"), run: async () => {
        const reply = lastReply(sessionRef.current);
        if (!reply) {
          store.toast({ kind: "info", title: t("toast.noReply") });
          return;
        }
        await navigator.clipboard.writeText(reply);
        store.toast({ kind: "success", title: t("toast.copied") });
      } },
      { name: "usage", description: t("slash.usage"), run: () => useApp.setState({ settingsOpen: true, settingsTab: "account" }) },
      { name: "new", description: t("slash.new"), run: () => store.newChat() },
      { name: "clear", description: t("slash.clear"), run: () => {
          if (active?.kind === "session") store.startDraft(sessionRef.current?.project ?? "");
        } },
    ];
    const extension: SlashCommand[] = (session?.info?.ext_cmds ?? []).map((cmd) => ({
      name: cmd.name,
      description: cmd.descriptions[""] ?? cmd.descriptions[getLang()] ?? cmd.descriptions.en ?? "",
      run: (arg) =>
        void send({ text: arg ? `/${cmd.name} ${arg}` : `/${cmd.name}`, isCmd: true }),
    }));
    return [...builtins, ...extension];
  }, [active, session?.info?.ext_cmds, model, send]);

  // The command menu, while the draft starts with `/`.
  const slashQuery = draft.startsWith("/") ? draft.slice(1).split(/\s/)[0] ?? "" : null;
  const matches = slashQuery === null ? [] : commands.filter((c) => c.name.startsWith(slashQuery.split(" ")[0] ?? "") || c.name.includes(slashQuery));
  const menuOpen = slashQuery !== null && !draft.includes(" ") && matches.length > 0;
  const [highlight, setHighlight] = useState(0);
  useEffect(() => setHighlight(0), [slashQuery]);

  const submit = async (steer: boolean) => {
    const text = draft.trim();
    if (!text && attachments.length === 0) return;
    const [head, ...rest] = text.split(/\s+/);
    if (!steer && head?.startsWith("/")) {
      const command = commands.find((c) => c.name === head.slice(1));
      if (command) {
        setDraft("");
        await command.run(rest.join(" "));
        return;
      }
    }
    setSending(true);
    try {
      // What did not leave stays in the box.
      const left = await send({ text, attachments: attachments.map((a) => a.path ?? "").filter(Boolean), steer });
      if (!left) return;
      setDraft("");
      setAttachments([]);
      historyAt.current = -1;
      textarea.current?.focus();
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // An input method's own keys confirm a composition; the Enter among them
    // is not a send. (WebKit reports the composition only as key code 229.)
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (menuOpen) {
      if (event.key === "ArrowDown") { event.preventDefault(); setHighlight((h) => (h + 1) % matches.length); return; }
      if (event.key === "ArrowUp") { event.preventDefault(); setHighlight((h) => (h + matches.length - 1) % matches.length); return; }
      if (event.key === "Tab" || event.key === "Enter") {
        event.preventDefault();
        const command = matches[highlight];
        if (command) {
          if (command.arg) setDraft(`/${command.name} `);
          else {
            setDraft("");
            void command.run("");
          }
        }
        return;
      }
    }
    const meta = event.ctrlKey || event.metaKey;
    if (event.key === "Enter") {
      const plain = !event.shiftKey && !meta;
      // Enter sends by setting; off, only Ctrl+Enter does (Shift+Enter is a newline either way).
      const sends = settings.enterSends && plain;
      if (meta) {
        // While running, it steers.
        event.preventDefault();
        void submit(running);
        return;
      }
      if (sends) {
        event.preventDefault();
        void submit(false);
        return;
      }
      if (plain && !settings.enterSends) {
        // Enter inserts a newline here, which is the default.
        return;
      }
    }
    if (event.key === "Escape") {
      if (running) {
        event.preventDefault();
        void interrupt();
      } else {
        event.currentTarget.blur();
      }
      return;
    }
    const history = useApp.getState().promptHistory;
    const atStart = event.currentTarget.selectionStart === 0 && !draft.includes("\n");
    if (event.key === "ArrowUp" && atStart && history.length) {
      event.preventDefault();
      if (historyAt.current === -1) {
        historyDraft.current = draft;
        historyAt.current = history.length;
      }
      historyAt.current = Math.max(0, historyAt.current - 1);
      setDraft(history[historyAt.current] ?? draft);
    } else if (event.key === "ArrowDown" && historyAt.current >= 0) {
      event.preventDefault();
      historyAt.current += 1;
      if (historyAt.current >= history.length) {
        historyAt.current = -1;
        setDraft(historyDraft.current);
      } else setDraft(history[historyAt.current] ?? "");
    }
  };

  // In a browser a drop carries File objects without paths, which the
  // runtime cannot keep; the shell's own event below carries the paths.
  const onDrop = (event: DragEvent) => event.preventDefault();

  // Native drag-and-drop, which the webview does not surface as DOM events.
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void (async () => {
      const { getCurrentWebviewWindow } = await import("@tauri-apps/api/webviewWindow");
      const listen = await getCurrentWebviewWindow().onDragDropEvent((event) => {
        if (event.payload.type === "drop" && !disposed) void attach(event.payload.paths);
      });
      if (disposed) listen();
      else unlisten = listen;
    })();
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  return (
    <div className="shrink-0 px-5 pb-4">
      {/* A container: the toolbar keeps its labels only while they fit. */}
      <div className="@container mx-auto w-full max-w-[820px]">
        {session && session.queue.length > 0 && <QueueTray session={session} onSteer={setSteering} />}
        <div
          className="rounded-2xl border border-border bg-raised shadow-panel transition-colors focus-within:border-border-strong"
          onDragOver={(event) => event.preventDefault()}
          onDrop={onDrop}
        >
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-2 px-3 pt-3">
              {attachments.map((file) => (
                <span key={file.path ?? file.name} className="relative flex items-center gap-2 rounded-lg border border-border bg-inset py-1 pl-1 pr-2 text-xs">
                  {file.data_url ? <img src={file.data_url} alt={file.name} className="h-8 w-8 rounded-md object-cover" /> : <Paperclip className="ml-1 h-3.5 w-3.5 text-muted" />}
                  <span className="max-w-[180px] truncate">{file.name}</span>
                  <button type="button" aria-label={t("files.close")} onClick={() => setAttachments((current) => current.filter((a) => a !== file))} className="text-faint hover:text-fg">
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              ))}
            </div>
          )}
          <div className="relative">
            <div
              ref={mirror}
              aria-hidden
              className="pointer-events-none invisible absolute left-0 top-0 box-border whitespace-pre-wrap break-words"
            />
            <textarea
              ref={textarea}
              value={draft}
              rows={1}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={onKeyDown}
              placeholder={scratch ? t("composer.placeholderChat") : t("composer.placeholder")}
              className="block w-full resize-none bg-transparent px-4 pb-2.5 pt-3 text-[14.5px] leading-relaxed outline-none placeholder:text-faint"
            />
            {menuOpen && (
              <div className="fade-up absolute bottom-full left-2 z-40 mb-2 w-[420px] max-w-[90%] overflow-hidden rounded-xl border border-border bg-raised p-1 shadow-panel">
                <div className="px-2.5 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-faint">{t("slash.commands")}</div>
                {matches.map((command, index) => (
                  <button
                    key={command.name}
                    type="button"
                    onMouseEnter={() => setHighlight(index)}
                    onClick={() => {
                      if (command.arg) setDraft(`/${command.name} `);
                      else {
                        setDraft("");
                        void command.run("");
                      }
                      textarea.current?.focus();
                    }}
                    className={`flex w-full items-baseline gap-2 rounded-lg px-2.5 py-1.5 text-left ${index === highlight ? "bg-hover" : ""}`}
                  >
                    <span className="font-mono text-[13px]">/{command.name}</span>
                    {command.arg && <span className="font-mono text-[11px] text-faint">{command.arg}</span>}
                    <span className="min-w-0 flex-1 truncate text-xs text-muted">{command.description}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="flex items-center gap-1 px-2 pb-2">
            <Tip text={t("composer.attach")}>
              <button type="button" onClick={() => void pickFiles(t("composer.attach")).then(attach)} aria-label={t("composer.attach")} className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-fg">
                <Paperclip className="h-4 w-4" />
              </button>
            </Tip>
            <ModePicker
              value={mode}
              onChange={(next) => void setMode(next)}
              sandboxEnforced={system?.sandbox.enforced ?? true}
              warning={session?.info?.config.sandbox_warning ?? null}
              openSignal={modeTick}
              onOpened={clearPickerRequest}
            />
            <ModelPicker
              model={model}
              effort={effort}
              models={models}
              onChange={(m, e) => void setModel(m, e)}
              openSignal={pickerRequest === "model" ? pickerTick : 0}
              onOpened={() => clearPickerRequest()}
            />
            {session?.info && (session.info.config.deny_network || !session.info.config.network) && (
              <span className="rounded-md bg-inset px-1.5 py-0.5 text-[11px] text-muted">{t("composer.noNetwork")}</span>
            )}
            {session?.info && !session.info.config.web_search && (
              <span className="rounded-md bg-inset px-1.5 py-0.5 text-[11px] text-muted">{t("composer.noWebSearch")}</span>
            )}
            <div className="flex-1" />
            {usage && (
              <Tip text={`${t("composer.context")}: ${formatTokens(usage.contextTokens)} / ${formatTokens(usage.contextWindow)} · ${t("composer.compactHint")}`}>
                <button type="button" onClick={() => void compact()} className="group flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-[11.5px] text-muted transition-colors hover:bg-hover hover:text-fg">
                  <Gauge className="h-3.5 w-3.5" />
                  <span className="hidden w-[120px] @[640px]:block">
                    <span className="relative block h-1.5 w-full overflow-hidden rounded-full bg-inset">
                      <span className="absolute inset-y-0 left-0 rounded-full bg-border-strong" style={{ width: `${share * 100}%` }} />
                      <span className="absolute inset-y-0 w-px bg-warning" style={{ left: `${compactAt * 100}%` }} />
                    </span>
                  </span>
                  <span className={`tabular-nums ${nearCompactLimit(usage) ? "text-warning" : ""}`}>{Math.round(share * 100)}%</span>
                </button>
              </Tip>
            )}
            {running ? (
              <div className="flex items-center gap-1">
                <Tip text={t("composer.steerHint")}>
                  <button type="button" onClick={() => void submit(true)} disabled={!draft.trim()} className="flex h-8 items-center gap-1 rounded-lg px-2 text-[12px] font-medium text-muted transition-colors hover:bg-hover hover:text-fg disabled:opacity-40">
                    <CornerDownLeft className="h-3.5 w-3.5" />
                    {t("composer.steer")}
                  </button>
                </Tip>
                <button type="button" onClick={() => void submit(false)} disabled={!draft.trim()} className="flex h-8 items-center rounded-lg px-2 text-[12px] font-medium text-muted transition-colors hover:bg-hover hover:text-fg disabled:opacity-40">
                  {t("composer.queue")}
                </button>
                <Tip text={t("composer.stop")}>
                  <button type="button" onClick={() => void interrupt()} aria-label={t("composer.stop")} className="ml-1 flex h-8 w-8 items-center justify-center rounded-lg bg-fg text-bg transition-opacity hover:opacity-85">
                    <Square className="h-3 w-3 fill-current" />
                  </button>
                </Tip>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void submit(false)}
                disabled={sending || (!draft.trim() && attachments.length === 0)}
                aria-label={t("composer.send")}
                className="ml-1 flex h-8 w-8 items-center justify-center rounded-lg bg-accent text-on-accent transition-colors hover:bg-accent-hover disabled:bg-inset disabled:text-faint"
              >
                {sending ? <Spinner className="h-3.5 w-3.5" /> : <ArrowUp className="h-4 w-4" strokeWidth={2.4} />}
              </button>
            )}
          </div>
        </div>
        <div className="mt-1.5 flex items-center justify-between px-2 text-[11px] text-faint">
          <span>
            {settings.enterSends ? <Kbd>Enter</Kbd> : <><Kbd>Ctrl</Kbd> <Kbd>Enter</Kbd></>} {t("sc.send")}
            <span className="mx-1.5">·</span>
            <Kbd>/</Kbd> {t("sc.menu")}
            {running && (
              <>
                <span className="mx-1.5">·</span><Kbd>Esc</Kbd> {t("sc.stop")}
              </>
            )}
          </span>
          {running && !draft.trim() && (
            <span className="flex items-center gap-1.5">
              <Spinner className="h-3 w-3" /> {t("session.running")}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

/** The messages waiting for the model, each with its place in line. */
function QueueTray({ session, onSteer }: { session: SessionState; onSteer: (id: string, clientMessageId: string, steer: boolean) => Promise<void> }) {
  return (
    <div className="mb-2 flex flex-col gap-1.5 px-1">
      {session.queue.map((item, index) => (
        <div key={item.clientMessageId} className="fade-up flex items-center gap-3 rounded-xl border border-dashed border-border-strong bg-inset px-3 py-2">
          <Spinner className="h-3 w-3 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px]">{item.text || item.attachments.map((a) => a.name).join(", ")}</div>
            <div className="text-[11px] text-faint">
              {item.state === "steering" ? t("composer.steering") : t("composer.queued")}
              {item.state !== "steering" && index > 0 ? ` · #${index + 1}` : ""}
            </div>
          </div>
          {item.state !== "steering" ? (
            <button type="button" onClick={() => void onSteer(session.id, item.clientMessageId, true)} className="shrink-0 rounded-lg px-2 py-1 text-[12px] font-medium text-accent transition-colors hover:bg-accent-soft">
              {t("composer.steerNow")}
            </button>
          ) : (
            <button type="button" onClick={() => void onSteer(session.id, item.clientMessageId, false)} className="shrink-0 rounded-lg px-2 py-1 text-[12px] font-medium text-muted transition-colors hover:bg-hover">
              {t("composer.queueInstead")}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
