// The core's own wire types, as `sakanacode-core` serializes them
// (`#[serde(tag = "type", rename_all = "snake_case")]`). Mirrors the crate's
// generated TypeScript bindings (Apache-2.0, Sakana AI K.K.); every field the
// crate emits is here, and unknown fields are ignored.

/** State the core reports for a queued user message. */
export type QueueMessageState = "queued" | "steering" | "submitted" | "steered";

/** Who authored a user input: a person, or a middleware module. */
export type UserInputOrigin = { by: "user" } | { by: "middleware"; module_id: string };

/** A file the user attached to an input. */
export interface Attachment {
  name: string;
  mime: string;
  size: number;
  /** Lowercase hex SHA-256 of the bytes. */
  sha256: string;
  /** The path the frontend named while composing, or the kept copy (relative
   * to the working directory) once submitted. */
  path?: string;
}

/** The text of a user input, with what the host knows about it. */
export interface UserInputPayload {
  text: string;
  attachments?: Attachment[];
  client_message_id: string;
  try_steering?: boolean;
  origin?: UserInputOrigin;
  is_cmd?: boolean;
}

/** Token counts, emitted once per settled task right before its terminal. */
export interface TokenUsage {
  type: "token_usage";
  context_tokens: number;
  /** The model's maximum context window; zero when unknown. */
  context_window: number;
  /** Where auto-compaction triggers. */
  compact_limit: number;
  last_output_tokens: number;
  total_input_tokens: number;
  total_output_tokens: number;
  total_cached_input_tokens: number;
}

/** Core → frontend payloads. */
export type EventMsg =
  | { type: "turn_started" }
  | { type: "agent_message_delta"; delta: string }
  | { type: "agent_message"; text: string; response_id?: string }
  | { type: "reasoning_summary_delta"; item_id: string; summary_index: number; delta: string }
  | { type: "web_search_call"; item_id: string; output_index: number; status: string; action?: unknown }
  | { type: "tool_call_begin"; call_id: string; tool: string; args: string }
  | { type: "tool_call_end"; call_id: string; output: string; exit_code: number | null; images: string[] }
  | { type: "queue_message_state"; client_message_id: string; state: QueueMessageState }
  | ({ type: "user_message" } & UserInputPayload)
  | { type: "compacted"; tokens_before: number; tokens_after: number }
  | { type: "title_updated"; title: string }
  | TokenUsage
  | { type: "stream_retry"; attempt: number; max_attempts: number | null; message: string }
  | { type: "auto_continuation"; submission_id: string; module_id: string; content: string }
  | { type: "auto_continuation_dropped"; submission_id: string; module_id: string; interrupted: boolean; detail: string }
  | { type: "turn_complete" }
  | { type: "turn_aborted" }
  | { type: "error"; message: string; error_code: string; params: unknown };

/** A core event: a payload tagged with its submission and sender ids. */
export interface CoreEvent {
  /** Submission id this event belongs to (`sub-N`; empty on replay). */
  id: string;
  /** Agent that emitted the event. */
  sender_id: string;
  msg: EventMsg;
}

/** The terminal events: exactly one ends every turn. */
export function endsTurn(msg: EventMsg): boolean {
  return msg.type === "turn_complete" || msg.type === "turn_aborted" || msg.type === "error";
}

/** The action a provider's web-search call reports, as far as it is known. */
export interface SearchAction {
  type?: string;
  query?: string;
  queries?: string[];
  url?: string;
  pattern?: string;
}

/** One line of a web-search call's description. */
export function describeSearch(action: unknown): { kind: string; text: string } {
  const a = (action ?? null) as SearchAction | null;
  const flat = (text: string) => text.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  if (a && typeof a === "object") {
    if (a.type === "open_page" && a.url) return { kind: "Open page", text: flat(a.url) };
    if (a.type === "find_in_page" && a.pattern) return { kind: "Find in page", text: flat(a.pattern) };
    if (Array.isArray(a.queries) && a.queries.length) return { kind: "Web search", text: a.queries.map(flat).join(" · ") };
    if (typeof a.query === "string") return { kind: "Web search", text: flat(a.query) };
  }
  return { kind: "Web search", text: "" };
}
