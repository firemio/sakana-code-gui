//! Forking a session: a copy of its transcript under a new id.
//!
//! Ported from SakanaCode's `cli/src/sessions.rs` (Apache-2.0, Sakana AI
//! K.K.), so a fork made here is what `sakana resume --fork` would have made.

use std::fs::File;
use std::io::{BufWriter, Write};
use std::path::Path;

use sakanacode_core::attachments;
use sakanacode_core::protocol::UserInputPayload;
use sakanacode_core::session::store::{SessionRow, SessionStore};
use sakanacode_core::transcript::{self, Record};

use crate::error::{codes, RpcError};

/// Copy session `source_id` of `cwd` into a new session and return its id.
///
/// Inputs still queued stay with the source, the copy gets its own attached
/// files, and it is named after the source (see [`fork_name`]).
pub fn fork_session(store: &SessionStore, cwd: &Path, source_id: &str) -> Result<String, RpcError> {
    let cwd = &std::path::absolute(cwd)?;
    let source = transcript::session_file_path(cwd, source_id);
    if !source.is_file() {
        return Err(RpcError::new(
            codes::SESSION_NOT_FOUND,
            format!("no transcript for session {source_id} in {}", cwd.display()),
        ));
    }
    let mut history = transcript::read_records(&source)?;
    let has_turns = history
        .iter()
        .any(|record| matches!(record, Record::Message { message, .. } if message.is_user_input()));
    if !has_turns {
        return Err(RpcError::new(
            codes::SESSION_EMPTY,
            "nothing to fork yet: the session has no turns",
        ));
    }
    history.retain(|record| !matches!(record, Record::Queue { .. } | Record::Accepted { .. }));
    // An empty queue stamped now dates the fork as the newest session.
    history.push(Record::queue(std::iter::empty::<&UserInputPayload>()));
    let id = transcript::new_session_id();
    let copied = (|| -> Result<(), anyhow::Error> {
        for record in &mut history {
            // A resume rebuilds its history from the latest compaction, so
            // the messages kept there point at the copies too.
            let messages = match record {
                Record::Message { message, .. } => std::slice::from_mut(message),
                Record::Compaction { replacement, .. } => replacement.as_mut_slice(),
                _ => &mut [],
            };
            for message in messages {
                attachments::fork(cwd, source_id, cwd, &id, message)?;
            }
        }
        // Renamed into place once whole: another process listing sessions
        // indexes any `.jsonl` it finds, and never reads one twice.
        let path = transcript::session_file_path(cwd, &id);
        let partial = path.with_extension("partial");
        let mut file = BufWriter::new(File::create(&partial)?);
        for record in &history {
            serde_json::to_writer(&mut file, record)?;
            file.write_all(b"\n")?;
        }
        file.into_inner()?.sync_all()?;
        std::fs::rename(&partial, &path)?;
        // Indexed from the transcript, so the row has its title and turns
        // before the reopened session registers it.
        store.backfill(cwd)?;
        if let Some(source) = store.get(source_id)? {
            store.rename(&id, &fork_name(store, cwd, &source)?)?;
        }
        Ok(())
    })();
    if copied.is_err() {
        let _ = transcript::remove_session_files(cwd, &id);
        let _ = store.delete(&id);
    }
    copied.map_err(RpcError::from).map(|()| id)
}

/// The name for a fork of `source`: its label with a `(fork)` suffix,
/// numbered past the names `cwd` already has. A fork's own suffix is dropped
/// first: a fork of a fork counts on rather than stacking suffixes.
fn fork_name(store: &SessionStore, cwd: &Path, source: &SessionRow) -> Result<String, RpcError> {
    let label = source.label();
    let base = match label.rsplit_once(" (fork") {
        Some((base, rest))
            if rest
                .strip_suffix(')')
                .is_some_and(|n| n.trim().bytes().all(|b| b.is_ascii_digit())) =>
        {
            base
        }
        _ => label,
    };
    let taken: Vec<_> = store
        .list(Some(cwd))?
        .into_iter()
        .filter_map(|row| row.name)
        .collect();
    Ok((1u32..)
        .map(|n| match n {
            1 => format!("{base} (fork)"),
            n => format!("{base} (fork {n})"),
        })
        .find(|name| !taken.contains(name))
        .expect("an unbounded range has a free number"))
}
