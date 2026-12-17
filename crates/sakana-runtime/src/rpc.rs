//! The runtime: every method the frontend can call, over any transport.
//!
//! [`Runtime::handle`] is the whole surface — a method name and JSON
//! parameters in, JSON or an [`RpcError`] out — and [`Runtime::subscribe`]
//! hands out the notifications it pushes. A Tauri channel and the standalone
//! WebSocket server are both thin adapters over these two.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use crate::auth::{self, Auth};
use crate::config::SessionConfig;
use crate::error::{codes, RpcError};
use crate::fs;
use crate::logging::LogBuffer;
use crate::models::Models;
use crate::projects;
use crate::protocol::{methods, Notification, RpcRequest};
use crate::sessions::Sessions;
use crate::settings::Settings;
use crate::system;
use sakanacode_core::protocol::{Attachment, Op};
use sakanacode_core::session::client::UserInputOptions;
use sakanacode_core::session::store::SessionStore;
use serde::{de::DeserializeOwned, Deserialize};
use serde_json::{json, Value};
use tokio::sync::broadcast;

/// The version of `sakanacode-core` this runtime is built against.
pub const CORE_VERSION: &str = "0.2.1";

/// This runtime's version.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// Receives the runtime's notifications until its [`Subscription`] drops.
pub type EventSink = Arc<dyn Fn(&Notification) + Send + Sync>;

/// A live subscription; dropping it stops the notifications.
pub struct Subscription {
    id: u64,
    sinks: Arc<Mutex<Vec<(u64, EventSink)>>>,
}

impl Drop for Subscription {
    fn drop(&mut self) {
        self.sinks
            .lock()
            .expect("event sinks poisoned")
            .retain(|(id, _)| *id != self.id);
    }
}

/// The runtime behind a frontend.
pub struct Runtime {
    sessions: Arc<Sessions>,
    auth: Arc<Auth>,
    models: Arc<Models>,
    settings: tokio::sync::Mutex<Settings>,
    events: broadcast::Sender<Notification>,
    sinks: Arc<Mutex<Vec<(u64, EventSink)>>>,
    next_sink: AtomicU64,
    log: LogBuffer,
    store_path: Option<PathBuf>,
}

impl Runtime {
    /// Start the runtime: open the session index, install the event fan-out.
    ///
    /// Must be called inside a tokio runtime.
    pub async fn new(log: LogBuffer) -> Arc<Self> {
        let (events, mut forwarded) = broadcast::channel::<Notification>(16 * 1024);
        let (store, store_path) = open_store();
        let sessions = Arc::new(Sessions::new(Arc::clone(&store), events.clone()));
        let sinks: Arc<Mutex<Vec<(u64, EventSink)>>> = Arc::new(Mutex::new(Vec::new()));
        let weak_sinks = Arc::downgrade(&sinks);
        // One task drains the core's notifications; every subscriber's sink
        // is called in order, so no session's events are reordered.
        tokio::spawn(async move {
            loop {
                match forwarded.recv().await {
                    Ok(notification) => {
                        let Some(sinks) = weak_sinks.upgrade() else {
                            break;
                        };
                        let sinks = sinks.lock().expect("event sinks poisoned").clone();
                        for (_, sink) in sinks {
                            sink(&notification);
                        }
                    }
                    // A slow moment is not a reason to lose what follows.
                    Err(broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(broadcast::error::RecvError::Closed) => break,
                }
            }
        });
        Arc::new(Self {
            sessions,
            auth: Arc::new(Auth::default()),
            models: Arc::new(Models::default()),
            settings: tokio::sync::Mutex::new(Settings::load()),
            events,
            sinks,
            next_sink: AtomicU64::new(1),
            log,
            store_path,
        })
    }

    /// The session index, for the Tauri shell's own use.
    pub fn store(&self) -> &Arc<SessionStore> {
        self.sessions.store()
    }

    /// The session registry, for the Tauri shell's own use.
    pub fn sessions(&self) -> &Arc<Sessions> {
        &self.sessions
    }

    /// Receive every notification from now on, until the subscription drops.
    pub fn subscribe(&self, sink: EventSink) -> Subscription {
        let id = self.next_sink.fetch_add(1, Ordering::Relaxed);
        self.sinks
            .lock()
            .expect("event sinks poisoned")
            .push((id, sink));
        Subscription {
            id,
            sinks: Arc::clone(&self.sinks),
        }
    }

    /// The log lines kept in memory.
    pub fn log(&self) -> &LogBuffer {
        &self.log
    }

    /// Run one request and shape its response envelope.
    pub async fn dispatch(&self, request: RpcRequest) -> Value {
        let method = request.method.clone();
        match self.handle(&request).await {
            Ok(result) => json!({ "id": request.id, "ok": true, "result": result }),
            Err(error) => {
                if error.code != codes::INVALID_PARAMS && error.code != codes::SESSION_BUSY {
                    log::warn!("{method} failed: {error}");
                }
                json!({ "id": request.id, "ok": false, "error": error })
            }
        }
    }

    /// Run one request's method.
    pub async fn handle(&self, request: &RpcRequest) -> Result<Value, RpcError> {
        let params = &request.params;
        match request.method.as_str() {
            // App
            "app.info" => self.app_info().await,
            "app.logs" => {
                #[derive(Deserialize)]
                struct P {
                    #[serde(default = "default_log_lines")]
                    lines: usize,
                }
                let p: P = parse(params)?;
                Ok(json!({ "lines": self.log.tail(p.lines), "path": crate::logging::log_path() }))
            }
            "app.open_external" => {
                #[derive(Deserialize)]
                struct P {
                    url: String,
                }
                let p: P = parse(params)?;
                open_external(&p.url)
            }
            "app.reveal_path" => {
                #[derive(Deserialize)]
                struct P {
                    path: String,
                }
                let p: P = parse(params)?;
                reveal(Path::new(&p.path))
            }
            "system.status" => self.system_status().await,

            // Settings
            "settings.get" => {
                let settings = self.settings.lock().await;
                Ok(Value::Object(settings.get().clone()))
            }
            "settings.set" => {
                #[derive(Deserialize)]
                struct P {
                    patch: Value,
                }
                let p: P = parse(params)?;
                let mut settings = self.settings.lock().await;
                let merged = settings.merge_patch(&p.patch)?.clone();
                Ok(Value::Object(merged))
            }

            // Auth
            "auth.status" => Ok(to_value(auth::status())?),
            "auth.login.start" => self.auth.start_browser_login().await,
            "auth.login.wait" => {
                #[derive(Deserialize)]
                struct P {
                    login_id: u64,
                }
                let p: P = parse(params)?;
                self.auth.wait_browser_login(p.login_id).await
            }
            "auth.login.cancel" => {
                self.auth.cancel();
                Ok(Value::Null)
            }
            "auth.set_api_key" => {
                #[derive(Deserialize)]
                struct P {
                    api_key: String,
                }
                let p: P = parse(params)?;
                let status = self.auth.set_api_key(&p.api_key).await?;
                self.notify(methods::AUTH_CHANGED, to_value(&status)?)?;
                Ok(to_value(status)?)
            }
            "auth.logout" => {
                let status = auth::logout()?;
                self.notify(methods::AUTH_CHANGED, to_value(&status)?)?;
                Ok(to_value(status)?)
            }
            "auth.usage" => auth::usage().await,

            // Models
            "models.list" => {
                #[derive(Deserialize)]
                struct P {
                    #[serde(default)]
                    refresh: bool,
                }
                let p: P = parse(params)?;
                let list = if p.refresh {
                    self.models.refresh().await
                } else {
                    self.models.list()
                };
                self.notify(methods::MODELS_CHANGED, to_value(&list)?)?;
                Ok(to_value(list)?)
            }
            "models.save_pick" => {
                #[derive(Deserialize)]
                struct P {
                    model: String,
                    effort: Option<String>,
                }
                let p: P = parse(params)?;
                self.models.save_pick(&p.model, p.effort.as_deref())?;
                Ok(Value::Null)
            }

            // Projects
            "project.list" => {
                let settings = self.settings.lock().await.clone();
                Ok(to_value(projects::list(&settings).await)?)
            }
            "project.add" => {
                #[derive(Deserialize)]
                struct P {
                    path: String,
                }
                let p: P = parse(params)?;
                let mut settings = self.settings.lock().await;
                let info = projects::add(&mut settings, Path::new(&p.path)).await?;
                Ok(to_value(info)?)
            }
            "project.inspect" => {
                #[derive(Deserialize)]
                struct P {
                    path: String,
                }
                let p: P = parse(params)?;
                let settings = self.settings.lock().await.clone();
                Ok(to_value(
                    projects::look_at(&settings, Path::new(&p.path)).await?,
                )?)
            }
            "project.remove" => {
                #[derive(Deserialize)]
                struct P {
                    path: String,
                }
                let p: P = parse(params)?;
                let mut settings = self.settings.lock().await;
                projects::remove(&mut settings, Path::new(&p.path))?;
                Ok(Value::Null)
            }
            "project.trust" => {
                #[derive(Deserialize)]
                struct P {
                    signature: String,
                }
                let p: P = parse(params)?;
                sakanacode_core::session::trust_signature(&p.signature)?;
                Ok(Value::Null)
            }

            // Files
            "fs.list_dir" => {
                #[derive(Deserialize)]
                struct P {
                    path: String,
                }
                let p: P = parse(params)?;
                let settings = self.settings.lock().await.clone();
                Ok(to_value(fs::list_dir(Path::new(&p.path), &settings)?)?)
            }
            "fs.read_file" => {
                #[derive(Deserialize)]
                struct P {
                    path: String,
                }
                let p: P = parse(params)?;
                let settings = self.settings.lock().await.clone();
                Ok(to_value(fs::read_file(Path::new(&p.path), &settings)?)?)
            }
            "fs.preview_attachment" => {
                #[derive(Deserialize)]
                struct P {
                    path: String,
                }
                let p: P = parse(params)?;
                fs::preview_attachment(Path::new(&p.path))
            }

            // Sessions
            "session.list" => {
                #[derive(Deserialize)]
                struct P {
                    #[serde(default)]
                    project: Option<String>,
                }
                let p: P = parse(params)?;
                Ok(to_value(
                    self.sessions.list(p.project.as_deref().map(Path::new))?,
                )?)
            }
            "session.open" => {
                #[derive(Deserialize)]
                struct P {
                    project: String,
                    #[serde(default)]
                    session_id: Option<String>,
                    #[serde(default)]
                    config: SessionConfig,
                }
                let p: P = parse(params)?;
                let opened = self
                    .sessions
                    .open(Path::new(&p.project), p.session_id.as_deref(), &p.config)
                    .await?;
                Ok(to_value(opened)?)
            }
            "session.reconfigure" => {
                #[derive(Deserialize)]
                struct P {
                    session_id: String,
                    config: SessionConfig,
                }
                let p: P = parse(params)?;
                let info = self.sessions.reconfigure(&p.session_id, &p.config).await?;
                Ok(to_value(info)?)
            }
            "session.submit" => {
                #[derive(Deserialize)]
                struct P {
                    session_id: String,
                    text: String,
                    /// Files to attach, by absolute path; kept with the session.
                    #[serde(default)]
                    attachments: Vec<String>,
                    /// The frontend's id for this message, to follow its queue state.
                    #[serde(default)]
                    client_message_id: Option<String>,
                    /// Steer the running turn with this input instead of only
                    /// queueing it behind the work in line.
                    #[serde(default)]
                    steer: bool,
                    /// The input is an extension command, for middleware.
                    #[serde(default)]
                    is_cmd: bool,
                }
                let p: P = parse(params)?;
                self.submit(
                    &p.session_id,
                    &p.text,
                    p.attachments,
                    p.client_message_id,
                    p.steer,
                    p.is_cmd,
                )
                .await
            }
            "session.interrupt" => {
                let p: SessionOnly = parse(params)?;
                self.sessions.submit(&p.session_id, Op::Interrupt).await?;
                Ok(Value::Null)
            }
            "session.compact" => {
                let p: SessionOnly = parse(params)?;
                self.sessions.submit(&p.session_id, Op::Compact).await?;
                Ok(Value::Null)
            }
            "session.run_queue" => {
                let p: SessionOnly = parse(params)?;
                self.sessions.submit(&p.session_id, Op::RunQueue).await?;
                Ok(Value::Null)
            }
            "session.steer" => {
                let p: SteerParams = parse(params)?;
                self.sessions
                    .submit(
                        &p.session_id,
                        Op::StartSteering {
                            client_message_id: p.client_message_id,
                        },
                    )
                    .await?;
                Ok(Value::Null)
            }
            "session.unsteer" => {
                let p: SteerParams = parse(params)?;
                self.sessions
                    .submit(
                        &p.session_id,
                        Op::StopSteering {
                            client_message_id: p.client_message_id,
                        },
                    )
                    .await?;
                Ok(Value::Null)
            }
            "session.fork" => {
                let p: SessionOnly = parse(params)?;
                let id = self.sessions.fork(&p.session_id)?;
                Ok(json!({ "session_id": id }))
            }
            "session.rename" => {
                #[derive(Deserialize)]
                struct P {
                    session_id: String,
                    name: String,
                }
                let p: P = parse(params)?;
                self.sessions.rename(&p.session_id, p.name.trim())?;
                Ok(Value::Null)
            }
            "session.delete" => {
                let p: SessionOnly = parse(params)?;
                self.sessions.delete(&p.session_id).await?;
                Ok(Value::Null)
            }
            "session.close" => {
                let p: SessionOnly = parse(params)?;
                self.sessions.close(&p.session_id).await?;
                Ok(Value::Null)
            }
            "session.attachment" => {
                #[derive(Deserialize)]
                struct P {
                    session_id: String,
                    /// The kept attachment's path, as the message carries it.
                    path: String,
                }
                let p: P = parse(params)?;
                self.attachment(&p.session_id, &p.path)
            }

            other => Err(RpcError::new(
                codes::METHOD_NOT_FOUND,
                format!("no method {other}"),
            )),
        }
    }

    async fn app_info(&self) -> Result<Value, RpcError> {
        Ok(json!({
            "name": "sakana-code-gui",
            "version": VERSION,
            "core_version": CORE_VERSION,
            "platform": std::env::consts::OS,
            "arch": std::env::consts::ARCH,
            "sakana_home": sakanacode_core::project_config::global_config_dir()
                .map(|dir| dir.display().to_string()),
            "session_store": self.store_path.as_ref().map(|path| path.display().to_string()),
            "scratch_workspace": crate::settings::scratch_workspace()
                .ok()
                .map(|dir| dir.display().to_string()),
        }))
    }

    /// The environment report, probed in the scratch workspace.
    async fn system_status(&self) -> Result<Value, RpcError> {
        let probe_dir =
            crate::settings::scratch_workspace().unwrap_or_else(|_| std::env::temp_dir());
        let status = system::status(self.store_path.clone(), &probe_dir).await;
        to_value(status)
    }

    #[allow(clippy::too_many_arguments)]
    async fn submit(
        &self,
        session_id: &str,
        text: &str,
        attachments: Vec<String>,
        client_message_id: Option<String>,
        steer: bool,
        is_cmd: bool,
    ) -> Result<Value, RpcError> {
        if text.trim().is_empty() && attachments.is_empty() {
            return Err(RpcError::invalid_params(
                "session.submit needs text or attachments",
            ));
        }
        let handle = self
            .sessions
            .get(session_id)
            .ok_or_else(|| RpcError::not_found(session_id))?;
        let cwd = PathBuf::from(handle.info().project);
        // Files are kept with the session before the message goes out, so the
        // transcript can name them.
        let kept = if attachments.is_empty() {
            Vec::new()
        } else {
            let mut inspected = Vec::with_capacity(attachments.len());
            for path in &attachments {
                inspected.push(sakanacode_core::attachments::inspect(Path::new(path))?);
            }
            sakanacode_core::attachments::keep(&cwd, session_id, inspected)?
        };
        // Unique across launches: the core keeps accepted ids through a resume
        // and silently drops a repeat.
        let client_message_id = client_message_id
            .filter(|id| !id.trim().is_empty())
            .unwrap_or_else(|| format!("gui-{}", sakanacode_core::transcript::new_session_id()));
        let submission = handle
            .user_input(
                text,
                UserInputOptions {
                    attachments: kept,
                    client_message_id: client_message_id.clone(),
                    try_steering: steer,
                    is_cmd,
                },
            )
            .await?;
        Ok(json!({ "submission_id": submission, "client_message_id": client_message_id }))
    }

    /// A kept attachment as a data URL, for showing an image from history.
    fn attachment(&self, session_id: &str, path: &str) -> Result<Value, RpcError> {
        let handle = self
            .sessions
            .get(session_id)
            .ok_or_else(|| RpcError::not_found(session_id))?;
        let cwd = PathBuf::from(handle.info().project);
        let name = Path::new(path)
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default();
        let attachment = Attachment {
            name,
            mime: String::new(),
            size: 0,
            sha256: String::new(),
            path: Some(path.to_owned()),
            data_url: String::new(),
        };
        let resolved = sakanacode_core::attachments::resolve(&cwd, session_id, &attachment)
            .ok_or_else(|| RpcError::invalid_path(path, "not a file kept with this session"))?;
        fs::image_data_url(&resolved)
    }

    /// End every open conversation (the app is quitting).
    pub async fn shutdown(&self) {
        self.sessions.shutdown_all().await;
    }

    fn notify(&self, method: &'static str, params: Value) -> Result<(), RpcError> {
        let _ = self.events.send(Notification::new(method, params));
        Ok(())
    }
}

/// `session_id` alone.
#[derive(Deserialize)]
struct SessionOnly {
    session_id: String,
}

/// `session_id` and a message's `client_message_id`.
#[derive(Deserialize)]
struct SteerParams {
    session_id: String,
    client_message_id: String,
}

fn default_log_lines() -> usize {
    200
}

fn parse<T: DeserializeOwned>(params: &Value) -> Result<T, RpcError> {
    serde_json::from_value(params.clone()).map_err(RpcError::invalid_params)
}

fn to_value<T: serde::Serialize>(value: T) -> Result<Value, RpcError> {
    serde_json::to_value(value).map_err(Into::into)
}

/// The shared session index, or an in-memory one that keeps nothing: a store
/// that will not open must not stop the app.
fn open_store() -> (Arc<SessionStore>, Option<PathBuf>) {
    let Some(path) = SessionStore::default_path() else {
        log::warn!("session index unavailable: no home folder for $SAKANA_HOME");
        return (Arc::new(SessionStore::in_memory()), None);
    };
    match SessionStore::open(&path) {
        Ok(store) => (Arc::new(store), Some(path)),
        Err(error) => {
            log::warn!(
                "session index unavailable: {error:#}; this run is not kept in the session list"
            );
            (Arc::new(SessionStore::in_memory()), None)
        }
    }
}

/// Open a web page in the system browser; only `http(s)` URLs.
fn open_external(url: &str) -> Result<Value, RpcError> {
    let parsed = url::Url::parse(url).map_err(|_| RpcError::invalid_params("url is not a URL"))?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(RpcError::invalid_params("only http and https URLs open"));
    }
    open::that_detached(url)?;
    Ok(Value::Null)
}

/// Show a file or folder in the system's file manager.
fn reveal(path: &Path) -> Result<Value, RpcError> {
    if !path.exists() {
        return Err(RpcError::invalid_path(path.display(), "does not exist"));
    }
    let mut command = std::process::Command::new(
        // Detached: the file manager outlives this call on every platform.
        reveal_program(),
    );
    match std::env::consts::OS {
        "macos" => {
            command.args(["-R"]).arg(path);
        }
        "windows" => {
            let select = path.display().to_string();
            command.arg("/select,").arg(select);
        }
        _ => {
            // No universal "select" on the free desktops: open the folder.
            command.arg(if path.is_dir() {
                path
            } else {
                path.parent().unwrap_or(path)
            });
        }
    }
    command
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()?;
    Ok(Value::Null)
}

fn reveal_program() -> &'static str {
    match std::env::consts::OS {
        "macos" => "open",
        "windows" => "explorer",
        _ => "xdg-open",
    }
}
