#!/usr/bin/env node
// Does the desktop app start, and does its frontend reach the runtime?
//
//   node tools/e2e/starts.mjs target/release/sakana-code-gui[.exe]
//   xvfb-run -a node tools/e2e/starts.mjs target/release/sakana-code-gui     (Linux, no display)
//
// Expects `pnpm tauri build` (or `cargo build -p sakana-code-gui`) to have
// produced the binary. A release build has no DevTools, so the evidence is
// indirect but firm: `app.info`, the first request the frontend makes, creates
// the scratch workspace under $SAKANA_HOME — so once that folder exists, the
// window has loaded the UI, and the UI's call has come back through the shell.
//
// Uses a throwaway SAKANA_HOME, and points the app at a closed port: nothing
// touches the user's sessions or keys, and nothing reaches the network.

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const binary = process.argv[2];
if (!binary || !existsSync(binary)) {
  console.error(`usage: starts.mjs <path to the sakana-code-gui binary>; missing ${binary ?? "(none)"}`);
  process.exit(2);
}

/** How long the window gets to come up; a first run unpacks a webview. */
const LIMIT_MS = 90_000;

const home = mkdtempSync(join(tmpdir(), "sakana-gui-starts-"));
const child = spawn(binary, [], {
  env: {
    ...process.env,
    SAKANA_HOME: home,
    SAKANA_API_KEY: "mock-key",
    SAKANA_BASE_URL: "http://127.0.0.1:9/v1",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let output = "";
child.stdout.on("data", (chunk) => (output += chunk));
child.stderr.on("data", (chunk) => (output += chunk));

const started = Date.now();
let exit = null;
child.on("exit", (code, signal) => (exit = { code, signal }));

while (Date.now() - started < LIMIT_MS && exit === null && !existsSync(join(home, "gui", "scratch"))) {
  await new Promise((resolve) => setTimeout(resolve, 400));
}

const seconds = ((Date.now() - started) / 1000).toFixed(1);
const report = () => {
  if (output.trim()) console.error(`--- the app wrote ---\n${output.trim()}`);
  if (existsSync(join(home, "gui", "log", "app.log"))) {
    console.error(`--- app.log ---\n${readFileSync(join(home, "gui", "log", "app.log"), "utf8").trim()}`);
  }
};

if (exit !== null) {
  console.error(`the app left after ${seconds}s (code ${exit.code}, signal ${exit.signal})`);
  report();
  process.exitCode = 1;
} else if (existsSync(join(home, "gui", "scratch"))) {
  console.log(`the app started, and its frontend reached the runtime, in ${seconds}s`);
} else {
  console.error(`the app is up after ${seconds}s, but its frontend has not reached the runtime`);
  report();
  process.exitCode = 1;
}

child.kill();
await new Promise((resolve) => (exit ? resolve() : child.once("exit", resolve)));
await new Promise((resolve) => setTimeout(resolve, 500));
rmSync(home, { recursive: true, force: true });
process.exit(process.exitCode ?? 0);
