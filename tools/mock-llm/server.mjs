#!/usr/bin/env node
// A scripted stand-in for the Sakana AI API, for tests and offline demos.
//
// It speaks just enough of the OpenAI Responses API (SSE streaming) for
// sakanacode-core's client to run real turns against it: text and reasoning
// deltas, function calls, web-search calls, usage, and failures.
//
//   node tools/mock-llm/server.mjs --port 4310
//   SAKANA_BASE_URL=http://127.0.0.1:4310/v1 SAKANA_API_KEY=mock sakana-runtime
//
// Control it from a test:
//   POST /__scenario  {"script":[ <response>, ... ]}   queue responses, one per request
//   POST /__reset                                       empty the queue and the log
//   GET  /__requests                                    the request bodies seen so far
//
// With an empty queue a request gets a default response: after a tool result
// it answers "Done.", otherwise it echoes the last user message.

import { createServer } from "node:http";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: { port: { type: "string", default: "4310" }, host: { type: "string", default: "127.0.0.1" } },
});
const port = Number(values.port);

/** @typedef {{kind:"text"|"reasoning"|"tool_call"|"web_search"|"http_error"|"stream_error", text?:string, name?:string, arguments?:any, query?:string, chunk?:number, delay_ms?:number, status?:number, message?:string}} Response */

let script = [];
let requests = [];
let counter = 0;
const next = (prefix) => `${prefix}_${++counter}`;

const json = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": "*" });
  res.end(JSON.stringify(body));
};

const readBody = (req) =>
  new Promise((resolve) => {
    let data = "";
    req.on("data", (chunk) => (data += chunk));
    req.on("end", () => {
      try {
        resolve(JSON.parse(data));
      } catch {
        resolve(null);
      }
    });
  });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The last user message's text, for echo responses. */
const lastUserText = (input) => {
  const items = input?.input ?? input?.messages ?? [];
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item.role !== "user") continue;
    const content = item.content;
    if (typeof content === "string") return content;
    if (Array.isArray(content)) {
      return content.map((part) => (typeof part === "string" ? part : (part.text ?? ""))).join("");
    }
  }
  return "";
};

/** Whether the model's last call came back: the input ends with its result. */
const sawToolResult = (input) => {
  const items = input?.input ?? input?.messages ?? [];
  const last = items.at(-1);
  return last?.type === "function_call_output" || last?.role === "tool";
};

class Sse {
  constructor(res) {
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
      "access-control-allow-origin": "*",
    });
    this.res = res;
  }
  send(event) {
    this.res.write(`data: ${JSON.stringify(event)}\n\n`);
  }
  done() {
    this.res.write("data: [DONE]\n\n");
    this.res.end();
  }
}

const usage = (input, output, cached = 0) => ({
  input_tokens: input,
  input_tokens_details: { cached_tokens: cached },
  output_tokens: output,
  total_tokens: input + output + cached,
});

async function stream(sse, steps) {
  sse.send({ type: "response.created", response: { id: next("resp") } });
  let outputIndex = 0;
  for (const step of steps) {
    if (step.delay_ms) await sleep(step.delay_ms);
    switch (step.kind) {
      case "reasoning": {
        const id = next("rs");
        sse.send({ type: "response.output_item.added", output_index: outputIndex, item: { type: "reasoning", id, summary: [] } });
        for (const piece of chunks(step.text ?? "Thinking about it…", step.chunk ?? 12)) {
          sse.send({ type: "response.reasoning_summary_text.delta", output_index: outputIndex, item_id: id, summary_index: 0, delta: piece });
          await sleep(step.delay_ms ? 20 : 0);
        }
        sse.send({ type: "response.output_item.done", output_index: outputIndex, item: { type: "reasoning", id, summary: [] } });
        break;
      }
      case "text": {
        const id = next("msg");
        const text = step.text ?? "";
        sse.send({ type: "response.output_item.added", output_index: outputIndex, item: { type: "message", id, role: "assistant", content: [] } });
        for (const piece of chunks(text, step.chunk ?? 8)) {
          sse.send({ type: "response.output_text.delta", output_index: outputIndex, item_id: id, delta: piece });
          if (step.delay_ms) await sleep(Math.max(8, step.delay_ms / Math.ceil(text.length / (step.chunk ?? 8))));
        }
        sse.send({ type: "response.output_item.done", output_index: outputIndex, item: { type: "message", id, role: "assistant", content: [{ type: "output_text", text }] } });
        break;
      }
      case "web_search": {
        const id = next("ws");
        const action = { type: "search", query: step.query ?? "fugu max" };
        sse.send({ type: "response.output_item.added", output_index: outputIndex, item: { id, type: "web_search_call", status: "in_progress", action } });
        sse.send({ type: "response.web_search_call.searching", output_index: outputIndex, item_id: id });
        sse.send({ type: "response.web_search_call.completed", output_index: outputIndex, item_id: id });
        sse.send({ type: "response.output_item.done", output_index: outputIndex, item: { id, type: "web_search_call", status: "completed", action } });
        break;
      }
      case "tool_call": {
        const id = next("fc");
        const args = JSON.stringify(step.arguments ?? {});
        sse.send({ type: "response.output_item.added", output_index: outputIndex, item: { type: "function_call", id, call_id: id, name: step.name ?? "bash", arguments: "" } });
        for (const piece of chunks(args, 6)) {
          sse.send({ type: "response.function_call_arguments.delta", output_index: outputIndex, item_id: id, delta: piece });
        }
        sse.send({ type: "response.output_item.done", output_index: outputIndex, item: { type: "function_call", id, call_id: id, name: step.name ?? "bash", arguments: args } });
        break;
      }
      case "stream_error": {
        sse.send({ type: "response.failed", response: { error: { code: "server_error", message: step.message ?? "boom" } } });
        sse.done();
        return;
      }
      default:
        throw new Error(`unknown step kind ${step.kind}`);
    }
    outputIndex += 1;
  }
  sse.send({ type: "response.completed", response: { id: next("resp"), usage: usage(1200, 80, 600) } });
  sse.done();
}

function* chunks(text, size) {
  for (let i = 0; i < text.length; i += size) yield text.slice(i, i + size);
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (req.method === "OPTIONS") return json(res, 204, {});

  if (url.pathname === "/__scenario" && req.method === "POST") {
    const body = await readBody(req);
    script = [...script, ...(body?.script ?? [])];
    return json(res, 200, { queued: script.length });
  }
  if (url.pathname === "/__reset") {
    script = [];
    requests = [];
    return json(res, 200, { ok: true });
  }
  if (url.pathname === "/__requests") {
    return json(res, 200, { requests });
  }

  if (url.pathname.endsWith("/models")) {
    return json(res, 200, {
      data: [
        { id: "fugu-max", context_window: 1_000_000, is_preferred: true, is_representative: true },
        { id: "fugu-max-v2", context_window: 1_000_000, is_representative: false },
        { id: "fugu-ultra-v2", context_window: 1_000_000, is_representative: true },
        { id: "fugu-pro", context_window: 272_000, is_representative: true },
      ],
    });
  }
  if (url.pathname.endsWith("/usage")) {
    return json(res, 200, {
      billing_mode: "subscription",
      window_usage: { usage_percent: 23.5, reset_at: new Date(Date.now() + 3_600_000).toISOString() },
      weekly_usage: { usage_percent: 61.0, reset_at: new Date(Date.now() + 86_400_000).toISOString() },
      pay_as_you_go: { available_amount_micro_usd: 12_500_000 },
    });
  }
  if (url.pathname.endsWith("/responses")) {
    const input = await readBody(req);
    requests.push(input);
    const response = script.shift();
    if (!response) {
      const echo = sawToolResult(input) ? "Done." : `Echo: ${lastUserText(input)}`;
      return stream(new Sse(res), [{ kind: "text", text: echo }]);
    }
    if (response.kind === "http_error") {
      return json(res, response.status ?? 500, { error: { code: "server_error", message: response.message ?? "boom" } });
    }
    // One response may hold several steps (reasoning, a search, text).
    return stream(new Sse(res), response.steps ?? [response]);
  }
  json(res, 404, { error: { message: `no route for ${req.method} ${url.pathname}` } });
});

server.listen(port, values.host, () => {
  console.log(`mock-llm listening on http://${values.host}:${port}/v1`);
});
