// UI strings, Japanese and English.
//
// The dictionary's keys are its English; Japanese is the translation table.
// `t(key, vars)` interpolates `{name}` placeholders.

export type Lang = "ja" | "en";

const en = {
  // Shell
  "app.name": "Sakana Code",
  "app.newChat": "New chat",
  "app.openProject": "Open project",
  "app.search": "Search",
  "app.searchPlaceholder": "Search sessions and commands…",
  "app.settings": "Settings",
  "app.sidebar": "Toggle sidebar",
  "app.shortcuts": "Keyboard shortcuts",
  "app.unofficial": "Community GUI for Sakana Code · not affiliated with Sakana AI",
  "common.close": "Close",
  "app.unofficial.short": "Community GUI · unofficial",
  "common.copy": "Copy",
  "common.cancel": "Cancel",

  // Connection (browser mode)
  "connect.title": "Connect to the runtime",
  "connect.body": "This is the web UI running in a browser. Start the runtime and paste its URL, or launch the desktop app.",
  "connect.placeholder": "ws://127.0.0.1:PORT/TOKEN/",
  "connect.button": "Connect",
  "connect.howto": "In a terminal: cargo run -p sakana-runtime",
  "connect.invalid": "That is not a runtime URL.",
  "connect.disconnected": "Disconnected from the runtime. Reconnecting…",
  "connect.connecting": "Connecting…",
  "connect.failed": "Could not reach the runtime at that URL.",
  "connect.connected": "Connected",
  "connect.url": "Runtime URL",

  // Sign-in
  "signin.title": "Sign in to Sakana Code",
  "signin.body": "Use your Sakana AI account to run the Fugu models. Your key is stored where the sakana CLI reads it, so both share one sign-in.",
  "signin.browser": "Sign in with your browser",
  "signin.waiting": "Waiting for the browser…",
  "signin.openConsole": "Open the console page",
  "signin.byHand": "If no browser opened, open this address in yours, or copy it:",
  "signin.browserPermission": "Chrome and Edge ask before the console may connect to an app on this device. When they do, choose “Allow” right away: the page does not wait long for the answer.",
  "signin.notDelivered": "The console says it could not deliver the key",
  "signin.notDeliveredBody": "The browser is not letting the console connect to this device. In Chrome or Edge, open the console's site settings by the address below, set “Apps on device” — and “Local network” — to “Allow”, then sign in again.",
  "signin.notDeliveredEitherWay": "Or take the key by hand: copy it on the console's page and paste it here.",
  "signin.pasteInstead": "Paste the key",
  "signin.browserNotOpened": "The browser did not open",
  "signin.paste": "Paste an API key",
  "signin.keyPlaceholder": "API key",
  "signin.save": "Save key",
  "signin.getkey": "Create a key at console.sakana.ai",
  "signin.cancel": "Cancel",
  "signin.envKey": "SAKANA_API_KEY is set in this app's environment, so the stored key is not used.",
  "signin.failed": "Sign-in failed",

  // Home
  "home.greeting": "What should Sakana work on?",
  "home.hint": "Type a task and press Enter to start.",
  "home.pickProject": "Open a project folder",
  "home.scratch": "Ad-hoc chat: runs in a scratch workspace.",
  "home.recent": "Recent projects",
  "home.noProjects": "No projects yet. Open a folder to let Sakana read and edit its files.",

  // Sidebar
  "sidebar.projects": "Projects",
  "sidebar.chats": "Chats",
  "sidebar.noSessions": "No sessions yet",
  "sidebar.rename": "Rename",
  "sidebar.delete": "Delete",
  "sidebar.fork": "Fork",
  "sidebar.reveal": "Show transcript",
  "sidebar.removeProject": "Remove from list",
  "sidebar.untitled": "Untitled",
  "sidebar.newSession": "New session",
  "sidebar.collapse": "Collapse sidebar",

  // Session header
  "session.rename": "Rename session",
  "session.namePlaceholder": "Session name",
  "session.files": "Workspace files",
  "session.more": "More",
  "session.close": "Close session",
  "session.discard": "Close",
  "session.copyTranscript": "Copy transcript path",
  "session.running": "Running",
  "session.idle": "Ready",
  "session.closed": "Closed",
  "session.reopen": "Reopen",
  "session.missing": "That session no longer exists.",

  // Composer
  "composer.placeholder": "Ask Sakana to do anything…",
  "composer.placeholderChat": "Message Sakana…",
  "composer.send": "Send",
  "composer.stop": "Stop",
  "composer.steer": "Steer",
  "composer.queue": "Queue",
  "composer.steerHint": "Ctrl+Enter steers the running turn with this message",
  "composer.queueHint": "Enter queues it behind the work in line",
  "composer.attach": "Attach files",
  "composer.starting": "Starting the session…",
  "composer.queued": "Queued · runs after the current turn",
  "composer.steering": "Steering · the running turn reads it next",
  "composer.steerNow": "Steer now",
  "composer.queueInstead": "Queue instead",
  "composer.clearQueue": "Clear",
  "composer.context": "Context",
  "composer.compact": "Compact",
  "composer.compactHint": "Summarize the conversation to free context",
  "composer.noWebSearch": "Web search off",
  "composer.noNetwork": "Network denied",
  "composer.retry": "Reconnecting ({attempt}/{max})…",
  "composer.retryUnbounded": "Reconnecting (attempt {attempt})…",
  "composer.slashHint": "Type / for commands",

  // Modes
  "mode.read-only": "Read only",
  "mode.workspace-write": "Workspace write",
  "mode.full-access": "Full access",
  "mode.read-only.desc": "Inspect files; change nothing.",
  "mode.workspace-write.desc": "Read and edit files in the project; run sandboxed commands.",
  "mode.full-access.desc": "No confinement: any file, any command, the whole machine.",
  "mode.permission": "Permission mode",
  "mode.busy": "Stop the running turn before changing the permission mode.",
  "mode.noSandbox": "This system has no kernel sandbox, so shell commands are refused in {mode}. File tools still work; switch to Full access to run commands unconfined.",
  "mode.weakSandbox": "{warning}",
  "mode.dangerTitle": "Run without a sandbox?",
  "mode.dangerBody": "With Full access, Sakana's commands can touch any file on this machine and reach the network without limits.",
  "mode.dangerConfirm": "Use Full access",

  // Models
  "model.title": "Model and reasoning effort",
  "model.effort": "Reasoning effort",
  "model.busy": "Stop the running turn before switching models.",
  "model.default": "Default for new sessions",
  "model.context": "{window} context",

  // Pickers & menus
  "menu.newChat": "New chat",
  "menu.openProject": "Open project…",
  "menu.settings": "Settings",
  "menu.shortcuts": "Keyboard shortcuts",
  "menu.compact": "Compact conversation",
  "menu.fork": "Fork session",
  "menu.rename": "Rename session",
  "menu.copy": "Copy last reply",
  "menu.usage": "Show usage",
  "menu.toggleFiles": "Toggle file panel",

  // Tool calls
  "tool.shell": "Ran command",
  "tool.read": "Read file",
  "tool.read_image": "Read image",
  "tool.read_skill": "Read skill",
  "tool.write": "Wrote file",
  "tool.edit": "Edited file",
  "tool.patch": "Applied patch",
  "tool.agent_spawn": "Started agent",
  "tool.agent_run": "Ran agent",
  "tool.agent_wait": "Waited for agents",
  "tool.continue": "Continued",
  "tool.other": "Ran",

  // Web searches
  "search.web": "Web search",
  "search.open": "Open page",
  "search.find": "Find in page",

  // Blocks
  "block.thinking": "Thinking",
  "block.thought": "Thought for {duration}",
  "block.steered": "Steered",
  "block.compacted": "Compacted {before} → {after} tokens",
  "block.interrupted": "Interrupted",
  "block.retry": "Connection dropped — the reply restarts below",
  "block.continues": "continues",
  "block.stopped": "stopped",
  "block.failed": "Failed",
  "block.exitCode": "exit {code}",
  "block.running": "Running",
  "block.details": "Details",
  "block.hideDetails": "Hide details",
  "block.output": "Output",
  "block.noOutput": "No output",
  "block.copy": "Copy",
  "block.copied": "Copied",
  "block.command": "Command",
  "block.input": "Input",
  "block.images": "{count} images",
  "block.error": "Error",
  "block.usageLimit": "You've reached your usage limit. It resets {when}.",
  "block.tools": "{count} tools",
  "block.showTools": "Show {count} tool calls",
  "block.hideTools": "Hide tool calls",
  "block.openFile": "Open {path}",

  // Trust
  "trust.title": "Trust this project's instructions?",
  "trust.body": "{project} contains instructions and skills that Sakana loads automatically, such as AGENTS.md. Read them before you continue: they can tell the agent to do things you did not ask for.",
  "trust.files": "Files that will be loaded",
  "trust.accept": "Trust and continue",
  "trust.cancel": "Cancel",
  "trust.review": "Review",
  "trust.damaged": "This session's transcript has a line that will not parse. Reopening it would start over from an empty context, so it was left closed.",

  // Settings
  "settings.title": "Settings",
  "settings.general": "General",
  "settings.account": "Account",
  "settings.tools": "Tools & packages",
  "settings.system": "System",
  "settings.about": "About",
  "settings.theme": "Theme",
  "settings.theme.system": "System",
  "settings.theme.light": "Light",
  "settings.theme.dark": "Dark",
  "settings.language": "Language",
  "settings.enterKey": "Enter key sends the message",
  "settings.enterKey.hint": "Off: Enter inserts a newline and Ctrl+Enter sends.",
  "settings.defaultEngine": "Default engine",
  "settings.defaultEngine.hint": "Leave as builtin unless a project ships its own Wasm engine.",
  "settings.engineBuiltin": "Built-in",
  "settings.engineCustom": "Custom manifest…",
  "settings.sidebar": "Collapse sidebar",
  "settings.sidebar.hint": "Start with the sidebar folded away; Ctrl+B unfolds it.",
  "settings.signedIn": "Signed in",
  "signedIn.via": "via {source}",
  "signedIn.env": "environment variable",
  "signedIn.store": "stored key",
  "settings.signOut": "Sign out",
  "settings.signIn": "Sign in",
  "settings.changeKey": "Change API key",
  "settings.usage": "Plan usage",
  "settings.usage.window": "Current window",
  "settings.usage.week": "This week",
  "settings.usage.balance": "Pay-as-you-go balance",
  "settings.usage.resets": "Resets {when}",
  "settings.usage.unavailable": "Usage is not available for this plan.",
  "settings.usage.refresh": "Refresh",
  "settings.baseurl": "API endpoint",
  "settings.baseurl.hint": "Taken from SAKANA_BASE_URL, else the provider's default.",
  "settings.sandbox": "Sandbox",
  "settings.sandbox.off": "not enforced",
  "settings.sandbox.ok": "Shell commands run confined by {backend}.",
  "settings.sandbox.none": "No kernel sandbox on this system: shell commands are refused in Read only and Workspace write. Only Full access runs them.",
  "settings.middleware": "Middleware modules",
  "settings.middleware.disabled": "All middleware is switched off by SAKANA_MIDDLEWARE.",
  "settings.middleware.none": "No middleware modules are installed.",
  "settings.paths": "Paths",
  "settings.home": "Sakana home",
  "settings.sessions": "Session index",
  "settings.scratch": "Scratch workspace",
  "settings.log": "Application log",
  "settings.logs": "Recent log lines",
  "update.title": "Updates",
  "update.check": "Check for updates",
  "update.checking": "Checking…",
  "update.current": "You have the latest version.",
  "update.available": "Sakana Code {version} is available.",
  "update.availableBody": "The app restarts to take it.",
  "update.install": "Update and restart",
  "update.downloading": "Downloading the update…",
  "update.downloadingAt": "Downloading the update… {percent}%",
  "update.installing": "Installing the update. The app restarts on its own.",
  "update.checkFailed": "Could not look for an update.",
  "update.failed": "The update could not be taken.",
  "update.unsupported": "This copy cannot update itself: take the new version from the releases page.",
  "update.releasePage": "Releases page",
  "update.running": "A turn is still running. Updating stops it; the session keeps what it has written so far.",
  "settings.versions": "Versions",
  "settings.about.body": "An unofficial, open-source desktop GUI for Sakana Code. It runs the same sakanacode-core as the sakana CLI, with the same sessions, skills, and sandbox.",
  "settings.about.upstream": "Upstream: SakanaAI/SakanaCode (Apache-2.0)",
  "settings.about.windows": "On Windows, the core has no kernel sandbox yet: shell commands run only in Full access. File tools are confined either way.",

  // Dialogs
  "confirm.delete.title": "Delete this session?",
  "confirm.delete.body": "\"{name}\" and its transcript will be removed. This cannot be undone.",
  "confirm.delete.ok": "Delete",
  "confirm.cancel": "Cancel",
  "confirm.ok": "OK",

  // Quitting
  "quit.title": "Quit Sakana Code?",
  "quit.body": "A turn is still running. Quitting stops it; the session keeps what it has written so far.",
  "quit.confirm": "Quit",
  "quit.cancel": "Cancel",

  // Toasts
  "toast.done": "Finished",
  "toast.doneBody": "{title} · {duration}",
  "toast.failed": "Failed",
  "toast.needsAttention": "Needs your attention",
  "toast.forked": "Forked into a new session",
  "toast.copied": "Copied to the clipboard",
  "toast.deleted": "Session deleted",
  "toast.rename": "Rename",
  "toast.compacting": "Compacting…",
  "toast.nothingToCompact": "Nothing to compact yet.",
  "toast.noReply": "There is no reply to copy yet.",
  "toast.modelChanged": "Model set to {model}",
  "toast.engineInvalid": "That engine could not be loaded.",
  "toast.sessionBusy": "A turn is running. Stop it first.",
  "toast.started": "Session started in {project}",

  "toast.open": "Open",
  "toast.opened": "Opened {name}",
  "toast.signedIn": "Signed in",
  "toast.noScratch": "The runtime did not report a scratch workspace.",
  "toast.openFailed": "Could not open that folder.",
  "toast.openSessionFailed": "Could not open the session.",
  "toast.sendFailed": "The message could not be sent.",
  "toast.compactFailed": "Could not compact the conversation.",
  "toast.queueFailed": "Could not change the queue.",
  "toast.reconfigureFailed": "Could not change the session's settings.",
  "toast.forkFailed": "Could not fork the session.",
  "toast.renameFailed": "Could not rename the session.",
  "toast.deleteFailed": "Could not delete the session.",
  "toast.signOutFailed": "Could not sign out.",
  "toast.removeProjectFailed": "Could not remove the project.",
  "toast.trustFailed": "Could not save the trust decision.",

  // Files
  "files.title": "Files",
  "files.empty": "Open a project to browse its files.",
  "files.close": "Close",
  "files.binary": "Binary file · {size}",
  "files.tooLarge": "The start of a larger file",
  "files.unreadable": "Could not read the file",
  "files.loading": "Loading…",
  "image.zoom": "View image at full size",
  "image.close": "Close image",

  // Relative time
  "time.now": "now",
  "time.minutesAgo": "{n}m",
  "time.hoursAgo": "{n}h",
  "time.daysAgo": "{n}d",
  "time.date": "{month}/{day}",
  "time.seconds": "{n}s",
  "time.inDays": "{n}d",
  "time.inHours": "{n}h",

  // Slash commands
  "slash.help": "Show keyboard shortcuts",
  "slash.compact": "Compact the conversation",
  "slash.model": "Pick the model and reasoning effort",
  "slash.effort": "Set the reasoning effort",
  "slash.rename": "Rename this session",
  "slash.fork": "Fork this session",
  "slash.copy": "Copy the last reply",
  "slash.usage": "Show plan usage",
  "slash.new": "Start a new chat",
  "slash.clear": "Start a new session in this project",
  "slash.commands": "Commands",
  "slash.noMatch": "No matching command",

  // Shortcuts overlay
  "shortcuts.title": "Keyboard shortcuts",
  "shortcuts.global": "Global",
  "shortcuts.composer": "Composer",
  "shortcuts.transcript": "Transcript",
  "sc.newChat": "New chat",
  "sc.openProject": "Open / add a project",
  "sc.search": "Search sessions and commands",
  "sc.settings": "Open settings",
  "sc.sidebar": "Toggle sidebar",
  "sc.back": "Back",
  "sc.forward": "Forward",
  "sc.prevSession": "Previous session",
  "sc.nextSession": "Next session",
  "sc.stop": "Stop the running turn",
  "sc.send": "Send",
  "sc.newline": "New line",
  "sc.steer": "Steer the running turn",
  "sc.history": "Previous / next prompt",
  "sc.menu": "Command menu",
  "sc.bottom": "Jump to the bottom",
  "sc.shortcuts": "This overlay",

  // Command palette
  "palette.commands": "Commands",
  "palette.sessions": "Sessions",
  "palette.empty": "Nothing matches.",
} as const;

export type Key = keyof typeof en;

const ja: Record<Key, string> = {
  "app.name": "Sakana Code",
  "app.newChat": "新しいチャット",
  "app.openProject": "プロジェクトを開く",
  "app.search": "検索",
  "app.searchPlaceholder": "セッションやコマンドを検索…",
  "app.settings": "設定",
  "app.sidebar": "サイドバーの切り替え",
  "app.shortcuts": "キーボードショートカット",
  "app.unofficial": "Sakana Code のコミュニティ製 GUI · Sakana AI とは無関係です",
  "common.close": "閉じる",
  "app.unofficial.short": "コミュニティ製 GUI · 非公式",
  "common.copy": "コピー",
  "common.cancel": "キャンセル",

  "connect.title": "ランタイムに接続",
  "connect.body": "これはブラウザで動いている Web UI です。ランタイムを起動して URL を貼り付けるか、デスクトップアプリを起動してください。",
  "connect.placeholder": "ws://127.0.0.1:PORT/TOKEN/",
  "connect.button": "接続",
  "connect.howto": "ターミナルで: cargo run -p sakana-runtime",
  "connect.invalid": "ランタイムの URL ではありません。",
  "connect.disconnected": "ランタイムとの接続が切れました。再接続中…",
  "connect.connecting": "接続中…",
  "connect.failed": "その URL のランタイムに接続できませんでした。",
  "connect.connected": "接続済み",
  "connect.url": "ランタイムの URL",

  "signin.title": "Sakana Code にサインイン",
  "signin.body": "Fugu モデルを使うには Sakana AI のアカウントが必要です。API キーは sakana CLI と同じ場所に保存され、サインインが共有されます。",
  "signin.browser": "ブラウザでサインイン",
  "signin.waiting": "ブラウザの操作を待っています…",
  "signin.openConsole": "コンソールのページを開く",
  "signin.byHand": "ブラウザが開かない場合は、このアドレスをブラウザで開くか、コピーしてください。",
  "signin.browserPermission": "Chrome や Edge は、コンソールがこのデバイス上のアプリに接続する前に確認を求めます。求められたら、すぐに「許可」してください。ページは長く待ちません。",
  "signin.notDelivered": "コンソールに「自動送信ができませんでした」と出たら",
  "signin.notDeliveredBody": "ブラウザがコンソールからの接続を許可していないと、鍵は届きません。Chrome または Edge で、下のアドレスからコンソールのサイト設定を開き、「デバイス上のアプリ」(と「ローカル ネットワーク」) を「許可する」にしてから、もう一度サインインしてください。",
  "signin.notDeliveredEitherWay": "そのままでもサインインできます。コンソールのページで鍵をコピーして、ここに貼り付けてください。",
  "signin.pasteInstead": "鍵を貼り付ける",
  "signin.browserNotOpened": "ブラウザを開けませんでした",
  "signin.paste": "API キーを貼り付け",
  "signin.keyPlaceholder": "API キー",
  "signin.save": "キーを保存",
  "signin.getkey": "console.sakana.ai でキーを作成",
  "signin.cancel": "キャンセル",
  "signin.envKey": "このアプリの環境に SAKANA_API_KEY が設定されているため、保存済みのキーは使われません。",
  "signin.failed": "サインインに失敗しました",

  "home.greeting": "Sakana に何をさせますか？",
  "home.hint": "タスクを入力して Enter で開始。",
  "home.pickProject": "プロジェクトフォルダを開く",
  "home.scratch": "臨時チャット: スクラッチワークスペースで実行されます。",
  "home.recent": "最近のプロジェクト",
  "home.noProjects": "プロジェクトはまだありません。フォルダを開くと Sakana がそのファイルを読み書きできます。",

  "sidebar.projects": "プロジェクト",
  "sidebar.chats": "チャット",
  "sidebar.noSessions": "セッションはまだありません",
  "sidebar.rename": "名前を変更",
  "sidebar.delete": "削除",
  "sidebar.fork": "フォーク",
  "sidebar.reveal": "文字起こしを表示",
  "sidebar.removeProject": "一覧から削除",
  "sidebar.untitled": "無題",
  "sidebar.newSession": "新しいセッション",
  "sidebar.collapse": "サイドバーを折りたたむ",

  "session.rename": "セッション名を変更",
  "session.namePlaceholder": "セッション名",
  "session.files": "ワークスペースのファイル",
  "session.more": "その他",
  "session.close": "セッションを閉じる",
  "session.discard": "閉じる",
  "session.copyTranscript": "文字起こしのパスをコピー",
  "session.running": "実行中",
  "session.idle": "待機中",
  "session.closed": "終了",
  "session.reopen": "もう一度開く",
  "session.missing": "このセッションはもう存在しません。",

  "composer.placeholder": "Sakana に何でも頼んでください…",
  "composer.placeholderChat": "Sakana にメッセージ…",
  "composer.send": "送信",
  "composer.stop": "停止",
  "composer.steer": "割り込み指示",
  "composer.queue": "順番待ち",
  "composer.steerHint": "Ctrl+Enter で実行中のターンに割り込み指示",
  "composer.queueHint": "Enter で後続の処理として予約",
  "composer.attach": "ファイルを添付",
  "composer.starting": "セッションを開始しています…",
  "composer.queued": "予約済み · 現在のターンの後に実行",
  "composer.steering": "割り込み中 · 実行中のターンが次に読みます",
  "composer.steerNow": "今すぐ割り込む",
  "composer.queueInstead": "予約に切り替え",
  "composer.clearQueue": "解除",
  "composer.context": "コンテキスト",
  "composer.compact": "圧縮",
  "composer.compactHint": "会話を要約してコンテキストを空ける",
  "composer.noWebSearch": "ウェブ検索オフ",
  "composer.noNetwork": "ネットワーク禁止",
  "composer.retry": "再接続中 ({attempt}/{max})…",
  "composer.retryUnbounded": "再接続中 ({attempt} 回目)…",
  "composer.slashHint": "/ でコマンド",

  "mode.read-only": "読み取り専用",
  "mode.workspace-write": "ワークスペース書込",
  "mode.full-access": "フルアクセス",
  "mode.read-only.desc": "ファイルを調べます。変更はしません。",
  "mode.workspace-write.desc": "プロジェクト内のファイルを読み書きし、サンドボックス内でコマンドを実行します。",
  "mode.full-access.desc": "制限なし: どのファイルにも、どのコマンドにも、マシン全体に届きます。",
  "mode.permission": "権限モード",
  "mode.busy": "権限モードを変える前に、実行中のターンを停止してください。",
  "mode.noSandbox": "このシステムにはカーネルサンドボックスがないため、{mode} ではシェルコマンドが拒否されます。ファイルツールは使えます。コマンドを実行するにはフルアクセスに切り替えてください。",
  "mode.weakSandbox": "{warning}",
  "mode.dangerTitle": "サンドボックスなしで実行しますか？",
  "mode.dangerBody": "フルアクセスでは、Sakana のコマンドはこのマシンのどのファイルにも触れ、ネットワークも制限なく使えます。",
  "mode.dangerConfirm": "フルアクセスにする",

  "model.title": "モデルと推論の強さ",
  "model.effort": "推論の強さ",
  "model.busy": "モデルを切り替える前に、実行中のターンを停止してください。",
  "model.default": "新規セッションの既定",
  "model.context": "コンテキスト {window}",

  "menu.newChat": "新しいチャット",
  "menu.openProject": "プロジェクトを開く…",
  "menu.settings": "設定",
  "menu.shortcuts": "キーボードショートカット",
  "menu.compact": "会話を圧縮",
  "menu.fork": "セッションをフォーク",
  "menu.rename": "セッション名を変更",
  "menu.copy": "最後の返信をコピー",
  "menu.usage": "使用量を表示",
  "menu.toggleFiles": "ファイルパネルの切り替え",

  "tool.shell": "コマンド実行",
  "tool.read": "ファイルを読み取り",
  "tool.read_image": "画像を読み取り",
  "tool.read_skill": "スキルを読み取り",
  "tool.write": "ファイルに書き込み",
  "tool.edit": "ファイルを編集",
  "tool.patch": "パッチを適用",
  "tool.agent_spawn": "サブエージェントを起動",
  "tool.agent_run": "サブエージェントを実行",
  "tool.agent_wait": "サブエージェントを待機",
  "tool.continue": "処理を継続",
  "tool.other": "実行",

  "search.web": "ウェブ検索",
  "search.open": "ページを開く",
  "search.find": "ページ内検索",

  "block.thinking": "思考中",
  "block.thought": "{duration}間思考",
  "block.steered": "割り込み指示",
  "block.compacted": "{before} → {after} トークンに圧縮",
  "block.interrupted": "中断しました",
  "block.retry": "接続が切れました — 以下で返信をやり直します",
  "block.continues": "が続行",
  "block.stopped": "が停止",
  "block.failed": "失敗",
  "block.exitCode": "終了コード {code}",
  "block.running": "実行中",
  "block.details": "詳細",
  "block.hideDetails": "詳細を隠す",
  "block.output": "出力",
  "block.noOutput": "出力なし",
  "block.copy": "コピー",
  "block.copied": "コピーしました",
  "block.command": "コマンド",
  "block.input": "入力",
  "block.images": "{count} 枚の画像",
  "block.error": "エラー",
  "block.usageLimit": "使用量の上限に達しました。{when} にリセットされます。",
  "block.tools": "{count} 件のツール",
  "block.showTools": "{count} 件のツール呼び出しを表示",
  "block.hideTools": "ツール呼び出しを隠す",
  "block.openFile": "{path} を開く",

  "trust.title": "このプロジェクトの指示を信頼しますか？",
  "trust.body": "{project} には AGENTS.md など、Sakana が自動的に読み込む指示やスキルがあります。続ける前に読んでください。エージェントに頼んでいないことを指示している可能性があります。",
  "trust.files": "読み込まれるファイル",
  "trust.accept": "信頼して続行",
  "trust.cancel": "キャンセル",
  "trust.review": "確認する",
  "trust.damaged": "このセッションの文字起こしには解析できない行があります。開き直すと空のコンテキストからやり直しになるため、閉じたままにしました。",

  "settings.title": "設定",
  "settings.general": "一般",
  "settings.account": "アカウント",
  "settings.tools": "ツールとパッケージ",
  "settings.system": "システム",
  "settings.about": "このアプリについて",
  "settings.theme": "テーマ",
  "settings.theme.system": "システム",
  "settings.theme.light": "ライト",
  "settings.theme.dark": "ダーク",
  "settings.language": "言語",
  "settings.enterKey": "Enter でメッセージを送信",
  "settings.enterKey.hint": "オフ: Enter で改行、Ctrl+Enter で送信。",
  "settings.defaultEngine": "既定のエンジン",
  "settings.defaultEngine.hint": "プロジェクト固有の Wasm エンジンがない限り、builtin のままにしてください。",
  "settings.engineBuiltin": "内蔵",
  "settings.engineCustom": "カスタムマニフェスト…",
  "settings.sidebar": "サイドバーを折りたたむ",
  "settings.sidebar.hint": "起動時にサイドバーを折りたたみます。Ctrl+B で展開できます。",
  "settings.signedIn": "サインイン済み",
  "signedIn.via": "{source}",
  "signedIn.env": "環境変数",
  "signedIn.store": "保存済みキー",
  "settings.signOut": "サインアウト",
  "settings.signIn": "サインイン",
  "settings.changeKey": "API キーを変更",
  "settings.usage": "プラン使用量",
  "settings.usage.window": "現在のウィンドウ",
  "settings.usage.week": "今週",
  "settings.usage.balance": "従量課金の残高",
  "settings.usage.resets": "{when} にリセット",
  "settings.usage.unavailable": "このプランでは使用量を表示できません。",
  "settings.usage.refresh": "更新",
  "settings.baseurl": "API エンドポイント",
  "settings.baseurl.hint": "SAKANA_BASE_URL があればそれを、なければプロバイダーの既定値を使います。",
  "settings.sandbox": "サンドボックス",
  "settings.sandbox.off": "無効",
  "settings.sandbox.ok": "シェルコマンドは {backend} によって制限されます。",
  "settings.sandbox.none": "このシステムにはカーネルサンドボックスがなく、読み取り専用とワークスペース書込ではシェルコマンドが拒否されます。フルアクセスでのみ実行できます。",
  "settings.middleware": "ミドルウェアモジュール",
  "settings.middleware.disabled": "SAKANA_MIDDLEWARE によりすべてのミドルウェアが無効です。",
  "settings.middleware.none": "ミドルウェアモジュールはインストールされていません。",
  "settings.paths": "パス",
  "settings.home": "Sakana ホーム",
  "settings.sessions": "セッション索引",
  "settings.scratch": "スクラッチワークスペース",
  "settings.log": "アプリケーションログ",
  "settings.logs": "最近のログ",
  "update.title": "更新",
  "update.check": "更新を確認",
  "update.checking": "確認中…",
  "update.current": "最新のバージョンを使っています。",
  "update.available": "Sakana Code {version} が利用できます。",
  "update.availableBody": "更新には再起動が必要です。",
  "update.install": "更新して再起動",
  "update.downloading": "更新をダウンロードしています…",
  "update.downloadingAt": "更新をダウンロードしています… {percent}%",
  "update.installing": "更新をインストールしています。アプリは自動で再起動します。",
  "update.checkFailed": "更新を確認できませんでした。",
  "update.failed": "更新できませんでした。",
  "update.unsupported": "この環境では自動更新できません。リリースページから新しいバージョンを入手してください。",
  "update.releasePage": "リリースページ",
  "update.running": "セッションのターンが実行中です。更新すると中止します。書き込み済みの内容は残ります。",
  "settings.versions": "バージョン",
  "settings.about.body": "Sakana Code の非公式・オープンソースのデスクトップ GUI です。sakana CLI と同じ sakanacode-core を動かし、セッション・スキル・サンドボックスも共有します。",
  "settings.about.upstream": "上游: SakanaAI/SakanaCode (Apache-2.0)",
  "settings.about.windows": "Windows ではコアにカーネルサンドボックスがまだなく、シェルコマンドはフルアクセスでのみ実行できます。ファイルツールはどのモードでも制限されます。",

  "confirm.delete.title": "このセッションを削除しますか？",
  "confirm.delete.body": "「{name}」とその文字起こしが削除されます。元に戻せません。",
  "confirm.delete.ok": "削除",
  "confirm.cancel": "キャンセル",
  "confirm.ok": "OK",

  "quit.title": "Sakana Code を終了しますか？",
  "quit.body": "ターンが実行中です。終了すると停止します。セッションにはここまでの内容が残ります。",
  "quit.confirm": "終了",
  "quit.cancel": "キャンセル",

  "toast.done": "完了",
  "toast.doneBody": "{title} · {duration}",
  "toast.failed": "失敗",
  "toast.needsAttention": "確認が必要です",
  "toast.forked": "新しいセッションにフォークしました",
  "toast.copied": "クリップボードにコピーしました",
  "toast.deleted": "セッションを削除しました",
  "toast.rename": "名前を変更",
  "toast.compacting": "圧縮しています…",
  "toast.nothingToCompact": "まだ圧縮するものがありません。",
  "toast.noReply": "コピーできる返信はまだありません。",
  "toast.modelChanged": "モデルを {model} にしました",
  "toast.engineInvalid": "そのエンジンを読み込めませんでした。",
  "toast.sessionBusy": "ターンが実行中です。先に停止してください。",
  "toast.started": "{project} でセッションを開始しました",
  "toast.open": "開く",
  "toast.opened": "{name} を開きました",
  "toast.signedIn": "サインインしました",
  "toast.noScratch": "ランタイムがスクラッチワークスペースを報告しませんでした。",
  "toast.openFailed": "そのフォルダを開けませんでした。",
  "toast.openSessionFailed": "セッションを開けませんでした。",
  "toast.sendFailed": "メッセージを送信できませんでした。",
  "toast.compactFailed": "会話を圧縮できませんでした。",
  "toast.queueFailed": "キューを変更できませんでした。",
  "toast.reconfigureFailed": "セッションの設定を変更できませんでした。",
  "toast.forkFailed": "セッションをフォークできませんでした。",
  "toast.renameFailed": "セッション名を変更できませんでした。",
  "toast.deleteFailed": "セッションを削除できませんでした。",
  "toast.signOutFailed": "サインアウトできませんでした。",
  "toast.removeProjectFailed": "プロジェクトを一覧から削除できませんでした。",
  "toast.trustFailed": "信頼の決定を保存できませんでした。",

  "files.title": "ファイル",
  "files.empty": "プロジェクトを開くとファイルを閲覧できます。",
  "files.close": "閉じる",
  "files.binary": "バイナリファイル · {size}",
  "files.tooLarge": "大きいため先頭のみ表示",
  "files.unreadable": "ファイルを読み込めませんでした",
  "files.loading": "読み込み中…",
  "image.zoom": "画像を拡大して表示",
  "image.close": "画像を閉じる",

  "time.now": "たった今",
  "time.minutesAgo": "{n} 分",
  "time.hoursAgo": "{n} 時間",
  "time.daysAgo": "{n} 日",
  "time.date": "{month}/{day}",
  "time.seconds": "{n} 秒",
  "time.inDays": "{n} 日",
  "time.inHours": "{n} 時間",

  "slash.help": "キーボードショートカットを表示",
  "slash.compact": "会話を圧縮",
  "slash.model": "モデルと推論の強さを選ぶ",
  "slash.effort": "推論の強さを設定",
  "slash.rename": "このセッションの名前を変更",
  "slash.fork": "このセッションをフォーク",
  "slash.copy": "最後の返信をコピー",
  "slash.usage": "プラン使用量を表示",
  "slash.new": "新しいチャットを開始",
  "slash.clear": "このプロジェクトで新しいセッションを開始",
  "slash.commands": "コマンド",
  "slash.noMatch": "一致するコマンドはありません",

  "shortcuts.title": "キーボードショートカット",
  "shortcuts.global": "全体",
  "shortcuts.composer": "入力欄",
  "shortcuts.transcript": "会話",
  "sc.newChat": "新しいチャット",
  "sc.openProject": "プロジェクトを開く・追加",
  "sc.search": "セッションとコマンドを検索",
  "sc.settings": "設定を開く",
  "sc.sidebar": "サイドバーの切り替え",
  "sc.back": "戻る",
  "sc.forward": "進む",
  "sc.prevSession": "前のセッション",
  "sc.nextSession": "次のセッション",
  "sc.stop": "実行中のターンを停止",
  "sc.send": "送信",
  "sc.newline": "改行",
  "sc.steer": "実行中のターンに割り込む",
  "sc.history": "前・次のプロンプト",
  "sc.menu": "コマンドメニュー",
  "sc.bottom": "一番下へ",
  "sc.shortcuts": "この一覧",

  // コマンドパレット
  "palette.commands": "コマンド",
  "palette.sessions": "セッション",
  "palette.empty": "一致するものはありません。",
};

/** The language the system is in, when it is one this UI speaks. */
export function detectLang(): Lang {
  const spoken = typeof navigator === "undefined" ? "" : navigator.language;
  return spoken.toLowerCase().startsWith("ja") ? "ja" : "en";
}

let current: Lang = detectLang();

export function getLang(): Lang {
  return current;
}

export function setLang(lang: Lang): void {
  current = lang;
}

/** The UI string for `key` in the current language, with `{vars}` filled in. */
export function t(key: Key, vars?: Record<string, string | number>): string {
  const template = current === "ja" ? (ja[key] ?? en[key]) : en[key];
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in vars ? String(vars[name]) : match,
  );
}

/** `ms` as a short human duration. */
export function formatDuration(ms: number): string {
  if (ms < 1000) return t("time.seconds", { n: (ms / 1000).toFixed(1) });
  if (ms < 60_000) return t("time.seconds", { n: Math.round(ms / 1000) });
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** `ms` as a compact size. */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** A large count with thousands separated the way the language writes it. */
export function formatCount(n: number): string {
  return n.toLocaleString(current === "ja" ? "ja-JP" : "en-US");
}

/** A token count, compact: 1.2M, 850K. */
export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}K`;
  return String(n);
}

/** A timestamp as a sidebar-friendly relative label. */
export function relativeTime(ms: number, now = Date.now()): string {
  const diff = Math.max(0, now - ms);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return t("time.now");
  if (minutes < 60) return t("time.minutesAgo", { n: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("time.hoursAgo", { n: hours });
  const days = Math.floor(hours / 24);
  if (days < 7) return t("time.daysAgo", { n: days });
  const date = new Date(ms);
  return t("time.date", { month: date.getMonth() + 1, day: date.getDate() });
}

/** When a future timestamp arrives, relative to now. */
export function untilTime(iso: string, now = Date.now()): string {
  const diff = new Date(iso).getTime() - now;
  if (!Number.isFinite(diff) || diff <= 0) return t("time.now");
  const hours = Math.floor(diff / 3_600_000);
  if (hours < 1) return t("time.minutesAgo", { n: Math.max(1, Math.floor(diff / 60_000)) });
  if (hours < 48) return t("time.inHours", { n: hours });
  return t("time.inDays", { n: Math.floor(hours / 24) });
}

/** An ISO timestamp in the locale's short form. */
export function formatTime(iso: string): string {
  return new Date(iso).toLocaleString(current === "ja" ? "ja-JP" : "en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** The last path component, for display. */
export function basename(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts.at(-1) || path;
}
