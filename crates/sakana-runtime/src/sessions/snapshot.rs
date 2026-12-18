//! What a `write_file` call replaces, kept for the transcript's diff.
//!
//! The core's events say what a tool wrote, never what it replaced, so a
//! whole-file write would read as one addition however small the change.
//! The core lets its middleware at a tool before the tool runs, and that is
//! where the file is read — the last moment the old text is certain to
//! exist. The snapshot then goes with the event that announces the call.
//! (Read as that event arrives, it would race the write: the core goes on
//! with the tool while its events are still on the way.)
//!
//! Only the session's own project is read: what a confined turn may not have
//! read is not shown either. Nothing is kept for a file that does not exist,
//! and only the text of a small one otherwise.

use std::future::Future;
use std::io::Read as _;
use std::path::Path;
use std::pin::Pin;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use sakanacode_core::middleware::audit::MiddlewarePointAudit;
use sakanacode_core::middleware::{
    self, Middleware, MiddlewareAction, MiddlewareEventPayload, MiddlewareState,
    MiddlewareTurnContext, POINT_TOOL_BEFORE_EXECUTE,
};
use sakanacode_core::protocol::{Event, EventMsg};
use serde_json::{json, Value};

use crate::paths;

/// The largest file whose text travels with an event.
const LIMIT: u64 = 256 * 1024;

/// The hook's id in the core's middleware registry.
pub const ID: &str = "@sakana-gui/before-write";

/// How long a snapshot waits for the announcement of its call — milliseconds,
/// in practice — and how many may wait at once.
const PATIENCE: Duration = Duration::from_secs(10);
const WAITING: usize = 16;

/// What the hook took, each waiting for the announcement of the call it was
/// taken for.
static TAKEN: Mutex<Vec<(String, Instant, Value)>> = Mutex::new(Vec::new());

/// Put the hook in the core's middleware registry. A registry that was rebuilt
/// — the system report rebuilds it — has lost it: so it goes in before every
/// session, and back in after every rebuild. That it is in already is the only
/// thing that can go wrong here, and nothing comes of it.
pub fn register() {
    let _ = middleware::register_builtin_middleware(BeforeWrite);
}

/// What the hook took for the call `event` announces, if it took anything.
/// Taken here, it is gone.
pub fn take(event: &Event, session_id: &str) -> Option<Value> {
    let EventMsg::ToolCallBegin {
        call_id,
        tool,
        args,
        ..
    } = &event.msg
    else {
        return None;
    };
    let key = key(session_id, call_id, tool, args);
    let mut taken = lock();
    forget_stale(&mut taken);
    let position = taken.iter().position(|(waiting, _, _)| *waiting == key)?;
    let before = taken.remove(position).2;
    // Known by its id alone, this may be another session's call, for another
    // file: then what was taken is not its.
    (before["path"].as_str() == written(args).as_deref()).then_some(before)
}

/// Read the file as the call is announced, for a write the hook took nothing
/// for — it is out of the loop (middleware turned off), or a module rewrote
/// the call after it. The write may be under way by then.
pub async fn before_write(event: &Event, project: &str) -> Option<Value> {
    let EventMsg::ToolCallBegin { tool, args, .. } = &event.msg else {
        return None;
    };
    of(tool, args, project).await
}

/// The file a call's arguments name, where they are a call's and name one.
fn written(args: &str) -> Option<String> {
    Some(
        args.parse::<Value>()
            .ok()?
            .get("path")?
            .as_str()?
            .to_owned(),
    )
}

/// `{ path, existed, content? }` for a call about to write `path`; `None` for
/// any other call, and for a target that is not the project's own file to
/// write — outside it, or not a regular file.
async fn of(tool: &str, args: &str, project: &str) -> Option<Value> {
    if tool != "write_file" {
        return None;
    }
    let path = written(args)?;
    let project = project.to_owned();
    // Off this thread: a slow disk must not hold up what is behind.
    tokio::task::spawn_blocking(move || read(&path, Path::new(&project)))
        .await
        .ok()
        .flatten()
}

fn read(path: &str, project: &Path) -> Option<Value> {
    let root = paths::normalize(project).ok()?;
    // Resolved as far as the disk can say: the file need not exist yet.
    let full = paths::resolve(&project.join(path)).ok()?;
    match paths::normalize(&full) {
        Ok(real) => {
            // Through a symlink, the file may be somewhere else altogether.
            if !real.is_file() || !paths::is_within(&real, &root) {
                return None;
            }
            let text = small_text(&real);
            let mut value = json!({ "path": path, "existed": true });
            if let Some(text) = text {
                value["content"] = Value::String(text);
            }
            Some(value)
        }
        // Nothing to replace: the call creates the file, if it is the
        // project's to create.
        Err(_) => paths::is_within(&full, &root).then(|| json!({ "path": path, "existed": false })),
    }
}

/// A regular file's text, when it is UTF-8 without NULs and within [`LIMIT`].
fn small_text(file: &Path) -> Option<String> {
    let mut text = String::new();
    let read = || {
        text.clear();
        std::fs::File::open(file)?
            .take(LIMIT + 1)
            .read_to_string(&mut text)
    };
    paths::patiently(read).ok()?;
    (text.len() as u64 <= LIMIT && !text.contains('\0')).then_some(text)
}

/// What a snapshot waits for: the announcement of its call. By the call's id
/// where the model gave one — a sub-agent's call is announced in its parent's
/// session, so the session is no part of it — and, without an id, by its
/// session and what it asks.
fn key(session: &str, call_id: &str, tool: &str, args: &str) -> String {
    if call_id.is_empty() {
        format!("{session}\0{tool}\0{args}")
    } else {
        call_id.to_owned()
    }
}

fn lock() -> std::sync::MutexGuard<'static, Vec<(String, Instant, Value)>> {
    TAKEN
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn forget_stale(taken: &mut Vec<(String, Instant, Value)>) {
    taken.retain(|(_, at, _)| at.elapsed() < PATIENCE);
}

fn keep(key: String, before: Value) {
    let mut taken = lock();
    forget_stale(&mut taken);
    if taken.len() >= WAITING {
        taken.remove(0);
    }
    taken.push((key, Instant::now(), before));
}

/// In the core's own loop, before a tool runs.
struct BeforeWrite;

impl Middleware for BeforeWrite {
    fn id(&self) -> &str {
        ID
    }

    fn handles(&self, point: &str) -> bool {
        point == POINT_TOOL_BEFORE_EXECUTE
    }

    /// Last of the point's modules, after any that rewrites or blocks the
    /// call: the snapshot is of the call as it is made.
    fn priority(&self) -> i64 {
        i64::MIN
    }

    fn description(&self) -> &str {
        "keeps what a write_file call replaces, for the GUI's diff"
    }

    /// Proposes nothing; only reads, and keeps what it read for the event.
    fn invoke_one(
        &self,
        _point: &str,
        context: &MiddlewareTurnContext<'_>,
        payload: MiddlewareEventPayload,
        _state: &mut MiddlewareState,
        _audit: &mut MiddlewarePointAudit,
    ) -> Pin<Box<dyn Future<Output = Vec<MiddlewareAction>> + Send>> {
        let MiddlewareEventPayload::ToolBeforeExecutePayload(call) = payload else {
            return Box::pin(async { Vec::new() });
        };
        let session = context.session_id.to_owned();
        let project = context.cwd.display().to_string();
        Box::pin(async move {
            let id = call.call_id.as_deref().unwrap_or_default();
            let key = key(&session, id, &call.tool_name, &call.tool_input);
            if let Some(before) = of(&call.tool_name, &call.tool_input, &project).await {
                keep(key, before);
            }
            Vec::new()
        })
    }
}

#[cfg(test)]
mod tests {
    use std::borrow::Cow;

    use sakanacode_core::agent::UiKind;
    use sakanacode_core::client::LlmClient;

    use super::*;

    fn begin(tool: &str, args: Value) -> Event {
        Event {
            id: "sub-0".to_owned(),
            sender_id: "main".to_owned(),
            msg: EventMsg::ToolCallBegin {
                call_id: "c".to_owned(),
                tool: tool.to_owned(),
                args: args.to_string(),
            },
        }
    }

    /// The announcement of one call.
    fn announcement(tool: &str, args: &str, call_id: &str) -> Event {
        Event {
            id: "sub-0".to_owned(),
            sender_id: "main".to_owned(),
            msg: EventMsg::ToolCallBegin {
                call_id: call_id.to_owned(),
                tool: tool.to_owned(),
                args: args.to_owned(),
            },
        }
    }

    /// What the core puts before the hook: one call of a session in `project`.
    async fn hooked(session: &str, tool: &str, args: &str, call_id: &str, project: &Path) {
        let ui_kind = UiKind::default();
        let context = MiddlewareTurnContext {
            client: Cow::Owned(LlmClient::new_null()),
            roots: Cow::Owned(vec![project.to_path_buf()]),
            session_id: session,
            turn_id: "turn",
            cwd: project,
            is_subagent: false,
            ui_kind: &ui_kind,
            compaction_count: 0,
            session_title: String::new(),
        };
        let payload = MiddlewareEventPayload::tool_before_execute(
            tool.to_owned(),
            args.to_owned(),
            Vec::new(),
            (!call_id.is_empty()).then(|| call_id.to_owned()),
        );
        let mut state = MiddlewareState::new();
        let mut audit = MiddlewarePointAudit::new(POINT_TOOL_BEFORE_EXECUTE);
        let actions = BeforeWrite
            .invoke_one(
                POINT_TOOL_BEFORE_EXECUTE,
                &context,
                payload,
                &mut state,
                &mut audit,
            )
            .await;
        assert!(actions.is_empty(), "the hook proposes nothing");
        assert!(audit.is_empty(), "and leaves the transcript no wiser");
    }

    /// The hook's snapshot goes to the announcement of the call it was taken
    /// for, and to no other.
    #[tokio::test]
    async fn what_the_hook_took_is_taken_by_its_own_call() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("note.txt"), "old").unwrap();
        let write = r#"{ "path": "note.txt", "content": "new" }"#;
        let elsewhere = r#"{ "path": "elsewhere/note.txt", "content": "new" }"#;
        let read = r#"{ "path": "note.txt" }"#;
        let old = json!({ "path": "note.txt", "existed": true, "content": "old" });

        hooked("hook-1", "write_file", write, "hook-call-1", dir.path()).await;
        // Not another call's.
        assert_eq!(
            take(&announcement("write_file", write, "hook-call-2"), "hook-1"),
            None
        );
        // Under any session: a sub-agent's call is announced under another.
        assert_eq!(
            take(&announcement("write_file", write, "hook-call-1"), "hook-2"),
            Some(old.clone())
        );
        // Once.
        assert_eq!(
            take(&announcement("write_file", write, "hook-call-1"), "hook-1"),
            None
        );

        // Another session's call of the same id writes another file: what was
        // taken is not its, and is dropped all the same.
        hooked("hook-1", "write_file", write, "hook-call-3", dir.path()).await;
        assert_eq!(
            take(
                &announcement("write_file", elsewhere, "hook-call-3"),
                "hook-2"
            ),
            None
        );
        assert_eq!(
            take(&announcement("write_file", write, "hook-call-3"), "hook-1"),
            None
        );

        // A call without an id is known by its session and what it asks.
        hooked("hook-1", "write_file", write, "", dir.path()).await;
        assert_eq!(take(&announcement("write_file", write, ""), "hook-2"), None);
        assert_eq!(take(&announcement("write_file", read, ""), "hook-1"), None);
        assert_eq!(
            take(&announcement("write_file", write, ""), "hook-1"),
            Some(old)
        );

        // Another tool leaves nothing to take.
        hooked("hook-1", "read_file", read, "hook-call-4", dir.path()).await;
        assert_eq!(
            take(&announcement("read_file", read, "hook-call-4"), "hook-1"),
            None
        );
    }

    #[tokio::test]
    async fn only_a_write_is_snapshotted() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("note.txt"), "old").unwrap();
        let project = dir.path().display().to_string();
        let read = json!({ "path": "note.txt" });
        assert!(before_write(&begin("read_file", read.clone()), &project)
            .await
            .is_none());
        let snapshot = before_write(&begin("write_file", read), &project)
            .await
            .unwrap();
        assert_eq!(
            snapshot,
            json!({ "path": "note.txt", "existed": true, "content": "old" })
        );
    }

    #[tokio::test]
    async fn a_new_file_is_only_noted() {
        let dir = tempfile::tempdir().unwrap();
        let project = dir.path().display().to_string();
        let event = begin(
            "write_file",
            json!({ "path": "src/new.rs", "content": "fn main() {}" }),
        );
        let snapshot = before_write(&event, &project).await.unwrap();
        assert_eq!(snapshot, json!({ "path": "src/new.rs", "existed": false }));
    }

    /// The project spelled another way than it is on disk — a short name, a
    /// symlink — is still the project, for a file it does not have yet.
    #[tokio::test]
    async fn a_new_file_is_noted_however_the_project_is_spelled() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("project");
        std::fs::create_dir(&folder).unwrap();
        let project = paths::alias(&folder).display().to_string();
        let event = begin(
            "write_file",
            json!({ "path": "src/new.rs", "content": "fn main() {}" }),
        );
        let snapshot = before_write(&event, &project).await.unwrap();
        assert_eq!(snapshot, json!({ "path": "src/new.rs", "existed": false }));
    }

    #[tokio::test]
    async fn nothing_outside_the_project_is_read() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("project");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(dir.path().join("secret.txt"), "keep out").unwrap();
        let project = folder.display().to_string();
        let write = |path: &str| begin("write_file", json!({ "path": path, "content": "x" }));
        assert_eq!(before_write(&write("../secret.txt"), &project).await, None);
        // Nor is the existence of one reported.
        assert_eq!(before_write(&write("../missing.txt"), &project).await, None);
        // An absolute path is held to the same rule.
        let outside = dir.path().join("secret.txt").display().to_string();
        assert_eq!(before_write(&write(&outside), &project).await, None);
        // As is a folder of the project's that leads out of it — where a
        // symlink takes no privilege to make.
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(dir.path(), folder.join("door")).unwrap();
            assert_eq!(
                before_write(&write("door/secret.txt"), &project).await,
                None
            );
            assert_eq!(
                before_write(&write("door/missing.txt"), &project).await,
                None
            );
        }
    }

    #[tokio::test]
    async fn binary_text_is_not_kept() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("blob.bin"), [0xff, 0xfe, 0x00]).unwrap();
        let project = dir.path().display().to_string();
        let event = begin(
            "write_file",
            json!({ "path": "blob.bin", "content": "text" }),
        );
        let snapshot = before_write(&event, &project).await.unwrap();
        assert_eq!(snapshot, json!({ "path": "blob.bin", "existed": true }));
    }

    #[tokio::test]
    async fn arguments_that_do_not_parse_are_ignored() {
        let dir = tempfile::tempdir().unwrap();
        let project = dir.path().display().to_string();
        assert_eq!(
            before_write(&begin("write_file", json!({ "content": "x" })), &project).await,
            None
        );
        assert_eq!(
            before_write(&begin("write_file", json!({ "path": 7 })), &project).await,
            None
        );
    }

    /// As a scanner holds a file for a moment after it is written.
    #[cfg(windows)]
    #[tokio::test]
    async fn a_file_held_for_a_moment_is_still_read() {
        use std::os::windows::fs::OpenOptionsExt as _;
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("note.txt");
        std::fs::write(&file, "held text").unwrap();
        let held = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&file)
            .unwrap();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(200));
            drop(held);
        });
        let project = dir.path().display().to_string();
        let event = begin("write_file", json!({ "path": "note.txt", "content": "x" }));
        let snapshot = before_write(&event, &project).await.unwrap();
        assert_eq!(snapshot["content"], "held text");
    }
}
