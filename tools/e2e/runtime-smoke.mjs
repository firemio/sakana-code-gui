#!/usr/bin/env node
// End-to-end smoke test of `sakana-runtime`: a real core conversation, driven
// over the standalone WebSocket bridge, against the scripted mock API.
//
//   node tools/e2e/runtime-smoke.mjs
//
// Expects `cargo build -p sakana-runtime` to have produced the binary. Uses a
// throwaway SAKANA_HOME, so nothing touches the user's real sessions or keys.

import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(new URL("../..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const binary = join(ROOT, "target", "debug", process.platform === "win32" ? "sakana-runtime.exe" : "sakana-runtime");
if (!existsSync(binary)) {
  console.error(`missing ${binary}; run: cargo build -p sakana-runtime`);
  process.exit(1);
}

// Not 4317, the port the README gives a development session.
const MOCK_PORT = 4399;
const tempHome = mkdtempSync(join(tmpdir(), "sakana-gui-smoke-home-"));
const project = mkdtempSync(join(tmpdir(), "sakana-gui-smoke-project-"));
// The runtime names a project as it is on disk, and the temp folder need not
// be spelled that way: `RUNNER~1` on a Windows runner, `/var` for
// `/private/var` on macOS. Its answers are held to the spelling on disk.
const projectOnDisk = realpathSync.native(project);

const assert = (condition, message) => {
  if (!condition) throw new Error(`assertion failed: ${message}`);
};

/** Wait for `check` to hold, or fail after `ms`. */
const until = async (check, description, ms = 20_000) => {
  const started = Date.now();
  while (Date.now() - started < ms) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`timed out waiting for ${description}`);
};

const mock = spawn(process.execPath, [join(ROOT, "tools", "mock-llm", "server.mjs"), "--port", String(MOCK_PORT)], {
  stdio: ["ignore", "pipe", "pipe"],
});
let mockLog = "";
mock.stdout.on("data", (d) => (mockLog += d));
mock.stderr.on("data", (d) => (mockLog += d));

const runtime = spawn(
  binary,
  ["--port", "0"],
  {
    env: {
      ...process.env,
      SAKANA_HOME: tempHome,
      SAKANA_API_KEY: "mock-key",
      SAKANA_BASE_URL: `http://127.0.0.1:${MOCK_PORT}/v1`,
    },
    stdio: ["ignore", "pipe", "pipe"],
  },
);
let runtimeLog = "";
runtime.stdout.on("data", (d) => (runtimeLog += d));
runtime.stderr.on("data", (d) => (runtimeLog += d));

const exited = (child) =>
  new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.once("exit", resolve);
  });
const cleanup = async () => {
  runtime.kill();
  mock.kill();
  await Promise.all([exited(runtime), exited(mock)]);
  // The runtime holds its SQLite index until it is gone.
  await new Promise((r) => setTimeout(r, 300));
  rmSync(tempHome, { recursive: true, force: true });
  rmSync(project, { recursive: true, force: true });
};

async function main() {
  await until(() => runtimeLog.includes("ws://"), "the runtime's URL");
  const url = runtimeLog.match(/ws:\/\/\S+/)[0];
  console.log("runtime at", url);

  const ws = new WebSocket(url);
  await new Promise((ok, fail) => {
    ws.addEventListener("open", ok, { once: true });
    ws.addEventListener("error", fail, { once: true });
  });

  let nextId = 0;
  const pending = new Map();
  const notifications = [];
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if ("id" in message && pending.has(message.id)) {
      const { ok, fail } = pending.get(message.id);
      pending.delete(message.id);
      message.ok ? ok(message.result) : fail(Object.assign(new Error(message.error.message), { code: message.error.code, data: message.error.data }));
    } else if (message.method) {
      notifications.push(message);
    }
  });
  const call = (method, params = {}) =>
    new Promise((ok, fail) => {
      const id = ++nextId;
      pending.set(id, { ok, fail });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const notifyCount = () => notifications.length;
  const eventsFor = (sessionId, since) =>
    notifications
      .slice(since)
      .filter((n) => n.method === "session.event" && n.params.session_id === sessionId)
      .map((n) => n.params.event);

  // ---- App, auth, models
  const info = await call("app.info");
  assert(info.name === "sakana-code-gui", "app.info name");
  assert(info.sakana_home === tempHome, `sakana home is the throwaway one (${info.sakana_home})`);

  const auth = await call("auth.status");
  assert(auth.signed_in && auth.key_source === "env", "auth.status sees the env key");

  const models = await call("models.list", { refresh: true });
  assert(models.source === "network", `models refreshed (${JSON.stringify(models)})`);
  assert(models.models[0].id === "fugu-max", "the preferred model is listed first");
  assert(models.default_model === "fugu-max", "default is the list's first entry");

  // ---- Project and a fresh session
  const added = await call("project.add", { path: project });
  assert(added.path === projectOnDisk, `project added, as it is on disk (${added.path})`);
  const settings = await call("settings.get");
  assert(settings.recentProjects?.[0]?.path === projectOnDisk, "project recorded in settings, as it is on disk");

  const opened = await call("session.open", { project, config: {} });
  const sessionId = opened.info.id;
  // Idle from the first moment: a status is announced only when it changes.
  assert(opened.info.status === "idle", `a fresh session is not running (${opened.info.status})`);
  assert(
    !notifications.some((n) => n.method === "session.status" && n.params.session_id === sessionId),
    "a fresh session announces no status",
  );
  assert(opened.info.config.model === "fugu-max", "the session runs on the default model");
  assert(opened.history.length === 0, "a fresh session has no history");

  const status = await call("system.status");
  console.log("sandbox:", JSON.stringify(status.sandbox), "| middleware:", status.middleware.map((m) => m.id + (m.enabled ? "" : " (off)")).join(", "));

  // ---- A turn with a tool call, then the reply. (A file read, not a shell
  // command: on Windows the published core has no kernel sandbox yet, so the
  // confined modes refuse `powershell`.)
  writeFileSync(join(project, "note.txt"), "hello from the workspace" + String.fromCharCode(10));
  await fetch(`http://127.0.0.1:${MOCK_PORT}/__scenario`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ script: [{ kind: "tool_call", name: "read_file", arguments: { path: "note.txt" } }] }),
  });
  let mark = notifyCount();
  const submitted = await call("session.submit", { session_id: sessionId, text: "run echo" });
  assert(submitted.submission_id === "sub-0", "the first submission is sub-0");
  await until(
    () => eventsFor(sessionId, mark).some((e) => e.msg.type === "turn_complete"),
    "the first turn to complete",
  );
  const first = eventsFor(sessionId, mark);
  const types = first.map((e) => e.msg.type);
  assert(types.slice(0, 3).join() === "user_message,queue_message_state,turn_started", `the echo, its state, then the turn (${types})`);
  assert(first[1].msg.state === "submitted", "the message is reported submitted");
  assert(types.at(-1) === "turn_complete", `turn ends last (${types})`);
  assert(types.includes("user_message"), "the user's message is echoed back");
  assert(types.includes("tool_call_begin") && types.includes("tool_call_end"), `the tool call is reported (${types})`);
  const end = first.find((e) => e.msg.type === "tool_call_end");
  assert(end.msg.output.includes("hello from the workspace"), `the tool read the file (${JSON.stringify(end.msg)})`);
  assert(first.find((e) => e.msg.type === "tool_call_begin").msg.tool === "read_file", "the call is reported before its result");
  assert(types.includes("token_usage"), "usage is reported");
  // A tool-call-only step settles as an EMPTY message; the reply is the last
  // one with text.
  const messages = first.filter((e) => e.msg.type === "agent_message");
  assert(messages[0].msg.text === "", "a tool-call-only step carries an empty message");
  const final = messages.at(-1);
  assert(final.msg.text === "Done.", `the reply after the tool result (${final.msg.text})`);
  const running = notifications.slice(mark).find((n) => n.method === "session.status" && n.params.status === "running");
  assert(running, "the session was reported running");

  // ---- A write over an existing file, with what it replaced read in time
  writeFileSync(join(project, "note.txt"), "the first line\nthe second line\n");
  await fetch(`http://127.0.0.1:${MOCK_PORT}/__scenario`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      script: [{ kind: "tool_call", name: "write_file", arguments: { path: "note.txt", content: "the first line\nTHE SECOND LINE\n" } }],
    }),
  });
  mark = notifyCount();
  await call("session.submit", { session_id: sessionId, text: "shout the second line" });
  await until(
    () => eventsFor(sessionId, mark).some((e) => e.msg.type === "turn_complete"),
    "the writing turn to complete",
  );
  const begins = notifications
    .slice(mark)
    .filter((n) => n.method === "session.event" && n.params.event.msg.type === "tool_call_begin")
    .map((n) => ({ tool: n.params.event.msg.tool, before: n.params.before }));
  assert(begins.length === 1 && begins[0].tool === "write_file", `the turn's one call is the write (${JSON.stringify(begins)})`);
  assert(begins[0].before?.existed === true, `the write carries what it replaced (${JSON.stringify(begins[0].before)})`);
  assert(begins[0].before?.content === "the first line\nthe second line\n", `and that is the file as it was (${JSON.stringify(begins[0].before)})`);
  assert(readFileSync(join(project, "note.txt"), "utf8") === "the first line\nTHE SECOND LINE\n", "the write then happened");

  // ---- Reasoning, a web search, streamed markdown
  await fetch(`http://127.0.0.1:${MOCK_PORT}/__scenario`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      script: [
        {
          steps: [
            { kind: "reasoning", text: "Let me look that up." },
            { kind: "web_search", query: "fugu max" },
            { kind: "text", text: "An **answer** with `code`." },
          ],
        },
      ],
    }),
  });
  mark = notifyCount();
  await call("session.submit", { session_id: sessionId, text: "search for me" });
  await until(
    () => eventsFor(sessionId, mark).filter((e) => e.msg.type === "turn_complete").length === 1,
    "the scripted response to finish",
  );
  const second = eventsFor(sessionId, mark);
  const secondTypes = second.map((e) => e.msg.type);
  assert(secondTypes.includes("reasoning_summary_delta"), `reasoning is streamed (${secondTypes})`);
  assert(secondTypes.includes("web_search_call"), `the search is reported (${secondTypes})`);
  assert(secondTypes.includes("agent_message_delta"), `text streams (${secondTypes})`);

  // ---- Interrupt a slow turn
  await fetch(`http://127.0.0.1:${MOCK_PORT}/__scenario`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ script: [{ kind: "text", text: "x".repeat(4000), delay_ms: 400, chunk: 4 }] }),
  });
  mark = notifyCount();
  await call("session.submit", { session_id: sessionId, text: "go slow" });
  await until(() => eventsFor(sessionId, mark).some((e) => e.msg.type === "agent_message_delta"), "the first delta");
  await call("session.interrupt", { session_id: sessionId });
  await until(() => eventsFor(sessionId, mark).some((e) => e.msg.type === "turn_aborted"), "the aborted turn");
  const aborted = eventsFor(sessionId, mark);
  assert(aborted.filter((e) => e.msg.type === "turn_aborted").length === 1, "exactly one terminal");

  // ---- Listing, rename, replay, fork
  const listed = await call("session.list", { project });
  assert(listed.length === 1 && listed[0].id === sessionId, `one session listed (${JSON.stringify(listed)})`);
  assert(listed[0].turns === 4, `four turns counted (${listed[0].turns})`);
  assert(listed[0].active && listed[0].title.startsWith("run echo"), `listed with its title (${JSON.stringify(listed[0])})`);

  await call("session.rename", { session_id: sessionId, name: "smoke test" });
  const renamed = (await call("session.list", { project }))[0];
  assert(renamed.title === "smoke test" && renamed.name_is_manual, "the rename is listed");

  const forked = await call("session.fork", { session_id: sessionId });
  assert(forked.session_id !== sessionId, "the fork has its own id");
  const forkedList = await call("session.list", { project });
  assert(forkListHas(forkedList, forked.session_id), "the fork is listed");

  await call("session.close", { session_id: sessionId });
  await until(() => notifications.some((n) => n.method === "session.closed" && n.params.session_id === sessionId), "the closed notification");
  const reopened = await call("session.open", { project, session_id: sessionId, config: {} });
  assert(reopened.history.length > 0, `history replays (${reopened.history.length} events)`);
  assert(reopened.history.some((h) => h.event.msg.type === "user_message"), "history has the user messages");
  await call("session.close", { session_id: sessionId });

  await call("session.delete", { session_id: forked.session_id });
  const afterDelete = await call("session.list", { project });
  assert(!forkListHas(afterDelete, forked.session_id), "the fork is gone");

  // ---- Rejections
  const missing = await call("session.submit", { session_id: "nope", text: "x" }).catch((e) => e.code);
  assert(missing === "session.not_found", `unknown session rejected (${missing})`);
  const unknown = await call("no.such.method").catch((e) => e.code);
  assert(unknown === "method_not_found", `unknown method rejected (${unknown})`);
  const bad = await call("session.open", { project, config: { permission_mode: "yolo" } }).catch((e) => e.code);
  assert(bad === "invalid_params", `bad config rejected (${bad})`);

  // What the write replaced was taken before the tool could run — by the
  // hook in the core's own loop — and not read as the call was announced,
  // with the write under way. The runtime's log says so when it has to.
  const logs = await call("app.logs", { lines: 500 });
  assert(
    !logs.lines.some((line) => line.includes("the snapshot hook is not in the loop")),
    "the snapshot hook is in the core's loop",
  );

  ws.close();
  console.log("runtime smoke test passed");
}

function forkListHas(list, id) {
  return list.some((entry) => entry.id === id);
}

main()
  .catch((error) => {
    console.error(error.stack ?? error);
    console.error("--- runtime log ---\n" + runtimeLog);
    console.error("--- mock log ---\n" + mockLog);
    process.exitCode = 1;
  })
  .finally(async () => {
    await cleanup();
    process.exit(process.exitCode ?? 0);
  });
