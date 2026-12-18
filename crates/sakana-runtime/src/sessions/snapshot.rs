//! What a `write_file` call replaces, kept for the transcript's diff.
//!
//! The core's events say what a tool wrote, never what it replaced, so a
//! whole-file write would read as one addition however small the change.
//! This reads the file as the call begins — the last moment the old text
//! exists — and the event that announces the call carries it along.
//!
//! Only the session's own project is read: what a confined turn may not have
//! read is not shown either. Nothing is kept for a file that does not exist,
//! and only the text of a small one otherwise.

use std::io::Read as _;
use std::path::Path;

use sakanacode_core::protocol::{Event, EventMsg};
use serde_json::{json, Value};

use crate::paths;

/// The largest file whose text travels with an event.
const LIMIT: u64 = 256 * 1024;

/// The `write_file` call in `event` as it begins: `{ path, existed, content? }`.
///
/// `None` for every other event, and for a target that is not the project's
/// own file to write — outside it, or not a regular file.
pub async fn before_write(event: &Event, project: &str) -> Option<Value> {
    let EventMsg::ToolCallBegin { tool, args, .. } = &event.msg else {
        return None;
    };
    if tool != "write_file" {
        return None;
    }
    let path = args
        .parse::<Value>()
        .ok()?
        .get("path")?
        .as_str()?
        .to_owned();
    let project = project.to_owned();
    // Off the actor's thread: a slow disk must not hold up the events behind.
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

#[cfg(test)]
mod tests {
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
