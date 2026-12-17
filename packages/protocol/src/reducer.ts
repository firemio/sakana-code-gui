// The session state machine: a transcript built from the core's events.
//
// One fold serves both the live stream and a replayed transcript, so what a
// reopened session shows is what it showed while it ran. The shape follows
// the `sakana` TUI's own fold (SakanaCode `cli/src/tui/app/events.rs`,
// Apache-2.0, Sakana AI K.K.), adapted to a block list a GUI can render:
//
// * every turn is exactly one `turn_started`, then exactly one terminal event;
// * a step streams `agent_message_delta` and settles with one `agent_message`
//   (empty for a step that only called tools);
// * a message submitted while a turn runs is echoed, then reported `queued`
//   or `steering`, and joins the transcript where the model reads it.

import type { Attachment, CoreEvent, EventMsg } from "./core";
import { describeSearch } from "./core";
import type { HistoryEvent, SessionInfo, SessionStatus } from "./rpc";
import type { WriteSnapshot } from "./tools";

export type { SessionInfo };

/** A core event as the runtime hands it over: what happened, and — for a
 * `write_file` call — what it was about to replace. */
export type SessionEvent = CoreEvent & { before?: WriteSnapshot };

/** What the user sent. */
export interface UserBlock {
  type: "user";
  id: string;
  text: string;
  attachments: Attachment[];
  clientMessageId: string;
  /** Submitted, not yet echoed by the core. */
  pending: boolean;
  /** Fed to a running turn rather than starting its own. */
  steered: boolean;
  /** An extension command, sent for middleware to handle. */
  isCmd: boolean;
}

/** One model step's text. */
export interface AssistantBlock {
  type: "assistant";
  id: string;
  text: string;
  streaming: boolean;
  responseId: string | null;
}

/** A model step's reasoning summary. */
export interface ReasoningBlock {
  type: "reasoning";
  id: string;
  key: string;
  text: string;
  streaming: boolean;
}

/** The provider's web search, inside a step. */
export interface SearchBlock {
  type: "search";
  id: string;
  itemId: string;
  status: "searching" | "completed" | "failed";
  kind: string;
  text: string;
}

/** One tool call, from its arguments to its result. */
export interface ToolBlock {
  type: "tool";
  id: string;
  callId: string;
  tool: string;
  args: string;
  output: string | null;
  exitCode: number | null;
  /** Images the tool returned, as data URLs. */
  images: string[];
  status: "running" | "done";
  startedAt: number;
  durationMs: number | null;
  /** For a `write_file`, the file as it was before the call; `null` for any
   * other call, and for one read back from a transcript. */
  before: WriteSnapshot | null;
}

/** A line between the messages: a compaction, a module's continuation. */
export interface NoticeBlock {
  type: "notice";
  id: string;
  kind: "compacted" | "continuation" | "continuation_stopped" | "interrupted" | "retry";
  text: string;
  tokensBefore: number | null;
  tokensAfter: number | null;
}

/** A failed turn. */
export interface ErrorBlock {
  type: "error";
  id: string;
  message: string;
  code: string;
  /** When a usage limit lifts, for `llm.usage_limit_reached`. */
  resetsAt: string | null;
}

export type Block = UserBlock | AssistantBlock | ReasoningBlock | SearchBlock | ToolBlock | NoticeBlock | ErrorBlock;

export type QueueState = "pending" | "queued" | "steering";

/** A submitted message the model has not read yet. */
export interface QueueItem {
  clientMessageId: string;
  text: string;
  attachments: Attachment[];
  state: QueueState;
}

/** The last token usage the core reported. */
export interface TokenUsageState {
  contextTokens: number;
  contextWindow: number;
  compactLimit: number;
  totalInput: number;
  totalOutput: number;
  totalCached: number;
}

export type Outcome = "complete" | "aborted" | "error";

/** Everything the UI knows about one session. */
export interface SessionState {
  id: string;
  project: string;
  info: SessionInfo | null;
  status: SessionStatus | "closed";
  /** The title the title module proposed, once it did. */
  title: string | null;
  blocks: Block[];
  queue: QueueItem[];
  /** Echoed inputs by client id: the text a queue state refers to. */
  inputs: Record<string, { text: string; attachments: Attachment[]; isCmd: boolean }>;
  usage: TokenUsageState | null;
  /** Submission ids whose turn started and has not settled. */
  inFlight: string[];
  retry: { attempt: number; max: number | null; message: string } | null;
  continuationPending: string | null;
  lastOutcome: Outcome | null;
  turnStartedAt: number | null;
  /** The next block id. */
  nextId: number;
}

/** A session as the fold mutates it within one batch. */
type Draft = SessionState & {
  blocks: Block[];
  /** The block objects this batch already copied or created, so each is
   * copied at most once. */
  fresh: WeakSet<object>;
};

/** Copy `block` into the draft's list before its first change of a batch, so
 * blocks a batch does not touch keep their identity for `React.memo`. */
function edit<B extends Block>(draft: Draft, block: B, change: (copy: B) => void): void {
  const at = draft.blocks.indexOf(block);
  let target = block;
  if (at >= 0 && !draft.fresh.has(block)) {
    target = { ...block };
    draft.fresh.add(target);
    draft.blocks[at] = target;
  }
  change(target);
}

/** A block's fields minus its id. */
type WithoutId<B> = { [K in keyof B as Exclude<K, "id">]: B[K] };

function push<B extends Block>(draft: Draft, block: WithoutId<B>): B {
  const withId = { ...block, id: `b${draft.nextId++}` } as B;
  draft.fresh.add(withId);
  draft.blocks.push(withId);
  return withId;
}

function lastBlock(draft: Draft): Block | undefined {
  return draft.blocks[draft.blocks.length - 1];
}

function userBlockFor(draft: Draft, clientMessageId: string): UserBlock | undefined {
  for (let i = draft.blocks.length - 1; i >= 0; i--) {
    const block = draft.blocks[i];
    if (!block) continue;
    if (block.type === "user" && block.clientMessageId === clientMessageId) return block;
  }
  return undefined;
}

function toolBlockFor(draft: Draft, callId: string): ToolBlock | undefined {
  for (let i = draft.blocks.length - 1; i >= 0; i--) {
    const block = draft.blocks[i];
    if (!block) continue;
    if (block.type === "tool" && block.callId === callId && block.status === "running") return block;
  }
  return undefined;
}

function searchBlockFor(draft: Draft, itemId: string): SearchBlock | undefined {
  for (let i = draft.blocks.length - 1; i >= 0; i--) {
    const block = draft.blocks[i];
    if (!block) continue;
    if (block.type === "search" && block.itemId === itemId) return block;
  }
  return undefined;
}

function removeFromQueue(draft: Draft, clientMessageId: string): QueueItem | undefined {
  const at = draft.queue.findIndex((item) => item.clientMessageId === clientMessageId);
  return at >= 0 ? draft.queue.splice(at, 1)[0] : undefined;
}

/** Settle whatever was still streaming when the stream paused or ended. */
function finishStreaming(draft: Draft): void {
  for (const block of [...draft.blocks].reverse()) {
    if (block.type === "assistant" || block.type === "reasoning") {
      if (block.streaming) edit(draft, block, (copy) => void (copy.streaming = false));
    } else if (block.type === "search") {
      if (block.status === "searching") edit(draft, block, (copy) => void (copy.status = "completed"));
    } else break;
  }
}

/** The searches before the text that follows them are over. */
function sealSearches(draft: Draft): void {
  for (const block of [...draft.blocks].reverse()) {
    if (block.type !== "search") break;
    if (block.status === "searching") edit(draft, block, (copy) => void (copy.status = "completed"));
  }
}

function paramsOf(msg: Extract<EventMsg, { type: "error" }>): Record<string, unknown> {
  return msg.params && typeof msg.params === "object" ? (msg.params as Record<string, unknown>) : {};
}

/** Fold one event into the draft. `replay` marks a transcript read back, where
 * the between-turns lines (an interrupt, a retry) are not worth showing. */
function reduce(draft: Draft, ev: SessionEvent, replay: boolean, now: number): void {
  const msg = ev.msg;
  switch (msg.type) {
    case "turn_started":
      if (!draft.inFlight.includes(ev.id)) draft.inFlight.push(ev.id);
      finishStreaming(draft);
      draft.retry = null;
      if (!replay) draft.turnStartedAt = now;
      break;

    case "agent_message_delta": {
      draft.retry = null;
      sealSearches(draft);
      const last = lastBlock(draft);
      if (last?.type === "assistant" && last.streaming) {
        edit(draft, last, (copy) => void (copy.text += msg.delta));
      } else {
        push(draft, { type: "assistant", text: msg.delta, streaming: true, responseId: null });
      }
      break;
    }

    case "agent_message": {
      const last = lastBlock(draft);
      if (last?.type === "assistant" && last.streaming) {
        // Prefer the settled text; an empty one keeps what streamed.
        edit(draft, last, (copy) => {
          if (msg.text.trim() && msg.text !== copy.text) copy.text = msg.text;
          copy.streaming = false;
          copy.responseId = msg.response_id ?? null;
        });
        // A step that only called tools settles as an empty message.
        if (!last.text.trim()) {
          const at = draft.blocks.indexOf(last);
          if (at >= 0) draft.blocks.splice(at, 1);
        }
      } else if (msg.text.trim()) {
        push(draft, { type: "assistant", text: msg.text, streaming: false, responseId: msg.response_id ?? null });
      }
      sealSearches(draft);
      break;
    }

    case "reasoning_summary_delta": {
      draft.retry = null;
      const key = `${msg.item_id}:${msg.summary_index}`;
      const last = lastBlock(draft);
      if (last?.type === "reasoning" && last.key === key && last.streaming) {
        edit(draft, last, (copy) => void (copy.text += msg.delta));
      } else {
        push(draft, { type: "reasoning", key, text: msg.delta, streaming: true });
      }
      break;
    }

    case "web_search_call": {
      const described = describeSearch(msg.action);
      const status: SearchBlock["status"] =
        msg.status === "failed" ? "failed" : msg.status === "completed" ? "completed" : "searching";
      const existing = searchBlockFor(draft, msg.item_id);
      if (existing) {
        edit(draft, existing, (copy) => {
          copy.status = status;
          if (described.text) {
            copy.kind = described.kind;
            copy.text = described.text;
          }
        });
      } else {
        push(draft, { type: "search", itemId: msg.item_id, status, kind: described.kind, text: described.text });
      }
      break;
    }

    case "tool_call_begin":
      draft.retry = null;
      finishStreaming(draft);
      push(draft, {
        type: "tool",
        callId: msg.call_id,
        tool: msg.tool,
        args: msg.args,
        output: null,
        exitCode: null,
        images: [],
        status: "running",
        startedAt: replay ? 0 : now,
        durationMs: null,
        before: ev.before ?? null,
      });
      break;

    case "tool_call_end": {
      const running = toolBlockFor(draft, msg.call_id);
      const settle = (copy: ToolBlock) => {
        copy.output = msg.output;
        copy.exitCode = msg.exit_code;
        copy.images = msg.images;
        copy.status = "done";
        copy.durationMs = copy.startedAt ? Math.max(0, now - copy.startedAt) : null;
      };
      if (running) edit(draft, running, settle);
      else {
        push(draft, {
          type: "tool",
          callId: msg.call_id,
          tool: "",
          args: "",
          output: msg.output,
          exitCode: msg.exit_code,
          images: msg.images,
          status: "done",
          startedAt: 0,
          durationMs: null,
          before: null,
        });
      }
      break;
    }

    case "user_message": {
      // A replayed transcript has lost the ids the frontend gave its messages;
      // each gets a fresh one, so it stands as the message it was.
      const id = msg.client_message_id || `replay-${draft.nextId++}`;
      const attachments = msg.attachments ?? [];
      draft.inputs[id] = { text: msg.text, attachments, isCmd: msg.is_cmd === true };
      const queued = draft.queue.find((item) => item.clientMessageId === id);
      if (queued) {
        queued.text = msg.text;
        queued.attachments = attachments;
        break;
      }
      const existing = userBlockFor(draft, id);
      if (existing) {
        edit(draft, existing, (copy) => {
          copy.pending = false;
          copy.text = msg.text;
          copy.attachments = attachments;
        });
      } else if (msg.origin?.by !== "middleware") {
        // A module's continuation is its own line, never words the user typed.
        push(draft, {
          type: "user",
          text: msg.text,
          attachments,
          clientMessageId: id,
          pending: false,
          steered: false,
          isCmd: msg.is_cmd === true,
        });
      }
      break;
    }

    case "queue_message_state": {
      const id = msg.client_message_id;
      const echoed = draft.inputs[id];
      if (msg.state === "queued" || msg.state === "steering") {
        // Lined up rather than starting its own turn: out of the transcript
        // and into the queue, where it waits.
        const at = draft.blocks.findIndex((block) => block.type === "user" && block.clientMessageId === id);
        const moved = at >= 0 ? (draft.blocks.splice(at, 1)[0] as UserBlock) : undefined;
        const item = draft.queue.find((entry) => entry.clientMessageId === id);
        if (item) item.state = msg.state;
        else {
          draft.queue.push({
            clientMessageId: id,
            text: echoed?.text ?? moved?.text ?? "",
            attachments: echoed?.attachments ?? moved?.attachments ?? [],
            state: msg.state,
          });
        }
      } else {
        const item = removeFromQueue(draft, id);
        const existing = userBlockFor(draft, id);
        if (existing) {
          edit(draft, existing, (copy) => {
            copy.pending = false;
            copy.steered = msg.state === "steered";
          });
        } else if (echoed || item) {
          push(draft, {
            type: "user",
            text: echoed?.text ?? item?.text ?? "",
            attachments: echoed?.attachments ?? item?.attachments ?? [],
            clientMessageId: id,
            pending: false,
            steered: msg.state === "steered",
            isCmd: echoed?.isCmd ?? false,
          });
        }
      }
      break;
    }

    case "compacted":
      push(draft, {
        type: "notice",
        kind: "compacted",
        text: "",
        tokensBefore: msg.tokens_before,
        tokensAfter: msg.tokens_after,
      });
      if (draft.usage) draft.usage = { ...draft.usage, contextTokens: msg.tokens_after };
      break;

    case "title_updated":
      draft.title = msg.title;
      break;

    case "token_usage":
      draft.usage = {
        contextTokens: msg.context_tokens,
        contextWindow: msg.context_window,
        compactLimit: msg.compact_limit,
        totalInput: msg.total_input_tokens,
        totalOutput: msg.total_output_tokens,
        totalCached: msg.total_cached_input_tokens,
      };
      break;

    case "stream_retry": {
      // The failed attempt's text goes; the retry re-streams it.
      const last = lastBlock(draft);
      if (last?.type === "assistant" && last.streaming) {
        if (last.text) {
          const at = draft.blocks.indexOf(last);
          if (at >= 0) draft.blocks.splice(at, 1);
          if (!replay) {
            push(draft, { type: "notice", kind: "retry", text: "", tokensBefore: null, tokensAfter: null });
          }
        } else {
          const at = draft.blocks.indexOf(last);
          if (at >= 0) draft.blocks.splice(at, 1);
        }
      }
      draft.retry = { attempt: msg.attempt, max: msg.max_attempts, message: msg.message };
      break;
    }

    case "auto_continuation":
      draft.continuationPending = msg.submission_id;
      if (!replay) {
        push(draft, {
          type: "notice",
          kind: "continuation",
          text: `${msg.module_id}: ${msg.content}`,
          tokensBefore: null,
          tokensAfter: null,
        });
      }
      break;

    case "auto_continuation_dropped":
      if (draft.continuationPending === msg.submission_id) {
        draft.continuationPending = null;
        if (!replay) {
          push(draft, {
            type: "notice",
            kind: "continuation_stopped",
            text: `${msg.module_id}: ${msg.detail}`,
            tokensBefore: null,
            tokensAfter: null,
          });
        }
      }
      break;

    case "turn_complete":
    case "turn_aborted":
    case "error": {
      finishStreaming(draft);
      draft.retry = null;
      draft.inFlight = draft.inFlight.filter((id) => id !== ev.id);
      if (msg.type === "error") {
        const params = paramsOf(msg);
        const resets = params.resets_at;
        push(draft, {
          type: "error",
          message: msg.message,
          code: msg.error_code,
          resetsAt: typeof resets === "string" ? resets : null,
        });
      } else if (msg.type === "turn_aborted" && !replay && draft.inFlight.length === 0) {
        push(draft, { type: "notice", kind: "interrupted", text: "", tokensBefore: null, tokensAfter: null });
      }
      draft.lastOutcome = msg.type === "error" ? "error" : msg.type === "turn_aborted" ? "aborted" : "complete";
      if (draft.inFlight.length === 0) draft.turnStartedAt = null;
      break;
    }

    default:
      break;
  }
}

/** A session that shows nothing yet, or whose transcript is replayed from `history`. */
export function createSession(info: SessionInfo, history: HistoryEvent[] = []): SessionState {
  const state: SessionState = {
    id: info.id,
    project: info.project,
    info,
    status: info.status,
    title: null,
    blocks: [],
    queue: [],
    inputs: {},
    usage: null,
    inFlight: [],
    retry: null,
    continuationPending: null,
    lastOutcome: null,
    turnStartedAt: null,
    nextId: 1,
  };
  const draft: Draft = { ...state, blocks: [...state.blocks], fresh: new WeakSet() };
  for (const { event } of history) reduce(draft, event, true, 0);
  return draft;
}

/** Fold a batch of live events into a copy of `state`. */
export function applyEvents(state: SessionState, events: SessionEvent[], now: number = Date.now()): SessionState {
  const draft: Draft = {
    ...state,
    blocks: [...state.blocks],
    queue: state.queue.map((item) => ({ ...item })),
    inputs: { ...state.inputs },
    usage: state.usage ? { ...state.usage } : null,
    inFlight: [...state.inFlight],
    fresh: new WeakSet(),
  };
  for (const event of events) reduce(draft, event, false, now);
  return draft;
}

/** What a submission carries before the core echoes it. */
export interface SubmitNote {
  clientMessageId: string;
  text: string;
  attachments?: Attachment[];
}

/** Show a submission the moment it leaves the composer.
 *
 * Idle, it starts its own turn, so it joins the transcript at once. While a
 * turn runs it waits in the queue until the core says the model read it. */
export function optimisticSubmit(state: SessionState, note: SubmitNote, busy: boolean): SessionState {
  const draft: Draft = {
    ...state,
    blocks: [...state.blocks],
    queue: state.queue.map((item) => ({ ...item })),
    inputs: { ...state.inputs },
    fresh: new WeakSet(),
  };
  const attachments = note.attachments ?? [];
  if (busy) {
    draft.queue.push({ clientMessageId: note.clientMessageId, text: note.text, attachments, state: "pending" });
  } else {
    push(draft, {
      type: "user",
      text: note.text,
      attachments,
      clientMessageId: note.clientMessageId,
      pending: true,
      steered: false,
      isCmd: false,
    });
  }
  return draft;
}

/** Change a session's bookkeeping without touching its transcript. */
export function patchSession(
  state: SessionState,
  patch: { status?: SessionState["status"]; info?: SessionInfo; title?: string | null; queue?: QueueItem[] },
): SessionState {
  return { ...state, ...patch };
}

/** How full the context window is, as a share from 0 to 1 (0 when unknown). */
export function contextShare(usage: TokenUsageState | null): number {
  if (!usage || !usage.contextWindow) return 0;
  return Math.min(1, usage.contextTokens / usage.contextWindow);
}

/** Whether the transcript reached the point auto-compaction triggers at. */
export function nearCompactLimit(usage: TokenUsageState | null): boolean {
  return !!usage && usage.contextTokens >= usage.compactLimit;
}

/** The blocks between two user messages, tool runs grouped, for rendering. */
export type Segment =
  | { kind: "user"; block: UserBlock }
  | { kind: "content"; blocks: Block[]; tools: ToolBlock[] };

/** Split a transcript into per-turn segments: each user message, then what
 * answered it (until the next user message), with its tool calls listed. */
export function segments(blocks: Block[]): Segment[] {
  const out: Segment[] = [];
  let current: Segment | null = null;
  for (const block of blocks) {
    if (block.type === "user") {
      if (current) out.push(current);
      out.push({ kind: "user", block });
      current = { kind: "content", blocks: [], tools: [] };
    } else {
      if (!current) current = { kind: "content", blocks: [], tools: [] };
      current.blocks.push(block);
      if (block.type === "tool") current.tools.push(block);
    }
  }
  if (current && current.blocks.length) out.push(current);
  return out;
}

export { describeSearch };
