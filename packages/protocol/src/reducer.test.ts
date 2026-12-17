import { describe, expect, it } from "vitest";

import type { CoreEvent, EventMsg } from "./core";
import type { HistoryEvent } from "./rpc";
import {
  applyEvents,
  contextShare,
  createSession,
  type SessionInfo,
  type SessionEvent,
  type SessionState,
  optimisticSubmit,
  segments,
} from "./reducer";

const info = (id = "s1"): SessionInfo => ({
  id,
  project: "/p",
  status: "idle",
  config: {
    model: "fugu-max",
    reasoning_effort: "high",
    permission_mode: "workspace-write",
    deny_network: false,
    network: true,
    web_search: true,
    engine: "builtin",
    sandbox_warning: null,
  },
  transcript_path: "/p/.sakana/sessions/s1.jsonl",
  ext_cmds: [],
});

/** An event of the turn `id` names — every event of one turn shares its
 * submission id; `sub-0` is the turn under test. */
const ev = (msg: EventMsg, id = "sub-0"): CoreEvent => ({ id, sender_id: "root-1", msg });
const typed = (text: string, clientId = "gui-1"): CoreEvent => ({
  id: "",
  sender_id: "root-1",
  msg: { type: "user_message", text, client_message_id: clientId },
});
const run = (state: SessionState, ...events: CoreEvent[]) => applyEvents(state, events, 1_000);

describe("a turn", () => {
  it("joins the user's message, the tool call, and the reply", () => {
    // The order the core emits, as the runtime smoke test observes it.
    let s = optimisticSubmit(createSession(info()), { clientMessageId: "gui-1", text: "read it" }, false);
    expect(s.blocks).toMatchObject([{ type: "user", text: "read it", pending: true }]);

    s = run(
      s,
      typed("read it"),
      ev({ type: "queue_message_state", client_message_id: "gui-1", state: "submitted" }),
      ev({ type: "turn_started" }),
      // A step that only calls tools settles as an EMPTY message.
      ev({ type: "agent_message", text: "" }),
      ev({ type: "tool_call_begin", call_id: "c1", tool: "read_file", args: '{"path":"a"}' }),
      ev({ type: "tool_call_end", call_id: "c1", output: "contents", exit_code: 0, images: [] }),
      ev({ type: "agent_message_delta", delta: "Done" }),
      ev({ type: "agent_message_delta", delta: "." }),
      ev({ type: "agent_message", text: "Done." }),
      ev({
        type: "token_usage",
        context_tokens: 1500,
        context_window: 1_000_000,
        compact_limit: 850_000,
        last_output_tokens: 3,
        total_input_tokens: 2000,
        total_output_tokens: 10,
        total_cached_input_tokens: 500,
      }),
      ev({ type: "turn_complete" }),
    );
    expect(s.blocks.map((b) => b.type)).toEqual(["user", "tool", "assistant"]);
    expect(s.blocks[0]).toMatchObject({ type: "user", pending: false, text: "read it" });
    expect(s.blocks[1]).toMatchObject({ type: "tool", status: "done", output: "contents", exitCode: 0 });
    expect(s.blocks[2]).toEqual(expect.objectContaining({ type: "assistant", text: "Done.", streaming: false }));
    expect(s.inFlight).toEqual([]);
    expect(s.lastOutcome).toBe("complete");
    expect(s.usage).toMatchObject({ contextTokens: 1500, totalCached: 500 });
    expect(contextShare(s.usage)).toBeCloseTo(0.0015);
  });

  it("keeps what streamed when the settled text is blank", () => {
    let s = run(createSession(info()), ev({ type: "turn_started" }), ev({ type: "agent_message_delta", delta: "partial" }));
    expect(s.blocks[0]).toMatchObject({ streaming: true, text: "partial" });
    s = run(s, ev({ type: "agent_message", text: "  " }));
    expect(s.blocks[0]).toMatchObject({ type: "assistant", text: "partial", streaming: false });
  });

  it("keeps what a write replaced, for its diff", () => {
    const write: SessionEvent = {
      ...ev({ type: "tool_call_begin", call_id: "c9", tool: "write_file", args: '{"path":"a","content":"new"}' }),
      before: { path: "a", existed: true, content: "old" },
    };
    const s = run(createSession(info()), ev({ type: "turn_started" }), write);
    expect(s.blocks).toMatchObject([{ type: "tool", tool: "write_file", before: { path: "a", existed: true, content: "old" } }]);
    // Any other call has nothing beside it.
    const read = run(createSession(info()), ev({ type: "turn_started" }), ev({ type: "tool_call_begin", call_id: "c1", tool: "read_file", args: "{}" }));
    expect(read.blocks[0]).toMatchObject({ type: "tool", before: null });
  });

  it("shows reasoning, a search, and text as separate blocks", () => {
    const s = run(
      createSession(info()),
      ev({ type: "turn_started" }),
      ev({ type: "reasoning_summary_delta", item_id: "rs", summary_index: 0, delta: "Let me " }),
      ev({ type: "reasoning_summary_delta", item_id: "rs", summary_index: 0, delta: "look." }),
      ev({ type: "reasoning_summary_delta", item_id: "rs", summary_index: 1, delta: "Second thought." }),
      ev({ type: "web_search_call", item_id: "ws", output_index: 0, status: "in_progress", action: { type: "search", query: "fugu" } }),
      ev({ type: "web_search_call", item_id: "ws", output_index: 0, status: "completed", action: { type: "search", query: "fugu" } }),
      ev({ type: "agent_message_delta", delta: "Answer" }),
      ev({ type: "turn_complete" }),
    );
    expect(s.blocks.map((b) => b.type)).toEqual(["reasoning", "reasoning", "search", "assistant"]);
    expect(s.blocks[0]).toMatchObject({ text: "Let me look.", streaming: false });
    expect(s.blocks[2]).toMatchObject({ status: "completed", kind: "Web search", text: "fugu" });
  });

  it("an interrupt leaves a line and nothing streaming", () => {
    const s = run(
      createSession(info()),
      ev({ type: "turn_started" }),
      ev({ type: "agent_message_delta", delta: "half a" }),
      ev({ type: "turn_aborted" }),
    );
    expect(s.blocks.map((b) => b.type)).toEqual(["assistant", "notice"]);
    expect(s.blocks[1]).toMatchObject({ kind: "interrupted" });
    expect(s.lastOutcome).toBe("aborted");
  });

  it("an error for a stranger's submission does not settle the running turn", () => {
    const s = run(
      createSession(info()),
      ev({ type: "turn_started" }),
      ev({ type: "error", message: "busy", error_code: "turn_busy", params: {} }, "sub-99"),
      ev({ type: "agent_message_delta", delta: "still going" }),
    );
    expect(s.inFlight).toEqual(["sub-0"]);
    expect(s.blocks.map((b) => b.type)).toEqual(["error", "assistant"]);
    expect(s.blocks[1]).toMatchObject({ streaming: true });
  });

  it("an error ends its own turn and carries when a usage limit lifts", () => {
    const s = run(
      createSession(info()),
      ev({ type: "turn_started" }),
      ev({ type: "error", message: "limit", error_code: "llm.usage_limit_reached", params: { resets_at: "2026-12-19T00:00:00Z" } }),
    );
    expect(s.inFlight).toEqual([]);
    expect(s.lastOutcome).toBe("error");
    expect(s.blocks[0]).toMatchObject({ type: "error", resetsAt: "2026-12-19T00:00:00Z" });
  });

  it("a retry drops the failed attempt's text and re-streams it", () => {
    let s = run(createSession(info()), ev({ type: "turn_started" }), ev({ type: "agent_message_delta", delta: "abandoned" }));
    s = run(s, ev({ type: "stream_retry", attempt: 1, max_attempts: 10, message: "connection reset" }));
    expect(s.blocks.map((b) => b.type)).toEqual(["notice"]);
    expect(s.retry).toEqual({ attempt: 1, max: 10, message: "connection reset" });
    s = run(s, ev({ type: "agent_message_delta", delta: "fresh" }));
    expect(s.retry).toBeNull();
    expect(s.blocks.at(-1)).toMatchObject({ type: "assistant", text: "fresh" });
  });
});

describe("messages submitted while a turn runs", () => {
  const running = () => run(createSession(info()), ev({ type: "turn_started" }));

  it("wait in the queue, then join the transcript where the model read them", () => {
    let s = optimisticSubmit(running(), { clientMessageId: "gui-2", text: "also this" }, true);
    expect(s.queue).toEqual([{ clientMessageId: "gui-2", text: "also this", attachments: [], state: "pending" }]);
    expect(s.blocks).toEqual([]);

    s = run(
      s,
      typed("also this", "gui-2"),
      ev({ type: "queue_message_state", client_message_id: "gui-2", state: "queued" }),
      ev({ type: "agent_message_delta", delta: "working" }),
      ev({ type: "queue_message_state", client_message_id: "gui-2", state: "steering" }),
      ev({ type: "queue_message_state", client_message_id: "gui-2", state: "steered" }),
    );
    expect(s.queue).toEqual([]);
    expect(s.blocks.map((b) => b.type)).toEqual(["assistant", "user"]);
    expect(s.blocks[1]).toMatchObject({ type: "user", text: "also this", steered: true, pending: false });
  });

  it("start their own turn once the running one ends", () => {
    let s = optimisticSubmit(running(), { clientMessageId: "gui-2", text: "next" }, true);
    s = run(
      s,
      typed("next", "gui-2"),
      ev({ type: "queue_message_state", client_message_id: "gui-2", state: "queued" }),
      ev({ type: "turn_complete" }),
      ev({ type: "queue_message_state", client_message_id: "gui-2", state: "submitted" }),
      ev({ type: "turn_started" }, "sub-7"),
    );
    expect(s.queue).toEqual([]);
    expect(s.blocks.map((b) => b.type)).toEqual(["user"]);
    expect(s.inFlight).toEqual(["sub-7"]);
  });

  it("a message thought to start a turn, but only lined up, moves to the queue", () => {
    let s = optimisticSubmit(running(), { clientMessageId: "gui-3", text: "oops" }, false);
    expect(s.blocks.map((b) => b.type)).toEqual(["user"]);
    s = run(s, typed("oops", "gui-3"), ev({ type: "queue_message_state", client_message_id: "gui-3", state: "queued" }));
    expect(s.blocks).toEqual([]);
    expect(s.queue).toEqual([{ clientMessageId: "gui-3", text: "oops", attachments: [], state: "queued" }]);
  });

  it("copies only what a batch changes, so untouched blocks keep their identity", () => {
    const before = run(createSession(info()), ev({ type: "turn_started" }), ev({ type: "agent_message_delta", delta: "a" }));
    const after = run(before, ev({ type: "agent_message_delta", delta: "b" }));
    expect(after.blocks[0]).not.toBe(before.blocks[0]);
    expect(before.blocks[0]).toMatchObject({ text: "a" });
    expect(after.blocks[0]).toMatchObject({ text: "ab" });
  });
});

describe("a replayed transcript", () => {
  it("rebuilds the conversation without the lines a run leaves behind", () => {
    const history: HistoryEvent[] = [
      { ts: 1, event: typed("first", "gui-1") },
      { ts: 2, event: ev({ type: "turn_started" }) },
      { ts: 3, event: ev({ type: "agent_message_delta", delta: "reply" }) },
      { ts: 4, event: ev({ type: "agent_message", text: "reply" }) },
      { ts: 5, event: ev({ type: "turn_aborted" }) },
      { ts: 6, event: ev({ type: "title_updated", title: "A title" }) },
    ];
    const s = createSession(info(), history);
    expect(s.blocks.map((b) => b.type)).toEqual(["user", "assistant"]);
    expect(s.inFlight).toEqual([]);
    expect(s.title).toBe("A title");
  });

  it("never shows a module's continuation as words the user typed", () => {
    const live = run(
      createSession(info()),
      {
        id: "sub-5",
        sender_id: "root-1",
        msg: { type: "user_message", text: "keep going", client_message_id: "m1", origin: { by: "middleware", module_id: "@std/x" } },
      },
      ev({ type: "auto_continuation", submission_id: "sub-5", module_id: "@std/x", content: "keep going" }),
    );
    expect(live.blocks.map((b) => b.type)).toEqual(["notice"]);
    expect(live.continuationPending).toBe("sub-5");
    const replayed = createSession(info(), [
      { ts: 1, event: { id: "sub-5", sender_id: "root-1", msg: { type: "user_message", text: "keep going", client_message_id: "m1", origin: { by: "middleware", module_id: "@std/x" } } } },
      { ts: 2, event: ev({ type: "auto_continuation", submission_id: "sub-5", module_id: "@std/x", content: "keep going" }) },
    ]);
    expect(replayed.blocks).toEqual([]);
  });

  it("keeps the user's messages, which the transcript stores without their ids", () => {
    const s = createSession(info(), [
      { ts: 1, event: { id: "", sender_id: "", msg: { type: "user_message", text: "first", client_message_id: "" } } },
      { ts: 2, event: ev({ type: "tool_call_begin", call_id: "c", tool: "read_file", args: "{}" }) },
      { ts: 3, event: ev({ type: "tool_call_end", call_id: "c", output: "", exit_code: null, images: [] }) },
      { ts: 4, event: { id: "", sender_id: "", msg: { type: "user_message", text: "second", client_message_id: "" } } },
      { ts: 5, event: ev({ type: "agent_message", text: "reply", response_id: "r" }) },
    ]);
    expect(s.blocks.map((b) => [b.type, b.type === "user" ? b.text : "", b.type === "user" ? /^replay-\d+$/.test(b.clientMessageId) : ""])).toEqual([
      ["user", "first", true],
      ["tool", "", ""],
      ["user", "second", true],
      ["assistant", "", ""],
    ]);
    const ids = s.blocks.flatMap((b) => (b.type === "user" ? [b.clientMessageId] : []));
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("segments", () => {
  it("groups each answer with its question", () => {
    const s = run(
      createSession(info()),
      typed("one", "a"),
      ev({ type: "tool_call_begin", call_id: "c", tool: "bash", args: "{}" }),
      ev({ type: "tool_call_end", call_id: "c", output: "", exit_code: 0, images: [] }),
      ev({ type: "agent_message_delta", delta: "first" }),
      typed("two", "b"),
      ev({ type: "agent_message_delta", delta: "second" }),
    );
    const parts = segments(s.blocks);
    expect(parts.map((p) => p.kind)).toEqual(["user", "content", "user", "content"]);
    expect(parts[1]?.kind === "content" && parts[1].tools).toHaveLength(1);
  });
});
