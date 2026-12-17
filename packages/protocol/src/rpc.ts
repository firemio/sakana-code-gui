// The runtime's methods and shapes, mirroring `crates/sakana-runtime/src`.
// One JSON envelope in each direction:
//
//   →  { id, method, params }
//   ←  { id, ok: true, result } | { id, ok: false, error: { code, message, data? } }
//   ←  { method, params }                      (a notification)

import type { Attachment, CoreEvent } from "./core";

/** The sandbox modes a session runs under. */
export type PermissionMode = "read-only" | "workspace-write" | "full-access";

/** What the user chose for a session; unset fields follow the defaults. */
export interface SessionConfig {
  model?: string | null;
  effort?: string | null;
  permission_mode?: PermissionMode;
  deny_network?: boolean;
  web_search?: boolean | null;
  /** `builtin`, or a Wasm engine's manifest path (a `wasm:` prefix is accepted). */
  engine?: string | null;
}

/** A session config after its unset fields were resolved. */
export interface ResolvedConfig {
  model: string;
  reasoning_effort: string | null;
  permission_mode: PermissionMode;
  deny_network: boolean;
  network: boolean;
  web_search: boolean;
  engine: string;
  /** What this host's sandbox does not give under the mode, if anything. */
  sandbox_warning: string | null;
}

/** What an open conversation is doing. */
export type SessionStatus = "starting" | "idle" | "running";

/** An extra slash command a middleware module offers. */
export interface ExtCmd {
  name: string;
  descriptions: Record<string, string>;
  module_id: string;
}

/** An open conversation. */
export interface SessionInfo {
  id: string;
  project: string;
  status: SessionStatus;
  config: ResolvedConfig;
  transcript_path: string;
  ext_cmds: ExtCmd[];
}

/** A session as the sidebar lists it. */
export interface SessionEntry {
  id: string;
  project: string;
  title: string;
  name: string | null;
  name_is_manual: boolean;
  model: string;
  reasoning_effort: string;
  turns: number;
  created_ms: number;
  updated_ms: number;
  ui_kind: string | null;
  active: boolean;
  status: SessionStatus | null;
}

/** A transcript event replayed on open: `{ ts, event }`. */
export interface HistoryEvent {
  ts: number;
  event: CoreEvent;
}

/** What opening a session answers. */
export interface OpenedSession {
  info: SessionInfo;
  history: HistoryEvent[];
}

/** A workspace the user opened. */
export interface ProjectInfo {
  path: string;
  name: string;
  exists: boolean;
  is_git_repo: boolean;
  branch: string | null;
  prompt_files: string[];
}

/** One model the picker offers. */
export interface ModelInfo {
  id: string;
  context_window: number | null;
  is_preferred: boolean;
  reasoning_efforts: string[];
}

export interface ModelList {
  models: ModelInfo[];
  source: "network" | "cache" | "fallback";
  default_model: string;
  error?: string;
}

export interface AuthStatus {
  signed_in: boolean;
  key_source: "env" | "store" | null;
  key_store: string | null;
  base_url: string;
  console_url: string | null;
}

/** The user's plan usage, as the provider reports it. */
export interface Usage {
  billing_mode: "subscription" | "subscription_then_payasyougo" | "payasyougo" | "postpaid_invoice" | "unknown";
  window_usage: { usage_percent: number; reset_at: string | null } | null;
  weekly_usage: { usage_percent: number; reset_at: string | null } | null;
  pay_as_you_go: { available_amount_micro_usd: number } | null;
}

export interface AppInfo {
  name: string;
  version: string;
  core_version: string;
  platform: string;
  arch: string;
  sakana_home: string | null;
  session_store: string | null;
  scratch_workspace: string | null;
}

export interface SandboxStatus {
  backend: string | null;
  error: string | null;
  warning: string | null;
  enforced: boolean;
}

export interface MiddlewareEntry {
  id: string;
  description: string;
  source: string;
  enabled: boolean;
  error: { code: string; message: string } | null;
}

export interface SystemStatus {
  platform: string;
  arch: string;
  sakana_home: string | null;
  session_store: string;
  provider: string;
  sandbox: SandboxStatus;
  middleware_disabled_by_env: boolean;
  middleware: MiddlewareEntry[];
}

/** One entry of a directory listing. */
export interface DirEntry {
  name: string;
  path: string;
  is_dir: boolean;
  size: number | null;
  modified_ms: number | null;
}

/** A file's contents for the viewer. */
export interface FileContent {
  path: string;
  size: number;
  text: string | null;
  data_url: string | null;
  binary: boolean;
  truncated: boolean;
}

export interface AttachmentPreview extends Attachment {
  data_url?: string;
}

/** Every notification the runtime pushes. */
export interface RpcNotification {
  method:
    | "session.event"
    | "session.status"
    | "session.config"
    | "session.closed"
    | "sessions.changed"
    | "auth.changed"
    | "models.changed";
  params: unknown;
}

export interface RpcResponse {
  id: number;
  ok: boolean;
  result?: unknown;
  error?: RpcError;
}

/** A failure reported by the runtime. */
export interface RpcError {
  code: string;
  message: string;
  data?: Record<string, unknown>;
}

/** Error codes the UI branches on; a subset of the runtime's. */
export const ErrorCode = {
  NotAuthenticated: "not_authenticated",
  LoginTimeout: "login.timeout",
  LoginCancelled: "login.cancelled",
  LoginFailed: "login.failed",
  LoginNotSupported: "login.not_supported",
  SessionNotFound: "session.not_found",
  SessionBusy: "session.busy",
  SessionClosed: "session.closed",
  SessionLocked: "session.locked",
  SessionNotTrusted: "session.not_trusted",
  SessionDamaged: "session.damaged",
  SessionEmpty: "session.empty",
  EngineInvalid: "engine.invalid",
  PathInvalid: "path.invalid",
} as const;

/** What a message submission carries. */
export interface SubmitInput {
  session_id: string;
  text: string;
  /** Files to attach, by absolute path; kept with the session. */
  attachments?: string[];
  /** The frontend's id for this message, to follow its queue state. */
  client_message_id?: string;
  /** Steer the running turn instead of only queueing behind the work in line. */
  steer?: boolean;
  /** The input is an extension command, for middleware. */
  is_cmd?: boolean;
}

type NoParams = Record<never, never>;

/** Every method, with its parameters and result. */
export interface Methods {
  "app.info": { params: NoParams; result: AppInfo };
  "app.logs": { params: { lines?: number }; result: { lines: string[]; path: string | null } };
  "app.open_external": { params: { url: string }; result: null };
  "app.reveal_path": { params: { path: string }; result: null };
  "system.status": { params: NoParams; result: SystemStatus };
  "settings.get": { params: NoParams; result: Record<string, unknown> };
  "settings.set": { params: { patch: Record<string, unknown> }; result: Record<string, unknown> };
  "auth.status": { params: NoParams; result: AuthStatus };
  "auth.login.start": { params: NoParams; result: { login_id: number; url: string } };
  "auth.login.wait": { params: { login_id: number }; result: Record<string, unknown> };
  "auth.login.cancel": { params: NoParams; result: null };
  "auth.set_api_key": { params: { api_key: string }; result: AuthStatus };
  "auth.logout": { params: NoParams; result: AuthStatus };
  "auth.usage": { params: NoParams; result: Usage };
  "models.list": { params: { refresh?: boolean }; result: ModelList };
  "models.save_pick": { params: { model: string; effort?: string | null }; result: null };
  "project.list": { params: NoParams; result: ProjectInfo[] };
  "project.add": { params: { path: string }; result: ProjectInfo };
  "project.inspect": { params: { path: string }; result: ProjectInfo };
  "project.remove": { params: { path: string }; result: null };
  "project.trust": { params: { signature: string }; result: null };
  "fs.list_dir": { params: { path: string }; result: DirEntry[] };
  "fs.read_file": { params: { path: string }; result: FileContent };
  "fs.preview_attachment": { params: { path: string }; result: AttachmentPreview };
  "session.list": { params: { project?: string }; result: SessionEntry[] };
  "session.open": { params: { project: string; session_id?: string; config?: SessionConfig }; result: OpenedSession };
  "session.reconfigure": { params: { session_id: string; config: SessionConfig }; result: SessionInfo };
  "session.submit": { params: SubmitInput; result: { submission_id: string; client_message_id: string } };
  "session.interrupt": { params: { session_id: string }; result: null };
  "session.compact": { params: { session_id: string }; result: null };
  "session.run_queue": { params: { session_id: string }; result: null };
  "session.steer": { params: { session_id: string; client_message_id: string }; result: null };
  "session.unsteer": { params: { session_id: string; client_message_id: string }; result: null };
  "session.fork": { params: { session_id: string }; result: { session_id: string } };
  "session.rename": { params: { session_id: string; name: string }; result: null };
  "session.delete": { params: { session_id: string }; result: null };
  "session.close": { params: { session_id: string }; result: null };
  "session.attachment": { params: { session_id: string; path: string }; result: { data_url: string; size: number } };
}

export type Method = keyof Methods;

/** A method's parameters, with optional ones allowed to be absent. */
export type Params<M extends Method> = Methods[M]["params"];
export type Result<M extends Method> = Methods[M]["result"];
