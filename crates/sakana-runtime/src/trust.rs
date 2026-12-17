//! Consent before the agent reads a project's own instructions.
//!
//! A project can carry instructions (`AGENTS.md`, skill files) that the agent
//! follows, so opening a session in a project that has them needs the user's
//! consent first. This is the core's own gate, decided the same way and kept
//! in the same file (`trusted_repos.json` under the Sakana home), so a
//! decision made here counts for the `sakana` CLI, and the other way round.
//!
//! The runtime asks before every open itself, because on Windows the core's
//! check finds no prompt file at all: it spells the patterns it searches with
//! a canonical path, and the glob escape turns the `?` of the path's `\\?\`
//! prefix into a literal to match, so nothing ever does.

use std::collections::BTreeSet;
use std::io;
use std::path::{Path, PathBuf};

use serde_json::json;
use sha2::{Digest, Sha256};

use crate::error::{codes, RpcError};
use crate::projects::prompt_files;

/// Where the core keeps the signatures the user trusted.
const TRUSTED_REPOS_FILE: &str = "trusted_repos.json";

/// The repository prompt files under `cwd`, in path order.
///
/// `cwd` is the project as given; the paths are absolute.
fn prompt_paths(cwd: &Path) -> BTreeSet<PathBuf> {
    prompt_files(cwd)
        .into_iter()
        .map(|file| cwd.join(file))
        .collect()
}

/// The signature of `cwd`'s repository prompts: the canonical path, a tab,
/// and the SHA-256 of the files' contents concatenated in path order.
///
/// `None` when the project carries no prompt file, which needs no consent.
/// Editing a prompt changes the hash, so the next session asks again.
pub fn signature(cwd: &Path) -> Option<String> {
    // Canonical, so one directory reached by different spellings is one project.
    let cwd = std::fs::canonicalize(cwd).ok()?;
    let mut hasher = Sha256::new();
    let mut found = false;
    for path in prompt_paths(&cwd) {
        match std::fs::read(&path) {
            Ok(bytes) => {
                hasher.update(bytes);
                found = true;
            }
            Err(error) => log::warn!(
                "sakana-runtime: can't read repository prompt {}: {error}",
                path.display()
            ),
        }
    }
    found.then(|| format!("{}\t{:x}", cwd.display(), hasher.finalize()))
}

/// Fail unless the repository prompts under `cwd` are trusted.
///
/// The error carries the signature, which is what a trust decision is
/// recorded against.
pub fn ensure_trusted(cwd: &Path) -> Result<(), RpcError> {
    let Some(signature) = signature(cwd) else {
        return Ok(());
    };
    let trusted = trusted_file()
        .map(|file| is_trusted(&file, &signature))
        .transpose()
        .map_err(|error| {
            RpcError::new(
                codes::INTERNAL,
                format!("can't read the trusted repositories: {error}"),
            )
        })?
        .unwrap_or(false);
    if trusted {
        return Ok(());
    }
    Err(RpcError::new(
        codes::SESSION_NOT_TRUSTED,
        "this project carries instructions the agent would follow; review them before opening a session here",
    )
    .with_data(json!({ "signature": signature })))
}

fn trusted_file() -> Option<PathBuf> {
    sakanacode_core::project_config::global_config_dir().map(|dir| dir.join(TRUSTED_REPOS_FILE))
}

/// Whether `file`, the list of trusted signatures, contains `signature`.
///
/// A missing file trusts nothing; one that will not parse trusts nothing
/// either, as in the core.
fn is_trusted(file: &Path, signature: &str) -> io::Result<bool> {
    let text = match std::fs::read_to_string(file) {
        Ok(text) => text,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(error) => return Err(error),
    };
    Ok(serde_json::from_str::<Vec<String>>(&text)
        .unwrap_or_else(|error| {
            log::warn!(
                "sakana-runtime: can't parse {}: {error}; trusting no repositories",
                file.display()
            );
            Vec::new()
        })
        .iter()
        .any(|trusted| trusted == signature))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The core's signature, for a project it could see.
    fn core_signature(cwd: &Path) -> Option<String> {
        let cwd = std::fs::canonicalize(cwd).ok()?;
        let paths = [
            "AGENTS.md",
            "CLAUDE.md",
            ".agents/skills/*/SKILL.md",
            ".claude/skills/*/SKILL.md",
            ".codex/skills/*/SKILL.md",
            ".sakana/skills/*/SKILL.md",
        ];
        let mut set = BTreeSet::new();
        for pattern in paths {
            let pattern = format!(
                "{}/{}",
                glob::Pattern::escape(&cwd.to_string_lossy()),
                pattern
            );
            let Ok(matches) = glob::glob(&pattern) else {
                continue;
            };
            for path in matches.flatten().filter(|path| path.is_file()) {
                set.insert(path);
            }
        }
        let mut hasher = Sha256::new();
        let mut found = false;
        for path in set {
            hasher.update(std::fs::read(&path).unwrap());
            found = true;
        }
        found.then(|| format!("{}\t{:x}", cwd.display(), hasher.finalize()))
    }

    #[test]
    fn a_project_without_prompts_needs_no_consent() {
        let dir = tempfile::tempdir().unwrap();
        assert!(signature(dir.path()).is_none());
        assert!(ensure_trusted(dir.path()).is_ok());
    }

    #[test]
    fn prompts_gate_the_project_until_trusted() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("AGENTS.md"), "be nice").unwrap();
        let skill = dir.path().join(".claude/skills/review");
        std::fs::create_dir_all(&skill).unwrap();
        std::fs::write(skill.join("SKILL.md"), "review the diff").unwrap();

        let value = signature(dir.path()).expect("the project carries prompts");
        let refused = ensure_trusted(dir.path()).unwrap_err();
        assert_eq!(refused.code, codes::SESSION_NOT_TRUSTED);
        assert_eq!(
            refused
                .data
                .as_ref()
                .and_then(|data| data.get("signature"))
                .and_then(serde_json::Value::as_str),
            Some(value.as_str())
        );

        // A missing list trusts nothing; the signature on the list is consent.
        let file = dir.path().join("trusted.json");
        assert!(!is_trusted(&file, &value).unwrap());
        std::fs::write(
            &file,
            serde_json::to_vec(&vec!["elsewhere\t00".to_owned()]).unwrap(),
        )
        .unwrap();
        assert!(!is_trusted(&file, &value).unwrap());
        std::fs::write(&file, serde_json::to_vec(&vec![value.clone()]).unwrap()).unwrap();
        assert!(is_trusted(&file, &value).unwrap());

        // Another spelling of the same directory is the same project.
        let again = dir
            .path()
            .join(".")
            .join("..")
            .join(dir.path().file_name().unwrap());
        assert_eq!(signature(&again).as_deref(), Some(value.as_str()));

        // A changed prompt asks again.
        std::fs::write(dir.path().join("AGENTS.md"), "be kinder").unwrap();
        assert_ne!(signature(dir.path()).as_deref(), Some(value.as_str()));
    }

    /// Where the core's own check works, this one decides by the same value.
    #[test]
    fn the_signature_is_the_core_s() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("AGENTS.md"), "be nice").unwrap();
        let skill = dir.path().join(".sakana/skills/check");
        std::fs::create_dir_all(&skill).unwrap();
        std::fs::write(skill.join("SKILL.md"), "check it").unwrap();
        if let Some(core) = core_signature(dir.path()) {
            assert_eq!(signature(dir.path()).as_deref(), Some(core.as_str()));
        } else {
            // The core's globs miss every file on Windows; see the module notes.
            assert!(!cfg!(windows) || signature(dir.path()).is_some());
        }
    }
}
