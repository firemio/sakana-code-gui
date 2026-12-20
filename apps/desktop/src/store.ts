// The app's state, and every action that talks to the runtime.
//
// One store: the connection, the catalogs (auth, models, projects, the
// session list), the settings, and every open session's transcript. Core
// events arrive as notifications and are folded into a session's transcript
// by the protocol package's reducer, in batches, once per animation frame.

import { create } from "zustand";
import {
  applyEvents,
  createSession,
  type AppInfo,
  type AttachmentPreview,
  type AuthStatus,
  type CoreEvent,
  type ModelList,
  type PermissionMode,
  type ProjectInfo,
  RpcCallError,
  type RpcNotification,
  RuntimeClient,
  type SessionConfig,
  type SessionEntry,
  type SessionEvent,
  type SessionInfo,
  type SessionState,
  type SubmitInput,
  type SystemStatus,
  type TransportStatus,
  type WriteSnapshot,
  optimisticSubmit,
  patchSession,
} from "@sakana-gui/protocol";
import { detectLang, setLang, t, type Lang } from "./i18n";
import { createTransport, notify, openExternal, setQuitPrompt } from "./platform";
import { findUpdate, updateKind, type FoundUpdate } from "./update";

/** Where a look for an update left things. */
export type UpdateState =
  | { state: "idle" }
  | { state: "checking" }
  | { state: "current" }
  | { state: "available"; version: string }
  | { state: "downloading"; received: number; total: number | null }
  | { state: "installing" }
  | { state: "unsupported" }
  | { state: "failed"; message: string };

/** The release the last look found, to be had. */
let foundUpdate: FoundUpdate | null = null;

/** What the core needs before a manual compaction is worth asking for. */
const MIN_COMPACT_TOKENS = 1024;

/** The GUI's own settings, persisted by the runtime in `$SAKANA_HOME/gui/settings.json`. */
export interface GuiSettings {
  theme: "system" | "light" | "dark";
  language: Lang;
  /** Enter sends; off, Enter inserts a newline and Ctrl+Enter sends. */
  enterSends: boolean;
  defaultEngine: string | null;
  defaultModel: string | null;
  defaultEffort: string | null;
  /** The last permission mode picked, for sessions in projects without one. */
  lastMode: PermissionMode;
  /** The mode last used per project, remembered for the next session there. */
  modeByProject: Record<string, PermissionMode>;
  sidebarCollapsed: boolean;
}

const DEFAULT_SETTINGS: GuiSettings = {
  theme: "system",
  language: detectLang(),
  enterSends: true,
  defaultEngine: null,
  defaultModel: null,
  defaultEffort: null,
  lastMode: "workspace-write",
  modeByProject: {},
  sidebarCollapsed: false,
};

const MODES: PermissionMode[] = ["read-only", "workspace-write", "full-access"];

function parseSettings(raw: Record<string, unknown>): GuiSettings {
  const modeByProject: Record<string, PermissionMode> = {};
  if (raw.modeByProject && typeof raw.modeByProject === "object") {
    for (const [project, mode] of Object.entries(raw.modeByProject as Record<string, unknown>)) {
      if (typeof mode === "string" && (MODES as string[]).includes(mode)) modeByProject[project] = mode as PermissionMode;
    }
  }
  const str = (value: unknown) => (typeof value === "string" ? value : null);
  return {
    theme: raw.theme === "light" || raw.theme === "dark" ? raw.theme : "system",
    language: raw.language === "ja" || raw.language === "en" ? raw.language : detectLang(),
    enterSends: raw.enterSends !== false,
    defaultEngine: str(raw.defaultEngine),
    defaultModel: str(raw.defaultModel),
    defaultEffort: str(raw.defaultEffort),
    lastMode: typeof raw.lastMode === "string" && (MODES as string[]).includes(raw.lastMode) ? (raw.lastMode as PermissionMode) : "workspace-write",
    modeByProject,
    sidebarCollapsed: raw.sidebarCollapsed === true,
  };
}

/** The config a new session starts from: the defaults, with the project's remembered mode. */
function draftConfig(settings: GuiSettings, project: string): SessionConfig {
  return {
    model: settings.defaultModel,
    effort: settings.defaultEffort,
    permission_mode: settings.modeByProject[project] ?? settings.lastMode,
    engine: settings.defaultEngine,
  };
}

/** What the main pane shows. */
/** The settings dialog's pages. */
export type SettingsTab = "general" | "account" | "tools" | "system" | "about";

export type Active =
  | { kind: "draft"; project: string; config: SessionConfig }
  | { kind: "session"; id: string };

export interface FileTab {
  path: string;
}

export interface Toast {
  id: number;
  kind: "info" | "success" | "error" | "attention";
  title: string;
  body?: string;
  /** A label and what it does; a toast with one stays until dismissed. */
  action?: { label: string; run: () => void };
}

/** A project whose prompts the user has not trusted yet. */
export interface TrustRequest {
  project: string;
  signature: string;
  promptFiles: string[];
  /** Opens what was being opened, now that the project is trusted. */
  retry: () => void;
  /** The user declined: whatever waited on the open is given back. */
  onDeclined?: () => void;
}

/** What to do around opening a session. */
export interface OpenHooks {
  onOpened?: (id: string) => void;
  /** Runs once the project is trusted and the session is open, when trust was asked. */
  afterTrust?: () => void;
  /** Runs when the user declined to trust the project. */
  onTrustDeclined?: () => void;
}

/** A message that did not leave, put back in the composer. */
export interface Unsent {
  text: string;
  attachments?: string[];
}

export interface ConfirmRequest {
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  run: () => void;
}

export interface SendRequest {
  text: string;
  /** Files to attach, by path. */
  attachments?: string[];
  /** Steer the running turn instead of queueing. */
  steer?: boolean;
  /** An extension command, for middleware. */
  isCmd?: boolean;
}

export interface LoginState {
  loginId: number;
  url: string;
}

interface State {
  client: RuntimeClient | null;
  connection: TransportStatus | "none";
  /** Whether the runtime connection is being brought up. */
  booting: boolean;
  /** Why the last attempt to reach the runtime failed, if it did. */
  bootError: string | null;
  appInfo: AppInfo | null;
  auth: AuthStatus | null;
  models: ModelList | null;
  system: SystemStatus | null;
  projects: ProjectInfo[];
  entries: SessionEntry[];
  settings: GuiSettings;
  sessions: Record<string, SessionState>;
  active: Active | null;
  history: Active[];
  historyIndex: number;
  filePanel: { open: boolean; tabs: FileTab[]; active: string | null };
  /** The session whose title is being edited, if any. */
  renaming: string | null;
  toasts: Toast[];
  settingsOpen: boolean;
  settingsTab: SettingsTab;
  paletteOpen: boolean;
  shortcutsOpen: boolean;
  /** A picker a slash command asked to open. */
  pickerRequest: "model" | "mode" | null;
  trust: TrustRequest | null;
  confirm: ConfirmRequest | null;
  login: LoginState | null;
  /** An image shown at full size over everything else. */
  zoom: { source: string; alt: string } | null;
  /** A message that did not leave, for the composer to take back. */
  unsent: Unsent | null;
  /** Prompts sent this run, newest last, for the composer's ↑ / ↓. */
  promptHistory: string[];

  connect: (client: RuntimeClient, status: TransportStatus) => () => void;
  /** Bring up the runtime connection: the shell's own, else the one at `url`. Resolves with why it failed, else null. */
  boot: (url?: string | null) => Promise<string | null>;
  refreshAll: () => Promise<void>;
  refreshEntries: () => Promise<void>;
  refreshModels: () => Promise<void>;
  refreshAuth: () => Promise<void>;

  startDraft: (project: string) => void;
  newChat: () => void;
  openProject: (path: string) => Promise<void>;
  openSession: (project: string, sessionId?: string, config?: SessionConfig, hooks?: OpenHooks) => Promise<string | null>;
  /** Make `id` the active session, opening it if needed. `record` leaves the navigation history alone. */
  showSession: (id: string, record?: boolean) => Promise<void>;
  closeSession: (id: string) => Promise<void>;
  /** Listed sessions in sidebar order, for stepping through them. */
  orderedSessionIds: () => string[];
  navigateBack: () => void;
  navigateForward: () => void;
  stepSession: (delta: 1 | -1) => void;

  /** Submit a message. Resolves with whether it left (or waits only on a trust decision). */
  send: (request: SendRequest) => Promise<boolean>;
  interrupt: (id?: string) => Promise<void>;
  compact: (id?: string) => Promise<void>;
  setSteering: (id: string, clientMessageId: string, steer: boolean) => Promise<void>;
  reconfigure: (config: Partial<SessionConfig>, id?: string) => Promise<void>;
  setMode: (mode: PermissionMode, id?: string) => Promise<void>;
  setModel: (model: string, effort: string | null, id?: string) => Promise<void>;
  fork: (id?: string) => Promise<void>;
  renameSession: (id: string, name: string) => Promise<void>;
  deleteSession: (id: string) => Promise<void>;

  startBrowserLogin: () => Promise<void>;
  cancelLogin: () => void;
  setApiKey: (key: string) => Promise<void>;
  logout: () => Promise<void>;

  update: UpdateState;
  /** Look for a newer release. `quiet` says nothing unless there is one. */
  checkForUpdate: (options?: { quiet?: boolean }) => Promise<void>;
  /** Take the release that was found: download it, put it in place, and restart. */
  installUpdate: () => Promise<void>;

  setSettings: (patch: Partial<GuiSettings>) => Promise<void>;
  removeProject: (path: string) => Promise<void>;
  previewAttachment: (path: string) => Promise<AttachmentPreview | null>;
  openFile: (path: string) => Promise<void>;
  closeFile: (path: string) => Promise<void>;
  setFilePanel: (open: boolean) => Promise<void>;

  toast: (toast: Omit<Toast, "id">, options?: { timeoutMs?: number }) => void;
  dismissToast: (id: number) => void;
  setSettingsOpen: (open: boolean, tab?: SettingsTab) => void;
  clearPickerRequest: () => void;
  setPaletteOpen: (open: boolean) => void;
  setShortcutsOpen: (open: boolean) => void;
  setZoom: (zoom: { source: string; alt: string } | null) => void;
  takeUnsent: () => Unsent | null;
  resolveTrust: (accept: boolean) => void;
  resolveConfirm: (accept: boolean) => void;
}

let nextToastId = 1;
let nextMessageId = 1;

/** A fresh client message id: unique across launches, so the core never
 * mistakes a new message for one it already accepted. */
function newMessageId(): string {
  return `gui-${Date.now().toString(36)}-${nextMessageId++}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Where a message is being composed: the session it would go to, if any. */
function targetOf(state: State): { id: string | null; project: string; config: SessionConfig; busy: boolean } {
  if (state.active?.kind === "session") {
    const session = state.sessions[state.active.id];
    return {
      id: state.active.id,
      project: session?.project ?? "",
      config: {},
      busy: session?.status === "running",
    };
  }
  if (state.active?.kind === "draft") {
    return { id: null, project: state.active.project, config: state.active.config, busy: false };
  }
  return { id: null, project: state.appInfo?.scratch_workspace ?? "", config: {}, busy: false };
}

export const useApp = create<State>((set, get) => {
  /** Report a failed call, with the busy case said plainly. */
  const report = (error: unknown, fallback: string): void => {
    const text = RpcCallError.is(error, "session.busy")
      ? error.message
      : error instanceof Error && error.message
        ? error.message
        : typeof error === "string" && error
          ? error
          : fallback;
    get().toast({ kind: "error", title: fallback, body: text === fallback ? undefined : text });
  };

  // ── Notifications ──────────────────────────────────────────────────────
  const buffers = new Map<string, SessionEvent[]>();
  let flushScheduled = false;
  let flushTimer: ReturnType<typeof setTimeout> | undefined;
  let entriesRefresh: ReturnType<typeof setTimeout> | undefined;

  const flush = () => {
    flushScheduled = false;
    clearTimeout(flushTimer);
    if (buffers.size === 0) return;
    const current = get().sessions;
    const next = { ...current };
    for (const [id, events] of buffers) {
      const session = current[id];
      if (session) next[id] = applyEvents(session, events);
    }
    buffers.clear();
    set({ sessions: next });
  };

  /** Fold the buffered events in once per frame; a timer does it instead when
   * no frame comes, as in a minimized window or a background tab. */
  const scheduleFlush = () => {
    if (flushScheduled) return;
    flushScheduled = true;
    requestAnimationFrame(flush);
    flushTimer = setTimeout(flush, 120);
  };

  const onNotification = (notification: RpcNotification) => {
    switch (notification.method) {
      case "session.event": {
        const { session_id, event, before } = notification.params as { session_id: string; event: CoreEvent; before?: WriteSnapshot };
        if (!get().sessions[session_id]) return;
        const buffer = buffers.get(session_id);
        const handed: SessionEvent = before ? { ...event, before } : event;
        if (buffer) buffer.push(handed);
        else buffers.set(session_id, [handed]);
        scheduleFlush();
        break;
      }
      case "session.status": {
        const { session_id, status } = notification.params as { session_id: string; status: SessionState["status"] };
        const session = get().sessions[session_id];
        if (!session) return;
        flush();
        const active = get().active;
        const inView = active?.kind === "session" && active.id === session_id;
        const wasRunning = session.status === "running";
        set({ sessions: { ...get().sessions, [session_id]: patchSession(get().sessions[session_id] ?? session, { status }) } });
        if (wasRunning && status === "idle" && !inView) {
          const failed = session.lastOutcome === "error";
          const errorBlock = [...session.blocks].reverse().find((b) => b.type === "error");
          get().toast(
            {
              kind: failed ? "attention" : "success",
              title: failed
                ? errorBlock?.code === "llm.usage_limit_reached"
                  ? t("toast.needsAttention")
                  : t("toast.failed")
                : t("toast.done"),
              body: session.title ?? session.info?.id ?? "",
              action: {
                label: t("toast.open"),
                run: () => void get().showSession(session_id),
              },
            },
            { timeoutMs: failed ? 0 : 8000 },
          );
        }
        break;
      }
      case "session.config": {
        const { session } = notification.params as { session: SessionInfo };
        if (!get().sessions[session.id]) return;
        set({
          sessions: {
            ...get().sessions,
            [session.id]: patchSession(get().sessions[session.id] as SessionState, { info: session, status: session.status }),
          },
        });
        break;
      }
      case "session.closed": {
        const { session_id } = notification.params as { session_id: string };
        const session = get().sessions[session_id];
        if (!session) return;
        flush();
        set({ sessions: { ...get().sessions, [session_id]: patchSession(get().sessions[session_id] as SessionState, { status: "closed" }) } });
        break;
      }
      case "sessions.changed": {
        if (entriesRefresh) clearTimeout(entriesRefresh);
        entriesRefresh = setTimeout(() => void get().refreshEntries(), 120);
        break;
      }
      case "auth.changed":
        set({ auth: notification.params as AuthStatus });
        break;
      case "models.changed":
        set({ models: notification.params as ModelList });
        break;
      default:
        break;
    }
  };

  // Toast bodies are composed by the components that know the strings; the
  // store only names them.
  const toast: State["toast"] = (toast, options) => {
    const id = nextToastId++;
    set({ toasts: [...get().toasts, { ...toast, id }] });
    if (options?.timeoutMs !== 0) {
      setTimeout(() => get().dismissToast(id), options?.timeoutMs ?? 6000);
    }
    // News for a session on another screen reaches the desktop too, when the
    // window is not what the user is looking at.
    const aside = typeof document !== "undefined" && (document.hidden || !document.hasFocus());
    if (toast.kind !== "info" && aside) void notify(toast.title, toast.body);
  };

  /** Show session `id`; when `record`, add it to the history unless it is already shown. */
  const goTo = (id: string, record: boolean) =>
    set((state) => {
      const shown = state.active?.kind === "session" && state.active.id === id;
      if (!record || shown) return { active: { kind: "session", id }, settingsOpen: false, paletteOpen: false };
      return {
        active: { kind: "session", id },
        history: [...state.history.slice(0, state.historyIndex + 1), { kind: "session", id }],
        historyIndex: state.historyIndex + 1,
        settingsOpen: false,
        paletteOpen: false,
      };
    });

  /** Open session `id` if it is not open, leaving the view alone. */
  const ensureOpen = async (id: string): Promise<void> => {
    const session = get().sessions[id];
    if (session && session.status !== "closed") return;
    const entry = get().entries.find((e) => e.id === id);
    const project = session?.project ?? entry?.project;
    if (project) await get().openSession(project, id);
  };

  // ── Update ──

  /** A turn is running in some open session. */
  const aTurnIsRunning = () => Object.values(get().sessions).some((session) => session.status === "running");

  /** Bring every conversation to a stop, as quitting does. */
  const stopConversations = async () => {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("prepare_update").catch(() => undefined);
  };

  const checkForUpdate: State["checkForUpdate"] = async (options) => {
    const { update } = get();
    if (update.state === "checking" || update.state === "downloading" || update.state === "installing") return;
    set({ update: { state: "checking" } });
    try {
      if ((await updateKind()) === "none") {
        set({ update: { state: "unsupported" } });
        return;
      }
      const found = await findUpdate();
      if (!found) {
        set({ update: { state: "current" } });
        return;
      }
      // Another release than the one that waited before: let that one go.
      if (foundUpdate && foundUpdate.version !== found.version) void foundUpdate.release();
      foundUpdate = found;
      set({ update: { state: "available", version: found.version } });
      // Said aloud once, on start-up; from here on the Settings page has it.
      if (options?.quiet) {
        get().toast(
          {
            kind: "info",
            title: t("update.available", { version: found.version }),
            body: t("update.availableBody"),
            action: { label: t("update.install"), run: () => void get().installUpdate() },
          },
          { timeoutMs: 0 },
        );
      }
    } catch (error) {
      // On start-up this is not said aloud — offline is no news — but the Settings page has it.
      set({ update: { state: "failed", message: `${t("update.checkFailed")} ${error instanceof Error ? error.message : String(error)}` } });
      if (!options?.quiet) report(error, t("update.checkFailed"));
    }
  };

  const installUpdate: State["installUpdate"] = async () => {
    const found = foundUpdate;
    if (!found) return;
    const take = async () => {
      set({ update: { state: "downloading", received: 0, total: null } });
      try {
        await found.install(
          (received, total) => set({ update: { state: "downloading", received, total } }),
          async () => {
            await stopConversations();
            set({ update: { state: "installing" } });
          },
        );
      } catch (error) {
        // Nothing was replaced: still to be had.
        report(error, t("update.failed"));
        set({ update: { state: "available", version: found.version } });
      }
    };
    // What is running would be cut off by the restart: its owner decides.
    if (aTurnIsRunning()) {
      set({
        confirm: { title: t("update.title"), body: t("update.running"), confirmLabel: t("update.install"), run: () => void take() },
      });
      return;
    }
    await take();
  };

  return {
    client: null,
    connection: "none",
    booting: false,
    bootError: null,
    appInfo: null,
    auth: null,
    models: null,
    system: null,
    projects: [],
    entries: [],
    settings: { ...DEFAULT_SETTINGS },
    sessions: {},
    active: null,
    history: [],
    historyIndex: -1,
    filePanel: { open: false, tabs: [], active: null },
    renaming: null,
    toasts: [],
    settingsOpen: false,
    settingsTab: "general",
    paletteOpen: false,
    pickerRequest: null,
    shortcutsOpen: false,
    trust: null,
    confirm: null,
    login: null,
    zoom: null,
    unsent: null,
    promptHistory: [],
    update: { state: "idle" },

    connect: (client, status) => {
      set({ client, connection: status });
      const offStatus = client.transport.onStatus((connection) => set({ connection }));
      const offMessages = client.onNotification(onNotification);
      void get().refreshAll();
      return () => {
        offStatus();
        offMessages();
      };
    },

    boot: async (url) => {
      if (get().client || get().booting) return null;
      set({ booting: true, bootError: null });
      let client: RuntimeClient | null = null;
      try {
        client = new RuntimeClient(await createTransport(url));
        // A stale address reconnects forever without ever answering, so the
        // first call is given a deadline.
        const timer = new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("the runtime did not answer")), 8000),
        );
        await Promise.race([client.call("app.info"), timer]);
        // The call went through, so the transport is up, whatever it said before anyone listened.
        get().connect(client, "open");
        set({ booting: false });
        return null;
      } catch (error) {
        client?.dispose();
        const reason = error instanceof Error ? error.message : String(error);
        set({ booting: false, bootError: reason });
        return reason;
      }
    },

    refreshAll: async () => {
      const { client } = get();
      if (!client) return;
      const ignore = <T,>(promise: Promise<T>) => promise.catch(() => null);
      const [appInfo, auth, projects, settingsRaw, system] = await Promise.all([
        ignore(client.call("app.info")),
        ignore(client.call("auth.status")),
        ignore(client.call("project.list")),
        ignore(client.call("settings.get")),
        ignore(client.call("system.status")),
      ]);
      const settings = settingsRaw ? parseSettings(settingsRaw) : get().settings;
      set({ appInfo, auth, projects: projects ?? [], settings, system });
      applyTheme(settings.theme);
      setLang(settings.language);
      void setQuitPrompt({
        title: t("quit.title"),
        body: t("quit.body"),
        confirm: t("quit.confirm"),
        cancel: t("quit.cancel"),
      });
      await get().refreshEntries();
      if (auth?.signed_in) await get().refreshModels();
      // The first screen is a fresh chat, as on any other launch.
      if (appInfo && !get().active) get().newChat();
    },

    refreshEntries: async () => {
      const { client } = get();
      if (!client) return;
      try {
        set({ entries: await client.call("session.list", {}) });
      } catch {
        // The list is best-effort; the next change notification retries.
      }
    },

    refreshModels: async () => {
      const { client } = get();
      if (!client) return;
      try {
        set({ models: await client.call("models.list", { refresh: true }) });
      } catch {
        // The cached list stays on screen.
      }
    },

    refreshAuth: async () => {
      const { client } = get();
      if (!client) return;
      try {
        set({ auth: await client.call("auth.status") });
      } catch {
        // Unchanged.
      }
    },

    startDraft: (project) => {
      const config = draftConfig(get().settings, project);
      set((state) => ({
        active: { kind: "draft", project, config },
        history: [...state.history.slice(0, state.historyIndex + 1), { kind: "draft", project } as Active],
        historyIndex: state.historyIndex + 1,
        settingsOpen: false,
        paletteOpen: false,
      }));
    },

    newChat: () => {
      const scratch = get().appInfo?.scratch_workspace;
      if (!scratch) {
        get().toast({ kind: "error", title: t("toast.noScratch") });
        return;
      }
      get().startDraft(scratch);
    },

    openProject: async (path) => {
      const { client } = get();
      if (!client) return;
      try {
        const info = await client.call("project.add", { path });
        set({ projects: await client.call("project.list") });
        get().startDraft(dedupePath(info.path));
        get().toast({ kind: "success", title: t("toast.opened", { name: info.name }) });
      } catch (error) {
        report(error, t("toast.openFailed"));
      }
    },

    openSession: async (project, sessionId, config, hooks = {}) => {
      const { client } = get();
      if (!client) return null;
      const existing = sessionId ? get().sessions[sessionId] : null;
      if (existing && existing.status !== "closed") {
        goTo(sessionId as string, true);
        hooks.onOpened?.(sessionId as string);
        return sessionId ?? null;
      }
      try {
        const opened = await client.call("session.open", { project, session_id: sessionId ?? undefined, config: config ?? {} });
        const session = createSession(opened.info, opened.history);
        set((state) => ({ sessions: { ...state.sessions, [opened.info.id]: session } }));
        goTo(opened.info.id, true);
        void get().refreshEntries();
        if (!sessionId) {
          const settings = get().settings;
          const mode = opened.info.config.permission_mode;
          void get().setSettings({ lastMode: mode, modeByProject: { ...settings.modeByProject, [project]: mode } });
        }
        hooks.onOpened?.(opened.info.id);
        return opened.info.id;
      } catch (error) {
        if (RpcCallError.is(error, "session.not_trusted")) {
          const data = error.data ?? {};
          set({
            trust: {
              project: String(data.project ?? project),
              signature: String(data.signature ?? ""),
              promptFiles: Array.isArray(data.prompt_files) ? (data.prompt_files as string[]) : [],
              retry: () => {
                void get().openSession(project, sessionId, config, hooks).then((id) => {
                  if (id) hooks.afterTrust?.();
                });
              },
              onDeclined: hooks.onTrustDeclined,
            },
          });
          return null;
        }
        if (RpcCallError.is(error, "session.damaged")) {
          get().toast({ kind: "error", title: t("toast.openSessionFailed"), body: t("trust.damaged") });
          return null;
        }
        report(error, t("toast.openSessionFailed"));
        return null;
      }
    },

    showSession: async (id, record = true) => {
      goTo(id, record);
      await ensureOpen(id);
    },

    closeSession: async (id) => {
      const { client } = get();
      if (client) {
        try {
          await client.call("session.close", { session_id: id });
        } catch {
          // Already gone.
        }
      }
      set((state) => {
        const sessions = { ...state.sessions };
        const session = sessions[id];
        if (session) sessions[id] = patchSession(session, { status: "closed" });
        return { sessions };
      });
      // The view stays on the closed session, which offers to reopen it.
      void get().refreshEntries();
    },

    navigateBack: () => {
      const { history, historyIndex } = get();
      if (historyIndex <= 0) return;
      const target = history[historyIndex - 1];
      if (target) {
        set({ active: target, historyIndex: historyIndex - 1 });
        if (target.kind === "session") void ensureOpen(target.id);
      }
    },

    navigateForward: () => {
      const { history, historyIndex } = get();
      const target = history[historyIndex + 1];
      if (target) {
        set({ active: target, historyIndex: historyIndex + 1 });
        if (target.kind === "session") void ensureOpen(target.id);
      }
    },

    orderedSessionIds: () => get().entries.map((entry) => entry.id),

    stepSession: (delta) => {
      const list = get().orderedSessionIds();
      const active = get().active;
      const at = active?.kind === "session" ? list.indexOf(active.id) : -1;
      const next = list[at + delta];
      if (next) void get().showSession(next);
    },

    send: async (request) => {
      const { client } = get();
      if (!client) return false;
      const text = request.text.trim();
      if (!text && !request.attachments?.length) return false;
      const target = targetOf(get());
      let id = target.id;
      if (!id) {
        // The project may have to be trusted first: then the message waits
        // for the answer, and comes back if the answer is no.
        const opened = await get().openSession(target.project, undefined, target.config, {
          afterTrust: () => void get().send(request),
          onTrustDeclined: () => set({ unsent: { text, attachments: request.attachments } }),
        });
        // Waiting on the trust dialog counts as sent: it goes on from there.
        if (!opened) return get().trust !== null;
        id = opened;
      }
      const clientMessageId = newMessageId();
      const session = get().sessions[id];
      const busy = (session?.status ?? "idle") === "running";
      set((state) => ({
        sessions: {
          ...state.sessions,
          [id as string]: optimisticSubmit(
            state.sessions[id as string] as SessionState,
            { clientMessageId, text, attachments: request.attachments?.map((path) => ({ name: basenameOf(path), mime: "", size: 0, sha256: "", path })) },
            busy,
          ),
        },
        promptHistory: text && !request.isCmd ? [...state.promptHistory.filter((p) => p !== text), text].slice(-200) : state.promptHistory,
      }));
      const input: SubmitInput = {
        session_id: id as string,
        text,
        attachments: request.attachments,
        client_message_id: clientMessageId,
        steer: request.steer,
        is_cmd: request.isCmd,
      };
      try {
        await client.call("session.submit", input);
        if (!busy) void get().refreshEntries();
      } catch (error) {
        // The message never left: take it back out of the transcript.
        flush();
        set((state) => {
          const current = state.sessions[id as string];
          if (!current) return {};
          return {
            sessions: {
              ...state.sessions,
              [id as string]: {
                ...current,
                blocks: current.blocks.filter((b) => !(b.type === "user" && b.clientMessageId === clientMessageId)),
                queue: current.queue.filter((q) => q.clientMessageId !== clientMessageId),
              },
            },
          };
        });
        report(error, t("toast.sendFailed"));
        return false;
      }
      return true;
    },

    interrupt: async (id) => {
      const target = id ?? targetOf(get()).id;
      const { client } = get();
      if (!client || !target) return;
      try {
        await client.call("session.interrupt", { session_id: target });
      } catch {
        // Already stopped.
      }
    },

    compact: async (id) => {
      const target = id ?? targetOf(get()).id;
      const { client } = get();
      if (!client || !target) return;
      const session = get().sessions[target];
      if (!session?.usage || session.usage.contextTokens < MIN_COMPACT_TOKENS) {
        get().toast({ kind: "info", title: t("toast.nothingToCompact") });
        return;
      }
      try {
        await client.call("session.compact", { session_id: target });
      } catch (error) {
        report(error, t("toast.compactFailed"));
      }
    },

    setSteering: async (id, clientMessageId, steer) => {
      const { client } = get();
      if (!client) return;
      try {
        await client.call(steer ? "session.steer" : "session.unsteer", { session_id: id, client_message_id: clientMessageId });
      } catch (error) {
        report(error, t("toast.queueFailed"));
      }
    },

    reconfigure: async (config, id) => {
      const target = id ?? targetOf(get()).id;
      const { client } = get();
      if (!client) return;
      const active = get().active;
      if (!target && active?.kind === "draft") {
        set({ active: { ...active, config: { ...active.config, ...config } } });
        return;
      }
      if (!target) return;
      const session = get().sessions[target];
      const next: SessionConfig = { ...session?.info?.config, ...config };
      try {
        const info = await client.call("session.reconfigure", { session_id: target, config: next });
        set((state) => ({ sessions: { ...state.sessions, [target]: patchSession(state.sessions[target] as SessionState, { info, status: info.status }) } }));
      } catch (error) {
        if (RpcCallError.is(error, "session.busy")) get().toast({ kind: "info", title: t("toast.sessionBusy") });
        else report(error, t("toast.reconfigureFailed"));
      }
    },

    setMode: async (mode, id) => {
      const project = targetOf(get()).project;
      const apply = async () => {
        await get().reconfigure({ permission_mode: mode }, id);
        void get().setSettings({ lastMode: mode, modeByProject: { ...get().settings.modeByProject, [project]: mode } });
      };
      if (mode === "full-access") {
        set({
          confirm: {
            title: t("mode.dangerTitle"),
            body: t("mode.dangerBody"),
            confirmLabel: t("mode.dangerConfirm"),
            danger: true,
            run: () => void apply(),
          },
        });
        return;
      }
      await apply();
    },

    setModel: async (model, effort, id) => {
      const { client } = get();
      await get().reconfigure({ model, effort }, id);
      if (client) {
        try {
          await client.call("models.save_pick", { model, effort });
        } catch {
          // The default simply is not remembered.
        }
      }
      void get().setSettings({ defaultModel: model, defaultEffort: effort });
      get().toast({ kind: "info", title: t("toast.modelChanged", { model }) });
    },

    fork: async (id) => {
      const target = id ?? targetOf(get()).id;
      const { client } = get();
      if (!client || !target) return;
      const session = get().sessions[target];
      const project = session?.project ?? targetOf(get()).project;
      try {
        const { session_id } = await client.call("session.fork", { session_id: target });
        await get().openSession(project, session_id);
        get().toast({ kind: "success", title: t("toast.forked") });
      } catch (error) {
        report(error, t("toast.forkFailed"));
      }
    },

    renameSession: async (id, name) => {
      const { client } = get();
      if (!client) return;
      try {
        await client.call("session.rename", { session_id: id, name });
        await get().refreshEntries();
      } catch (error) {
        report(error, t("toast.renameFailed"));
      }
    },

    deleteSession: async (id) => {
      const { client } = get();
      if (!client) return;
      try {
        await client.call("session.delete", { session_id: id });
      } catch (error) {
        report(error, t("toast.deleteFailed"));
        return;
      }
      set((state) => {
        const sessions = { ...state.sessions };
        delete sessions[id];
        const active = state.active?.kind === "session" && state.active.id === id ? null : state.active;
        return { sessions, active };
      });
      await get().refreshEntries();
      get().toast({ kind: "info", title: t("toast.deleted") });
    },

    startBrowserLogin: async () => {
      const { client } = get();
      if (!client) return;
      try {
        const { login_id, url } = await client.call("auth.login.start");
        set({ login: { loginId: login_id, url } });
        // A browser that will not open is no reason to give up: the address
        // is on screen, to open by hand.
        await openExternal(url).catch((error: unknown) => report(error, t("signin.browserNotOpened")));
        await client.call("auth.login.wait", { login_id });
        set({ login: null, auth: await client.call("auth.status") });
        get().toast({ kind: "success", title: t("toast.signedIn") });
        await get().refreshModels();
      } catch (error) {
        set({ login: null });
        if (!RpcCallError.is(error, "login.cancelled")) report(error, t("signin.failed"));
      }
    },

    cancelLogin: () => {
      const { client } = get();
      set({ login: null });
      if (client) void client.call("auth.login.cancel").catch(() => undefined);
    },

    setApiKey: async (key) => {
      const { client } = get();
      if (!client) return;
      try {
        set({ auth: await client.call("auth.set_api_key", { api_key: key }) });
        get().toast({ kind: "success", title: t("toast.signedIn") });
        await get().refreshModels();
      } catch (error) {
        report(error, t("signin.failed"));
      }
    },

    checkForUpdate,
    installUpdate,

    logout: async () => {
      const { client } = get();
      if (!client) return;
      try {
        set({ auth: await client.call("auth.logout") });
        set({ models: null });
      } catch (error) {
        report(error, t("toast.signOutFailed"));
      }
    },

    setSettings: async (patch) => {
      const next = { ...get().settings, ...patch };
      set({ settings: next });
      applyTheme(next.theme);
      setLang(next.language);
      const { client } = get();
      if (client) {
        try {
          await client.call("settings.set", { patch });
        } catch {
          // The setting applies for this run only.
        }
      }
    },

    removeProject: async (path) => {
      const { client } = get();
      if (!client) return;
      try {
        await client.call("project.remove", { path });
        set({ projects: await client.call("project.list") });
      } catch (error) {
        report(error, t("toast.removeProjectFailed"));
      }
    },

    previewAttachment: async (path) => {
      const { client } = get();
      if (!client) return null;
      try {
        return await client.call("fs.preview_attachment", { path });
      } catch {
        return null;
      }
    },

    openFile: async (path) => {
      set((state) => {
        const tabs = state.filePanel.tabs.some((tab) => tab.path === path)
          ? state.filePanel.tabs
          : [...state.filePanel.tabs, { path }];
        return { filePanel: { open: true, tabs, active: path } };
      });
    },

    closeFile: async (path) => {
      set((state) => {
        const tabs = state.filePanel.tabs.filter((tab) => tab.path !== path);
        const active =
          state.filePanel.active === path ? (tabs[tabs.length - 1]?.path ?? null) : state.filePanel.active;
        return { filePanel: { open: tabs.length > 0 && state.filePanel.open, tabs, active } };
      });
    },

    setFilePanel: async (open) => {
      set((state) => ({ filePanel: { ...state.filePanel, open } }));
    },

    toast,
    dismissToast: (id) => set({ toasts: get().toasts.filter((toast) => toast.id !== id) }),
    setSettingsOpen: (open, tab) => set({ settingsOpen: open, settingsTab: tab ?? get().settingsTab }),
    clearPickerRequest: () => set({ pickerRequest: null }),
    setPaletteOpen: (open) => set({ paletteOpen: open }),
    setShortcutsOpen: (open) => set({ shortcutsOpen: open }),
    setZoom: (zoom) => set({ zoom }),
    takeUnsent: () => {
      const unsent = get().unsent;
      if (unsent) set({ unsent: null });
      return unsent;
    },

    resolveTrust: (accept) => {
      const trust = get().trust;
      set({ trust: null });
      if (!trust) return;
      if (!accept) {
        trust.onDeclined?.();
        return;
      }
      const { client } = get();
      if (!client) return;
      void (async () => {
        try {
          await client.call("project.trust", { signature: trust.signature });
          trust.retry();
        } catch (error) {
          report(error, t("toast.trustFailed"));
        }
      })();
    },

    resolveConfirm: (accept) => {
      const confirm = get().confirm;
      set({ confirm: null });
      if (accept) confirm?.run();
    },
  };
});

/** The path without a trailing separator, as the runtime spells it. */
function dedupePath(path: string): string {
  return path.replace(/[\\/]+$/, "");
}

function basenameOf(path: string): string {
  return path.split(/[\\/]/).at(-1) || path;
}

let media: MediaQueryList | null = null;
let systemThemeHandler: (() => void) | null = null;

/** Apply the theme choice to the document: a class, and the system preference when it is followed. */
export function applyTheme(theme: GuiSettings["theme"]): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (systemThemeHandler) {
    media?.removeEventListener("change", systemThemeHandler);
    systemThemeHandler = null;
  }
  const dark = (on: boolean) => root.classList.toggle("dark", on);
  if (theme === "system") {
    media = window.matchMedia("(prefers-color-scheme: dark)");
    dark(media.matches);
    systemThemeHandler = () => dark(media?.matches ?? false);
    media.addEventListener("change", systemThemeHandler);
  } else {
    dark(theme === "dark");
  }
}
