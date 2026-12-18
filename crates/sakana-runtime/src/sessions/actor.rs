//! One open conversation: the actor task that owns it, and the handle every
//! other part of the runtime talks to.
//!
//! The core hands out a [`Conversation`] whose events must be drained
//! continuously and whose ops go through a clonable submitter. This module
//! keeps each conversation in one task that drains it, forwards every event
//! to the bridge, and performs the two mutations that need the conversation
//! itself — re-binding it under new settings, and shutting it down — so
//! nothing else ever holds it.

use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use sakanacode_core::protocol::{Event, EventMsg, Op};
use sakanacode_core::session::client::{Conversation, UserInputOptions};
use sakanacode_core::session::store::SessionStore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::{broadcast, mpsc, oneshot};

use crate::config::{self, ResolvedConfig, SessionConfig};
use crate::error::{codes, RpcError};
use crate::protocol::{methods, Notification};

use super::snapshot;

/// What an open conversation is doing.
///
/// There is no "starting": a conversation that exists is live, so it is
/// idle from the first moment — and the status a frontend receives with an
/// open session is already the truth, whatever raced it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SessionStatus {
    /// No turn in flight.
    Idle,
    /// A turn, a compaction, or a module's continuation is in flight.
    Running,
}

/// An open conversation as the frontend sees it.
#[derive(Debug, Clone, Serialize)]
pub struct SessionInfo {
    pub id: String,
    /// The workspace, absolute.
    pub project: String,
    pub status: SessionStatus,
    /// The settings the conversation is bound with right now.
    pub config: ResolvedConfig,
    pub transcript_path: String,
    /// Slash commands middleware modules add, as `{ name, descriptions,
    /// module_id }`, for the composer's command menu.
    pub ext_cmds: Vec<Value>,
}

/// A request to the task that owns the conversation.
enum Ctl {
    /// Submit an op; answers with its submission id.
    Op {
        op: Op,
        reply: oneshot::Sender<Result<String, RpcError>>,
    },
    /// Start a turn (or steer or queue one) with user text.
    UserInput {
        text: String,
        options: UserInputOptions,
        reply: oneshot::Sender<Result<String, RpcError>>,
    },
    /// Re-bind the conversation under new settings.
    Reconfigure {
        config: SessionConfig,
        store: Arc<SessionStore>,
        reply: oneshot::Sender<Result<SessionInfo, RpcError>>,
    },
    /// End the conversation; answers once its engine loop has stopped.
    Close { reply: oneshot::Sender<()> },
}

/// What the task and the outside share.
#[derive(Debug)]
struct Shared {
    info: Mutex<SessionInfo>,
    closed: AtomicBool,
}

impl Shared {
    fn id(&self) -> String {
        self.info.lock().expect("session info poisoned").id.clone()
    }

    fn info(&self) -> SessionInfo {
        self.info.lock().expect("session info poisoned").clone()
    }

    fn update(&self, change: impl FnOnce(&mut SessionInfo)) -> SessionInfo {
        let mut info = self.info.lock().expect("session info poisoned");
        change(&mut info);
        info.clone()
    }
}

/// A clonable handle to one open conversation.
#[derive(Clone)]
pub struct SessionHandle {
    shared: Arc<Shared>,
    ctl: mpsc::UnboundedSender<Ctl>,
}

impl SessionHandle {
    /// The conversation's current info.
    pub fn info(&self) -> SessionInfo {
        self.shared.info()
    }

    pub fn status(&self) -> SessionStatus {
        self.info().status
    }

    /// Whether the conversation's task is still running.
    pub fn is_alive(&self) -> bool {
        !self.shared.closed.load(Ordering::Acquire)
    }

    /// Submit an op to the conversation; returns its submission id.
    pub async fn submit(&self, op: Op) -> Result<String, RpcError> {
        let (tx, rx) = oneshot::channel();
        self.ctl
            .send(Ctl::Op { op, reply: tx })
            .map_err(|_| closed(&self.shared))?;
        rx.await.map_err(|_| closed(&self.shared))?
    }

    /// Start a turn with user text, or steer / queue it behind a running
    /// one; returns the submission id.
    pub async fn user_input(
        &self,
        text: impl Into<String>,
        options: UserInputOptions,
    ) -> Result<String, RpcError> {
        let (tx, rx) = oneshot::channel();
        self.ctl
            .send(Ctl::UserInput {
                text: text.into(),
                options,
                reply: tx,
            })
            .map_err(|_| closed(&self.shared))?;
        rx.await.map_err(|_| closed(&self.shared))?
    }

    /// Re-bind the conversation under `config`. Fails with `session.busy`
    /// while a turn is in flight.
    pub async fn reconfigure(
        &self,
        config: &SessionConfig,
        store: Arc<SessionStore>,
    ) -> Result<SessionInfo, RpcError> {
        let (tx, rx) = oneshot::channel();
        self.ctl
            .send(Ctl::Reconfigure {
                config: config.clone(),
                store,
                reply: tx,
            })
            .map_err(|_| closed(&self.shared))?;
        rx.await.map_err(|_| closed(&self.shared))?
    }

    /// End the conversation and wait until its engine loop has stopped.
    pub async fn close(&self) -> Result<(), RpcError> {
        if !self.is_alive() {
            return Ok(());
        }
        let (tx, rx) = oneshot::channel();
        // A refused send means the task is already gone.
        if self.ctl.send(Ctl::Close { reply: tx }).is_err() {
            return Ok(());
        }
        let _ = rx.await;
        Ok(())
    }
}

fn closed(shared: &Shared) -> RpcError {
    RpcError::new(
        codes::SESSION_CLOSED,
        format!("session {} is no longer open", shared.id()),
    )
}

/// The extra slash commands the conversation's middleware modules offer.
pub fn ext_cmds(convo: &Conversation) -> Vec<Value> {
    convo
        .ext_cmds()
        .into_iter()
        .map(|cmd| {
            json!({
                "name": cmd.name,
                "descriptions": cmd.descriptions,
                "module_id": cmd.module_id,
            })
        })
        .collect()
}

/// Start the task that owns `convo`, and return its handle.
pub fn spawn(
    convo: Conversation,
    info: SessionInfo,
    events: broadcast::Sender<Notification>,
) -> SessionHandle {
    let (ctl, ctl_rx) = mpsc::unbounded_channel();
    let shared = Arc::new(Shared {
        info: Mutex::new(info),
        closed: AtomicBool::new(false),
    });
    let session_id = shared.id();
    tokio::spawn(
        Actor {
            convo: Some(convo),
            shared: Arc::clone(&shared),
            session_id,
            events,
            ctl: ctl_rx,
            in_flight: HashSet::new(),
        }
        .run(),
    );
    SessionHandle { shared, ctl }
}

/// The task that owns one conversation.
struct Actor {
    convo: Option<Conversation>,
    shared: Arc<Shared>,
    session_id: String,
    events: broadcast::Sender<Notification>,
    ctl: mpsc::UnboundedReceiver<Ctl>,
    /// Submission ids whose turn has started and not settled. Every turn ends
    /// with exactly one terminal event, so empty means idle.
    in_flight: HashSet<String>,
}

impl Actor {
    async fn run(mut self) {
        while let Some(convo) = self.convo.as_mut() {
            // Two sources, one owner. The borrows end with this statement,
            // so the handlers below may take the conversation again.
            enum Step {
                Event(Option<Event>),
                Ctl(Option<Ctl>),
            }
            let step = tokio::select! {
                event = convo.next_event() => Step::Event(event),
                ctl = self.ctl.recv() => Step::Ctl(ctl),
            };
            match step {
                Step::Ctl(Some(Ctl::Close { reply })) => {
                    self.shutdown().await;
                    let _ = reply.send(());
                    break;
                }
                Step::Ctl(Some(ctl)) => self.on_ctl(ctl).await,
                // Every handle is gone: nobody can drive it, so end it.
                Step::Ctl(None) => {
                    self.shutdown().await;
                    break;
                }
                Step::Event(Some(event)) => self.on_event(event).await,
                // The session ended on its own.
                Step::Event(None) => break,
            }
        }
        self.shared.closed.store(true, Ordering::Release);
        self.emit(
            methods::SESSION_CLOSED,
            json!({ "session_id": self.session_id }),
        );
        self.emit(methods::SESSIONS_CHANGED, Value::Null);
    }

    async fn shutdown(&mut self) {
        if let Some(mut convo) = self.convo.take() {
            convo.shutdown().await;
        }
    }

    fn emit(&self, method: &'static str, params: Value) {
        let _ = self.events.send(Notification::new(method, params));
    }

    /// Publish a status change, and with it the list that shows it.
    fn set_status(&self, status: SessionStatus) {
        if self.shared.info().status == status {
            return;
        }
        self.shared.update(|info| info.status = status);
        self.emit(
            methods::SESSION_STATUS,
            json!({ "session_id": self.session_id, "status": status }),
        );
        self.emit(methods::SESSIONS_CHANGED, Value::Null);
    }

    async fn on_event(&mut self, event: Event) {
        match &event.msg {
            EventMsg::TurnStarted => {
                self.in_flight.insert(event.id.clone());
            }
            // A terminal for an id that never started here (a busy rejection
            // from a Wasm engine) settles nothing.
            msg if msg.ends_turn() => {
                self.in_flight.remove(&event.id);
            }
            _ => {}
        }
        self.set_status(if self.in_flight.is_empty() {
            SessionStatus::Idle
        } else {
            SessionStatus::Running
        });
        let mut params = json!({ "session_id": self.session_id, "event": event });
        // What a write is about to replace. The hook had it before the tool
        // could run; where no hook did, the file is read now, the write
        // possibly under way — and the log says so.
        let before = match snapshot::take(&event, &self.session_id) {
            Some(before) => Some(before),
            None => {
                let before = snapshot::before_write(&event, &self.shared.info().project).await;
                if before.is_some() {
                    log::info!(
                        "the snapshot hook is not in the loop: what a write replaced was read as \
                         the call was announced"
                    );
                }
                before
            }
        };
        if let Some(before) = before {
            params["before"] = before;
        }
        self.emit(methods::SESSION_EVENT, params);
    }

    async fn on_ctl(&mut self, ctl: Ctl) {
        match ctl {
            Ctl::Op { op, reply } => {
                let answer = match self.convo.as_ref() {
                    Some(convo) => Ok(convo.submitter().submit(op)),
                    None => Err(closed(&self.shared)),
                };
                let _ = reply.send(answer);
            }
            Ctl::UserInput {
                text,
                options,
                reply,
            } => {
                let answer = match self.convo.as_ref() {
                    Some(convo) => Ok(convo.submitter().user_input_with_options(text, options)),
                    None => Err(closed(&self.shared)),
                };
                let _ = reply.send(answer);
            }
            Ctl::Reconfigure {
                config,
                store,
                reply,
            } => {
                let _ = reply.send(self.reconfigure(&config, &store).await);
            }
            Ctl::Close { .. } => unreachable!("the run loop handles Close"),
        }
    }

    /// Resume this session under an agent state built from `config`.
    async fn reconfigure(
        &mut self,
        config: &SessionConfig,
        store: &Arc<SessionStore>,
    ) -> Result<SessionInfo, RpcError> {
        if !self.in_flight.is_empty() {
            return Err(RpcError::new(
                codes::SESSION_BUSY,
                "a turn is running; stop it before changing the session's settings",
            ));
        }
        let project = PathBuf::from(self.shared.info().project);
        // Resolved first: a pick that cannot be bound leaves the session as it
        // was, still open.
        let resolved = config.resolve(&project)?;
        let engine = config::resolve_engine(config.engine.as_deref(), &project)?;
        let client = config.client(&resolved)?;
        let state = config::agent_state(client, &project, engine, &resolved, Arc::clone(store));
        // The old conversation must be gone before its transcript can reopen.
        self.shutdown().await;
        let reopened = Conversation::resume_unchecked(&self.session_id, state);
        let convo = match reopened {
            Ok(convo) => convo,
            Err(error) => {
                // `convo` stays empty: the run loop ends, and the session is
                // gone from the list.
                return Err(RpcError::from(error));
            }
        };
        let ext_cmds = ext_cmds(&convo);
        self.convo = Some(convo);
        let info = self.shared.update(|info| {
            info.config = resolved;
            info.ext_cmds = ext_cmds;
            info.status = SessionStatus::Idle;
        });
        self.emit(methods::SESSION_CONFIG, json!({ "session": info }));
        self.emit(methods::SESSIONS_CHANGED, Value::Null);
        Ok(info)
    }
}
