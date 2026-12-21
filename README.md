# Sakana Code GUI

An unofficial desktop app for [Sakana Code](https://github.com/SakanaAI/SakanaCode) — Sakana AI's coding agent, built around the Fugu models — for Windows, macOS, and Linux.

It runs the same agent core as the `sakana` CLI, in-process: the same tools, skills, middleware, sandbox policy, and session transcripts, behind a window that stays out of the way.

[日本語の説明はこちら](README.ja.md)

> **Unofficial.** A community project, not made, endorsed, or supported by Sakana AI. It needs an account there, as the CLI does.

![The app with a project open: a conversation, a tool call showing its diff, and the workspace beside](docs/screenshots/conversation.png)

## Why

The official Sakana Code desktop app runs on macOS only. This one is for everywhere else, and for anyone who would rather run the agent in a window than a terminal.

## What you get

- **The real thing, in a window.** Every session is a `sakanacode-core` conversation. Sessions made here appear in the CLI's `sakana` resume list, and the other way round; they share the sign-in, the session index, and the trust decisions.
- **A transcript that shows the work.** Reasoning, web searches, tool calls with their output, and edits as red-and-green diffs, each folded to one line until you want more.
- **Projects and chats.** Open a folder to work in it, with its files browsable beside the conversation; or start an ad-hoc chat in a scratch workspace.
- **Permission modes.** Read only, Workspace write, and Full access, with the same meaning as in the CLI — and a warning in the picker when this system cannot confine shell commands.
- **Consent before instructions.** A project's `AGENTS.md` and skills are loaded only after you have had a chance to read them.
- **Queue and steer.** Send while it works: a message waits its turn, or steers the running one.
- **Japanese and English**, following the system language; light and dark themes.

## Platform status

| Platform | Runs | Sandboxed commands |
| --- | --- | --- |
| Windows 10/11 | Yes — the author's daily platform | **No.** `sakanacode-core` 0.2.1 has no kernel sandbox on Windows, so shell commands are refused in Read only and Workspace write. Use Full access to run them, unconfined. Reading and editing files is still confined to the mode's policy. |
| Linux x64 | Built, and started, in CI on Ubuntu 22.04; not yet used by the author | The core's own sandbox: Landlock and seccomp, which need kernel 5.13 or later |
| macOS, Apple Silicon and Intel | Experimental: built in CI, never run | The core's own sandbox |

## Install

Download the installer for your platform from [Releases](https://github.com/firemio/sakana-code-gui/releases), or build from source as below.

The builds are not signed:

- On **Windows**, SmartScreen asks you to confirm before running an unknown app ("More info" → "Run anyway"). Windows 11 has the WebView2 Runtime the app needs; on Windows 10 the installer downloads it if it is missing.
- On **macOS**, Gatekeeper refuses an unidentified app on first launch; open it from the Privacy & Security pane of System Settings.

**Linux** comes as an `.AppImage`, a `.deb`, and an `.rpm`. All three need WebKitGTK 4.1, which Ubuntu 22.04 and later, Debian 12 and later, Fedora, and Arch ship. The AppImage also needs `libfuse2` where that is not installed by default (Ubuntu 22.04 and later) — or run it with `--appimage-extract-and-run`.

Then sign in with your Sakana AI account — in the browser, or by pasting an API key from [console.sakana.ai](https://console.sakana.ai). The key is kept where the `sakana` CLI keeps it, so one sign-in serves both.

**In Chrome and Edge** (Chrome 142 and later), the browser asks before the console's page may hand the key to the app on your device. Choose **Allow** — right away, as the page does not wait long. If the console says it could not deliver the key, allow **Apps on device** for `console.sakana.ai` in the browser's site settings (`chrome://settings/content/siteDetails?site=https://console.sakana.ai`), or paste the key by hand.

## Updating

From 0.1.3 on, the app looks for a newer release when it starts, and says so with a notification. **Update and restart** downloads it, checks that it carries the app's own update signature — a check the app makes itself, separate from the code signatures above — installs it, and brings the app back. Settings → System has **Check for updates** for the rest of the time. 0.1.2 and earlier do not update themselves: install 0.1.3 by hand, from [Releases](https://github.com/firemio/sakana-code-gui/releases).

- **Windows**: the installer runs with a progress bar; the app closes for it and comes back when it is done.
- **Linux**: an AppImage is replaced where it is. A `.deb` or `.rpm` install asks for your password, as the package manager does.
- **macOS**: download the new `.dmg`.

A turn that is running is asked about first: updating stops it, and the session keeps what it had written.

To check a published release yourself — that every file it offers is signed for the version it says — run `node tools/release/verify-release.mjs`.

## Development

You need [Rust](https://rustup.rs) (the repository pins the toolchain it is known to build with, and `rustup` installs it on first use), [Node.js](https://nodejs.org) 22.12 or later, and [pnpm](https://pnpm.io) 10.

```sh
pnpm install
pnpm tauri dev          # the desktop app, with hot reload
pnpm tauri build        # the release build, and its installers
```

### Without a key, or without the API

The UI and the runtime can be exercised against a scripted stand-in for the Sakana AI API:

```sh
node tools/mock-llm/server.mjs --port 4317
SAKANA_BASE_URL=http://127.0.0.1:4317/v1 SAKANA_API_KEY=mock pnpm tauri dev
```

Sign in by pasting any key. `POST /__scenario` queues the replies; see the header of `tools/mock-llm/server.mjs`.

### The UI in a browser

The same frontend runs in a browser against the standalone runtime:

```sh
cargo run -p sakana-runtime   # prints ws://127.0.0.1:<port>/<token>/
pnpm dev                      # http://localhost:1420
```

Open `http://localhost:1420/?ws=<that URL>` and paste the URL on the connection screen. The runtime binds to the loopback interface only, and the token in the URL changes on every run.

### Checks

```sh
pnpm typecheck && pnpm test          # the frontend and the protocol package
pnpm rust:check && pnpm rust:test    # format, clippy, and the Rust unit tests
cargo build -p sakana-runtime && node tools/e2e/runtime-smoke.mjs   # a real conversation, over WebSocket
```

### Releasing

A tag `v<version>` — the version that `apps/desktop/src-tauri/tauri.conf.json`, the Cargo manifest, and the `package.json` files carry — publishes a release: the installers, each with the signature the updater checks (`.sig`), and `latest.json`, the list the app reads. CI signs with the `TAURI_SIGNING_PRIVATE_KEY` secret; the app checks against the public key in `tauri.conf.json`. Lose the secret and no installed app will take another update, so keep a copy of the key somewhere safe. What a release says is `docs/releases/<tag>.md`. Once it is out, `node tools/release/verify-release.mjs` checks that what was published is what the app will accept.

## How it is put together

```
┌───────────────────────────── desktop app (Tauri) ─────────────────────────────┐
│                                                                              │
│   React UI  ── JSON-RPC ──►  sakana-runtime  ── Op / Event ──►  sakanacode-core│
│   (apps/desktop)  ◄── notifications ── (crates/)                    (crates.io)│
│                                        │                                     │
└────────────────────────────────────────┼─────────────────────────────────────┘
                                         ├── the sakana CLI's own files: sessions,
                                         │   trust, credentials, model cache
                                         └── WebSocket, for the UI in a browser
```

- **`crates/sakana-runtime`** is the harness: auth, models, projects, settings, and every open conversation. Its surface is transport-agnostic — one JSON request in, one JSON answer out, plus notifications — so a Tauri channel and a WebSocket server are both thin adapters over it.
- **`packages/protocol`** is the TypeScript half of that contract: the method table, the core's events, the transports, and a pure reducer that folds a session's events into the blocks the transcript shows.
- **`apps/desktop`** is the UI and the Tauri shell. The shell adds two commands to the window: one carries a request, one hands over a channel for notifications.

## Privacy

- Your API key is stored where the `sakana` CLI stores it (`$SAKANA_HOME`, by default `~/.sakana`), or read from `SAKANA_API_KEY`.
- Requests go to the Sakana AI API, or wherever `SAKANA_BASE_URL` points.
- Transcripts are written under the project, in `.sakana/sessions/`, as the CLI writes them. The session index lives in `$SAKANA_HOME`.
- The app sends no usage data of its own.

## License

[Apache-2.0](LICENSE). Parts of the runtime are ported from SakanaCode, which is Apache-2.0 too; [NOTICE](NOTICE) says which.
