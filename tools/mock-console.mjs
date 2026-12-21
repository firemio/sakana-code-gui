#!/usr/bin/env node
// A stand-in for the Sakana AI console's `/cli-auth` page, to try the
// browser sign-in without an account.
//
// The real page, opened at `/cli-auth?port=&state=&host=`, has the user sign
// in to the console, makes an API key, and posts it to the app's loopback
// listener, `http://127.0.0.1:<port>/callback`, as `{ state, api_key }`.
// This one makes a key of its own and posts it the same way, on load.
//
// What it cannot stand in for: the real console is a public site, and a
// public page may not post to an app on the device until the browser has
// asked the user — Chrome and Edge have, since Chrome 142, and the page gives
// up if the answer is not "Allow", and quick. A pass against this one says
// the app's side of the flow works; it says nothing of that question.
//
//   node tools/mock-console.mjs
//   SAKANA_CONSOLE_URL=http://127.0.0.1:4321 sakana-code-gui   → "Sign in with your browser"
//
// Control it from a test:
//   GET  /__callbacks   each post the page made to a loopback listener: its state and the status it got
//   POST /__reset       empty them
//
// Options:
//   --port <n>     where to listen (default 4321)
//   --key <text>   the key to post back (default `sk-mock-console-key`)

import { createServer } from "node:http";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    port: { type: "string", default: "4321" },
    key: { type: "string", default: "sk-mock-console-key" },
    host: { type: "string", default: "127.0.0.1" },
  },
});

let callbacks = [];

const page = `<!doctype html>
<meta charset="utf-8">
<title>Mock console: sign an app in</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; max-width: 34rem; margin: 4rem auto; padding: 0 1rem; }
  code { font-family: ui-monospace, monospace; font-size: 0.9em; }
</style>
<h1>Mock console</h1>
<p>This page stands in for the Sakana AI console. It made a key and posted it to the app that opened it.</p>
<pre id="status">posting…</pre>
<script>
  const query = new URLSearchParams(location.search);
  const port = Number(query.get("port"));
  const state = query.get("state") ?? "";
  const key = ${JSON.stringify(values.key)};
  const report = (status, detail = "") => {
    document.getElementById("status").textContent = "loopback " + port + ": " + status + (detail ? " — " + detail : "");
    fetch("/__callbacks", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ port, state, status }) }).catch(() => {});
  };
  fetch("http://127.0.0.1:" + port + "/callback", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ state, api_key: key }),
  })
    .then(async (response) => report(response.status + " " + response.statusText, (await response.text()).slice(0, 200)))
    .catch((error) => report("unreachable", error.message));
</script>
`;

createServer((request, response) => {
  const path = new URL(request.url, "http://mock").pathname;
  const send = (status, type, body) => {
    response.writeHead(status, { "content-type": type, "cache-control": "no-store" });
    response.end(body);
  };
  if (path === "/cli-auth") return send(200, "text/html; charset=utf-8", page);
  if (path === "/__callbacks" && request.method === "POST") {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      callbacks.push(JSON.parse(body || "{}"));
      response.writeHead(204).end();
    });
    return;
  }
  if (path === "/__callbacks") return send(200, "application/json", JSON.stringify(callbacks));
  if (path === "/__reset") {
    callbacks = [];
    return send(204, "", "");
  }
  send(404, "text/plain", "not found");
}).listen(Number(values.port), values.host, () => {
  console.log(`mock console at http://${values.host}:${values.port}/cli-auth`);
});
