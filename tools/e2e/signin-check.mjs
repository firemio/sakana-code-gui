#!/usr/bin/env node
// The browser sign-in, end to end, in a running debug app: the button has the
// system browser open the console page, the page posts a key to the app's
// loopback listener, and the app is signed in. No account is involved —
// `tools/mock-console.mjs` stands in for the console.
//
//   node tools/mock-console.mjs                              the console, on 4321
//   SAKANA_CONSOLE_URL=http://127.0.0.1:4321                 in the app's environment, with
//   WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222
//   pnpm tauri dev                                           a debug build
//   node tools/e2e/signin-check.mjs                          at the sign-in screen, signed out
//
// The mock is served from the loopback, so the browser never asks whether
// the page may reach an app on this device, as it does for the real console
// in Chrome and Edge: see the head of `tools/mock-console.mjs`.
//
//   --port <n>      the app's DevTools port (default 9222)
//   --console <n>   the mock console's port (default 4321)

import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

const { values } = parseArgs({
  options: { port: { type: "string", default: "9222" }, console: { type: "string", default: "4321" } },
});
const tool = fileURLToPath(new URL("./webview-cdp.mjs", import.meta.url));

/** What `body` — statements, ending in a `return` — comes back with from the app's page. */
function evaluate(body) {
  const run = spawnSync(process.execPath, [tool, "--port", values.port, "eval", body], { encoding: "utf8" });
  try {
    return JSON.parse(run.stdout);
  } catch {
    // What the page threw comes as the protocol's exception, in JSON — and
    // on Windows a libuv assertion may follow it when the tool exits.
    const description = (() => {
      try {
        const failure = JSON.parse(run.stderr.slice(0, run.stderr.lastIndexOf("}") + 1));
        return failure.exception?.description ?? failure.text;
      } catch {
        return undefined;
      }
    })();
    throw new Error(description ?? `the app's page did not answer: ${run.stderr.trim().split("\n")[0]}`);
  }
}

await fetch(`http://127.0.0.1:${values.console}/__reset`, { method: "POST" });

// Press the button, and watch until the app is signed in or has given up.
const outcome = evaluate(`
  const state = () => window.__sakana.getState();
  if (state().auth?.signed_in) throw new Error("signed in already: sign out first");
  const button = [...document.querySelectorAll("button")].find((element) =>
    /Sign in with your browser|ブラウザでサインイン/.test(element.textContent));
  if (!button) throw new Error("no browser sign-in button on screen");
  const started = Date.now();
  let address;
  button.click();
  for (let index = 0; index < 300; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    const current = state();
    address ??= current.login?.url;
    if (current.auth?.signed_in) break;
    if (!current.login) throw new Error("the app gave up waiting: " + JSON.stringify(current.toasts));
  }
  return { signed_in: state().auth?.signed_in, address, ms: Date.now() - started };
`);

// The page reports its post to the mock console a moment after the app has
// taken the key: look until it has.
let posted;
for (let index = 0; index < 15 && !posted; index += 1) {
  const callbacks = await (await fetch(`http://127.0.0.1:${values.console}/__callbacks`)).json();
  posted = callbacks.find((callback) => outcome.address?.includes(`port=${callback.port}`));
  if (!posted) await new Promise((resolve) => setTimeout(resolve, 200));
}
if (!outcome.signed_in || posted?.status !== "200 OK") {
  console.error(`the browser sign-in did not complete: ${JSON.stringify({ outcome, callbacks })}`);
  process.exit(1);
}
console.log(`the browser opened the console page, which posted the key back (${posted.status}): signed in in ${outcome.ms} ms`);
