//! The desktop shell: a Tauri window over the same runtime that the
//! standalone `sakana-runtime` serves over WebSocket.
//!
//! The runtime is in-process — every session is a real core `Conversation`
//! — and the frontend reaches it through two commands: [`runtime_rpc`]
//! carries one request and answers with the runtime's JSON envelope, and
//! [`runtime_subscribe`] hands over a channel down which every notification
//! flows. That is the whole bridge; the UI does the rest.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use sakana_runtime::protocol::{Notification, RpcRequest};
use sakana_runtime::rpc::{EventSink, Runtime, Subscription, CORE_VERSION, VERSION};
use sakana_runtime::sessions::SessionStatus;
use sakana_runtime::RpcError;
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, RunEvent, State, Window, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_notification::NotificationExt;

/// How long running turns get to come to a stop when the app quits.
const SHUTDOWN_GRACE: Duration = Duration::from_secs(8);

/// The runtime, and what keeps the frontend's subscriptions alive.
struct Shell {
    runtime: Arc<Runtime>,
    subscriptions: Mutex<Vec<Subscription>>,
}

/// What the quit confirmation says; the frontend sets it in the UI's language.
#[derive(Clone, Deserialize)]
struct QuitPrompt {
    title: String,
    body: String,
    confirm: String,
    cancel: String,
}

impl Default for QuitPrompt {
    fn default() -> Self {
        Self {
            title: "Quit Sakana Code?".to_owned(),
            body: "A turn is still running. Quitting stops it; the session keeps what it has written so far.".to_owned(),
            confirm: "Quit".to_owned(),
            cancel: "Cancel".to_owned(),
        }
    }
}

/// Set once the user has agreed to quit with a turn still running.
#[derive(Default)]
struct QuitApproved(AtomicBool);

/// One runtime request, as the JSON text the frontend wrote; the answer is
/// the runtime's envelope, as JSON text.
#[tauri::command]
async fn runtime_rpc(shell: State<'_, Shell>, request: String) -> Result<String, String> {
    let request: RpcRequest = match serde_json::from_str(&request) {
        Ok(request) => request,
        Err(error) => {
            let error = RpcError::new(
                "invalid_request",
                format!("the request will not parse: {error}"),
            );
            return Ok(json!({ "id": Value::Null, "ok": false, "error": error }).to_string());
        }
    };
    Ok(shell.runtime.dispatch(request).await.to_string())
}

/// Send every notification from now on down `channel`.
#[tauri::command]
fn runtime_subscribe(shell: State<'_, Shell>, channel: tauri::ipc::Channel<Value>) {
    let sink: EventSink = Arc::new(move |notification: &Notification| {
        // Sending only queues the message; a window that is gone drops it.
        if let Ok(value) = serde_json::to_value(notification) {
            let _ = channel.send(value);
        }
    });
    let subscription = shell.runtime.subscribe(sink);
    shell
        .subscriptions
        .lock()
        .expect("subscriptions poisoned")
        .push(subscription);
}

/// A system notification, for when the window is not in front.
#[tauri::command]
fn notify(app: AppHandle, title: String, body: Option<String>) -> Result<(), String> {
    let mut builder = app.notification().builder().title(title);
    if let Some(body) = body.filter(|body| !body.is_empty()) {
        builder = builder.body(body);
    }
    builder.show().map_err(|error| error.to_string())
}

/// Give the quit confirmation its words, in the UI's language.
#[tauri::command]
fn set_quit_prompt(app: AppHandle, prompt: QuitPrompt) {
    *app.state::<Mutex<QuitPrompt>>()
        .lock()
        .expect("quit prompt poisoned") = prompt;
}

/// How this copy can take an update, which decides what the UI offers:
/// `installer` on Windows; `appimage`, `deb` or `rpm` on Linux, as it was
/// installed; `none` where the releases carry nothing to put in its place.
#[tauri::command]
fn update_kind() -> &'static str {
    use tauri::utils::config::BundleType;
    use tauri::utils::platform::bundle_type;
    match std::env::consts::OS {
        "windows" => "installer",
        "linux" => match bundle_type() {
            Some(BundleType::Deb) => "deb",
            Some(BundleType::Rpm) => "rpm",
            Some(BundleType::AppImage) => "appimage",
            _ => "none",
        },
        _ => "none",
    }
}

/// Stop every conversation, as quitting does, before an update replaces the
/// app under it. An update waits on nothing less.
#[tauri::command]
async fn prepare_update(shell: State<'_, Shell>) -> Result<(), String> {
    let _ = tokio::time::timeout(SHUTDOWN_GRACE, Arc::clone(&shell.runtime).shutdown()).await;
    Ok(())
}

/// Whether any open session is in the middle of a turn.
fn a_turn_is_running(runtime: &Runtime) -> bool {
    runtime
        .sessions()
        .open_handles()
        .iter()
        .any(|handle| handle.is_alive() && handle.status() == SessionStatus::Running)
}

/// The exit path: stop every conversation, but never hang on one.
fn stop_everything(runtime: Arc<Runtime>) {
    tauri::async_runtime::block_on(async move {
        let _ = tokio::time::timeout(SHUTDOWN_GRACE, runtime.shutdown()).await;
    });
}

/// Ask before quitting with a turn still running.
fn confirm_close(window: &Window) {
    let prompt = window
        .state::<Mutex<QuitPrompt>>()
        .lock()
        .expect("quit prompt poisoned")
        .clone();
    let to_close = window.clone();
    window
        .dialog()
        .message(prompt.body)
        .title(prompt.title)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
            prompt.confirm,
            prompt.cancel,
        ))
        .show(move |quit| {
            if quit {
                to_close
                    .state::<QuitApproved>()
                    .0
                    .store(true, Ordering::SeqCst);
                let _ = to_close.close();
            }
        });
}

pub fn run() {
    // First: on Linux the sandbox may have started this run to become a command.
    if let Err(error) = sakana_runtime::sakanacode_core::sandbox::enter() {
        eprintln!("sakana-code-gui: cannot enter the sandbox: {error}");
        std::process::exit(1);
    }
    let log = sakana_runtime::logging::init();

    // Before there is a window to ask. The webview may call a command the
    // moment it loads, which can be sooner than `setup` runs; a state that
    // is not managed yet turns the first call away. `Runtime::new` needs a
    // tokio runtime, and gets the one Tauri will run the commands on.
    let runtime = tauri::async_runtime::block_on(Runtime::new(log));
    log::info!(
        "sakana-code-gui {VERSION} started (sakanacode-core {CORE_VERSION}, {})",
        std::env::consts::OS
    );

    let builder = tauri::Builder::default()
        .manage(Shell {
            runtime,
            subscriptions: Mutex::new(Vec::new()),
        })
        .manage(Mutex::new(QuitPrompt::default()))
        .manage(QuitApproved::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .invoke_handler(tauri::generate_handler![
            runtime_rpc,
            runtime_subscribe,
            notify,
            set_quit_prompt,
            update_kind,
            prepare_update
        ])
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let approved = window.state::<QuitApproved>().0.load(Ordering::SeqCst);
                let shell = window.state::<Shell>();
                if !approved && a_turn_is_running(&shell.runtime) {
                    api.prevent_close();
                    confirm_close(window);
                }
            }
        });

    #[cfg(not(target_os = "macos"))]
    // No menu bar on Windows and Linux: the webview has the editing
    // shortcuts built in, and the bar is only in the way.
    let builder = builder.setup(|app| {
        if let Some(window) = app.webview_windows().get("main") {
            let _ = window.remove_menu();
        }
        Ok(())
    });

    #[cfg(target_os = "macos")]
    // The standard menu, which is where macOS keeps copy, paste, and the
    // Quit item.
    let builder = builder.menu(|handle| Ok(tauri::menu::Menu::default(handle)?));

    let app = builder
        .build(tauri::generate_context!())
        .unwrap_or_else(|error| {
            eprintln!("sakana-code-gui: cannot start: {error}");
            std::process::exit(1);
        });

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            if let Some(shell) = handle.try_state::<Shell>() {
                stop_everything(Arc::clone(&shell.runtime));
            }
        }
    });
}
