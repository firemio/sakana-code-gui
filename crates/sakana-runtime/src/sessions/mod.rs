//! Open conversations and the shared session index.
//!
//! A [`Sessions`] owns every open [`Conversation`] (one actor task each, see
//! [`actor`]) and answers the questions a session list asks: which sessions a
//! project has, which are open, how they are named. Rows come from the core's
//! SQLite store, shared with the `sakana` CLI, so sessions started in either
//! surface appear in both.

mod actor;
mod fork;
pub(crate) mod snapshot;

pub use actor::{SessionHandle, SessionInfo, SessionStatus};

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use sakanacode_core::protocol::Op;
use sakanacode_core::session::client::Conversation;
use sakanacode_core::session::store::SessionStore;
use sakanacode_core::transcript;
use serde::Serialize;
use serde_json::{json, Value};
use tokio::sync::broadcast;

use crate::config::{self, SessionConfig};
use crate::error::{codes, RpcError};
use crate::paths;
use crate::protocol::{methods, Notification};

/// The open conversations and the index they are listed from.
pub struct Sessions {
    store: Arc<SessionStore>,
    open: Mutex<HashMap<String, SessionHandle>>,
    events: broadcast::Sender<Notification>,
}

/// A session as the sidebar lists it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SessionEntry {
    pub id: String,
    /// The workspace, absolute.
    pub project: String,
    /// What the session is called on screen: its name, else its opening prompt.
    pub title: String,
    /// The name a person or the title module chose, when there is one.
    pub name: Option<String>,
    pub name_is_manual: bool,
    pub model: String,
    pub reasoning_effort: String,
    /// User messages so far.
    pub turns: u64,
    pub created_ms: u64,
    pub updated_ms: u64,
    /// `gui` or `cli` for indexed sessions; `None` for imported transcripts.
    pub ui_kind: Option<String>,
    /// Whether a conversation for it is open in this runtime.
    pub active: bool,
    /// The open conversation's status; `None` when it is not open.
    pub status: Option<SessionStatus>,
}

/// What opening (or re-opening) a session answers.
#[derive(Debug, Clone, Serialize)]
pub struct Opened {
    pub info: SessionInfo,
    /// The transcript so far, as the events a live client would have seen:
    /// `[{ ts, event }]`, oldest first.
    pub history: Vec<Value>,
}

impl Sessions {
    pub fn new(store: Arc<SessionStore>, events: broadcast::Sender<Notification>) -> Self {
        Self {
            store,
            open: Mutex::new(HashMap::new()),
            events,
        }
    }

    /// The session index every conversation registers in.
    pub fn store(&self) -> &Arc<SessionStore> {
        &self.store
    }

    /// The open conversation with that id, if it is still alive.
    pub fn get(&self, id: &str) -> Option<SessionHandle> {
        self.prune();
        self.open
            .lock()
            .expect("session map poisoned")
            .get(id)
            .cloned()
    }

    /// Every open conversation.
    pub fn open_handles(&self) -> Vec<SessionHandle> {
        self.prune();
        self.open
            .lock()
            .expect("session map poisoned")
            .values()
            .cloned()
            .collect()
    }

    /// Drop handles whose conversation already ended.
    fn prune(&self) {
        let mut open = self.open.lock().expect("session map poisoned");
        open.retain(|_, handle| handle.is_alive());
    }

    /// The sessions of `project`, or of every project, newest activity first.
    ///
    /// Sessions with no user message are left out: nothing of theirs can be
    /// resumed or read.
    pub fn list(&self, project: Option<&Path>) -> Result<Vec<SessionEntry>, RpcError> {
        let project = project.map(paths::normalize).transpose()?;
        // Index transcripts the store does not know yet (written by another
        // surface since the last listing).
        let known: Vec<PathBuf> = self
            .store
            .list(project.as_deref())?
            .into_iter()
            .map(|row| row.project)
            .collect();
        let mut roots: Vec<PathBuf> = Vec::new();
        for root in known.into_iter().chain(project.clone()) {
            if !roots.contains(&root) {
                roots.push(root);
            }
        }
        for root in &roots {
            let _ = self.store.backfill(root);
        }
        let open = self.open.lock().expect("session map poisoned");
        Ok(self
            .store
            .list(project.as_deref())?
            .into_iter()
            .filter(|row| row.turns > 0 || open.contains_key(&row.id))
            .map(|row| {
                let handle = open.get(&row.id).filter(|h| h.is_alive());
                SessionEntry {
                    title: row
                        .name
                        .clone()
                        .filter(|name| !name.is_empty())
                        .unwrap_or_else(|| one_line_or(&row.title, "Untitled")),
                    active: handle.is_some(),
                    status: handle.map(SessionHandle::status),
                    name: row.name,
                    name_is_manual: row.name_is_manual,
                    id: row.id,
                    project: paths::plain(&row.project).display().to_string(),
                    model: row.model,
                    reasoning_effort: row.reasoning_effort,
                    turns: row.turns,
                    created_ms: row.created_ms,
                    updated_ms: row.updated_ms,
                    ui_kind: row.ui_kind,
                }
            })
            .collect())
    }

    /// Start a session in `project`, or reopen `session_id` there.
    ///
    /// A session that is already open is returned as it runs, whatever config
    /// the caller passes: an open session keeps the settings it was bound
    /// with until [`Sessions::reconfigure`] says otherwise.
    pub async fn open(
        &self,
        project: &Path,
        session_id: Option<&str>,
        config: &SessionConfig,
    ) -> Result<Opened, RpcError> {
        let project = paths::normalize(project)?;
        if !project.is_dir() {
            return Err(paths::not_a_directory(&project));
        }
        // Before anything is built: a refused project leaves nothing behind.
        crate::trust::ensure_trusted(&project)
            .map_err(|error| self.describe_open_error(error, &project))?;
        if let Some(id) = session_id {
            if let Some(handle) = self.get(id) {
                return Ok(Opened {
                    info: handle.info(),
                    history: self.history(&project, id)?,
                });
            }
        }
        // Everything that can be rejected is rejected before anything spawns,
        // so a bad pick leaves no half-open session behind.
        let resolved = config.resolve(&project)?;
        let engine = config::resolve_engine(config.engine.as_deref(), &project)?;
        let client = config.client(&resolved)?;
        let history = match session_id {
            Some(id) => {
                let summary = transcript::summarize(&transcript::session_file_path(&project, id));
                // The transcript reader is strict: resuming a damaged log
                // would quietly restart it from an empty context under the
                // same id.
                if summary.is_some_and(|summary| summary.damaged) {
                    return Err(RpcError::new(
                        codes::SESSION_DAMAGED,
                        format!(
                            "session {id} has a damaged transcript: a line of its .sakana/sessions \
                             file will not parse, so resuming it would start over with an empty \
                             context."
                        ),
                    ));
                }
                self.history(&project, id)?
            }
            None => Vec::new(),
        };
        // The hook that keeps what a write replaces has to be in the core's
        // registry before the first tool call.
        snapshot::register();
        let state =
            config::agent_state(client, &project, engine, &resolved, Arc::clone(&self.store));
        let convo = match session_id {
            None => Conversation::spawn(state),
            Some(id) => Conversation::resume(id, state),
        }
        .map_err(|error| self.describe_open_error(RpcError::from(error), &project))?;
        let id = convo.session_id().to_owned();
        let info = SessionInfo {
            transcript_path: convo.transcript_path().display().to_string(),
            ext_cmds: actor::ext_cmds(&convo),
            // Live from here: idle until something is submitted.
            status: SessionStatus::Idle,
            id: id.clone(),
            project: project.display().to_string(),
            config: resolved,
        };
        let handle = actor::spawn(convo, info, self.events.clone());
        // Lost a race to a concurrent open of the same id: keep theirs.
        let raced = self
            .open
            .lock()
            .expect("session map poisoned")
            .get(&id)
            .filter(|handle| handle.is_alive())
            .cloned();
        if let Some(existing) = raced {
            let _ = handle.close().await;
            return Ok(Opened {
                info: existing.info(),
                history: self.history(&project, &id)?,
            });
        }
        self.open
            .lock()
            .expect("session map poisoned")
            .insert(id.clone(), handle);
        self.notify_changed();
        let info = self.get(&id).map(|handle| handle.info()).ok_or_else(|| {
            RpcError::new(codes::SESSION_CLOSED, "the session ended as it opened")
        })?;
        Ok(Opened { info, history })
    }

    /// The core's trust error, with the repository prompt files listed so the
    /// frontend can show what the user is asked to trust.
    fn describe_open_error(&self, error: RpcError, project: &Path) -> RpcError {
        if error.code == "session.not_trusted" {
            let mut data = error.data.clone().unwrap_or_else(|| json!({}));
            if let Some(object) = data.as_object_mut() {
                object.insert("project".into(), json!(project.display().to_string()));
                object.insert(
                    "prompt_files".into(),
                    json!(crate::projects::prompt_files(project)),
                );
            }
            error.with_data(data)
        } else {
            error
        }
    }

    /// The transcript's events so far, for a frontend to replay.
    fn history(&self, project: &Path, id: &str) -> Result<Vec<Value>, RpcError> {
        let path = transcript::session_file_path(project, id);
        if !path.is_file() {
            return Ok(Vec::new());
        }
        Ok(transcript::history_events(&path)?
            .into_iter()
            .map(|(ts, msg)| {
                json!({
                    "ts": ts,
                    "event": { "id": String::new(), "sender_id": String::new(), "msg": msg },
                })
            })
            .collect())
    }

    /// Re-bind an open, idle session under new settings.
    ///
    /// Model, effort, permission mode, network, web search, and engine are all
    /// fixed when a conversation spawns, so the change is a resume of the same
    /// session under a freshly built agent state; the transcript carries the
    /// context across.
    pub async fn reconfigure(
        &self,
        id: &str,
        config: &SessionConfig,
    ) -> Result<SessionInfo, RpcError> {
        let handle = self.require(id)?;
        let info = handle.reconfigure(config, Arc::clone(&self.store)).await?;
        self.notify_changed();
        Ok(info)
    }

    /// Submit an op to an open conversation; returns its submission id.
    pub async fn submit(&self, id: &str, op: Op) -> Result<String, RpcError> {
        self.require(id)?.submit(op).await
    }

    /// Fork `id` into a new session in the same project and return its id.
    pub fn fork(&self, id: &str) -> Result<String, RpcError> {
        let project = self.project_of(id)?;
        fork::fork_session(&self.store, &project, id)
    }

    /// Rename a session; an empty name clears it.
    pub fn rename(&self, id: &str, name: &str) -> Result<(), RpcError> {
        self.store
            .rename(id, name)
            .map_err(|error| RpcError::new(codes::SESSION_NOT_FOUND, format!("{error:#}")))?;
        self.notify_changed();
        Ok(())
    }

    /// Forget a session: its index row, its transcript, and its open
    /// conversation (ended first).
    pub async fn delete(&self, id: &str) -> Result<(), RpcError> {
        if let Some(handle) = self.get(id) {
            handle.close().await?;
            self.open.lock().expect("session map poisoned").remove(id);
        }
        let project = self.project_of(id)?;
        self.store.delete(id)?;
        let _ = transcript::remove_session_files(&project, id);
        self.notify_changed();
        Ok(())
    }

    /// End an open conversation, waiting for its engine loop to stop.
    pub async fn close(&self, id: &str) -> Result<(), RpcError> {
        self.require(id)?.close().await?;
        self.open.lock().expect("session map poisoned").remove(id);
        self.notify_changed();
        Ok(())
    }

    /// End every open conversation (the app is quitting).
    pub async fn shutdown_all(&self) {
        for handle in self.open_handles() {
            let _ = handle.close().await;
        }
        self.open.lock().expect("session map poisoned").clear();
    }

    fn require(&self, id: &str) -> Result<SessionHandle, RpcError> {
        self.get(id).ok_or_else(|| RpcError::not_found(id))
    }

    fn project_of(&self, id: &str) -> Result<PathBuf, RpcError> {
        if let Some(handle) = self.get(id) {
            return Ok(PathBuf::from(handle.info().project));
        }
        self.store
            .get(id)?
            .map(|row| row.project)
            .ok_or_else(|| RpcError::not_found(id))
    }

    fn notify_changed(&self) {
        let _ = self
            .events
            .send(Notification::new(methods::SESSIONS_CHANGED, Value::Null));
    }
}

fn one_line_or(text: &str, fallback: &str) -> String {
    let flat: String = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.is_empty() {
        fallback.to_owned()
    } else {
        flat.chars().take(200).collect()
    }
}

impl RpcError {
    pub(crate) fn not_found(id: &str) -> Self {
        Self::new(codes::SESSION_NOT_FOUND, format!("no open session {id}"))
    }
}
