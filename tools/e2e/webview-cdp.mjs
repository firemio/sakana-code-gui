#!/usr/bin/env node
// Talk to the desktop app's webview over the DevTools protocol, for tests
// and for looking at the real window without a screen.
//
//   WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222 \
//     cargo run -p sakana-code-gui            # a debug build; release has no DevTools
//
//   node tools/e2e/webview-cdp.mjs eval "document.title"
//   node tools/e2e/webview-cdp.mjs eval "window.__sakana.getState().connection"
//   node tools/e2e/webview-cdp.mjs shot docs/screenshots/home.png
//   node tools/e2e/webview-cdp.mjs shot out.png "[role=dialog]"   (one element)
//
// An expression may `await`; its value is printed as JSON. `shot` takes a
// PNG of the page, or of the first element a selector matches.

import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { port: { type: "string", default: "9222" }, match: { type: "string", default: "localhost:1420" } },
});
const [command, argument, selector] = positionals;

/** The webview's DevTools target. */
async function target() {
  const pages = await (await fetch(`http://localhost:${values.port}/json`)).json();
  const page = pages.find((entry) => entry.type === "page" && entry.url.includes(values.match)) ?? pages[0];
  if (!page) throw new Error(`no DevTools target on port ${values.port}; is the app running with --remote-debugging-port?`);
  return page;
}

/** A connection that answers each message with the reply of the same id. */
function connect(url) {
  const socket = new WebSocket(url);
  const waiting = new Map();
  let next = 1;
  socket.onmessage = (message) => {
    const reply = JSON.parse(String(message.data));
    const resolve = waiting.get(reply.id);
    if (!resolve) return;
    waiting.delete(reply.id);
    resolve(reply);
  };
  const open = new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error(`cannot reach the webview at ${url}`));
  });
  return {
    async send(method, params = {}) {
    await open;
      const id = next++;
      socket.send(JSON.stringify({ id, method, params }));
      return new Promise((resolve) => waiting.set(id, resolve));
    },
    close: () => socket.close(),
  };
}

const page = await target();
const cdp = connect(page.webSocketDebuggerUrl);

if (command === "eval") {
  const reply = await cdp.send("Runtime.evaluate", {
    expression: `(async () => { ${argument} })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (reply.error || reply.result?.exceptionDetails) {
    console.error(JSON.stringify(reply.error ?? reply.result.exceptionDetails, null, 2));
    process.exit(1);
  }
  console.log(JSON.stringify(reply.result.result.value, null, 2));
} else if (command === "shot") {
  let clip;
  if (selector) {
    const { result } = await cdp.send("Runtime.evaluate", {
      expression: `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, scale: devicePixelRatio }; })()`,
      returnByValue: true,
    });
    clip = { ...result.value, scale: result.value.scale ?? 1 };
  }
  const reply = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false, ...(clip ? { clip } : {}) });
  writeFileSync(argument, Buffer.from(reply.result.data, "base64"));
  console.log(`wrote ${argument}`);
} else {
  console.error("usage: webview-cdp.mjs eval <expression> | shot <file.png> [selector]");
  process.exit(2);
}
cdp.close();
process.exit(0);
