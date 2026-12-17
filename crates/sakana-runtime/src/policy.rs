//! The permission modes a session runs under, and the sandbox policy each
//! one binds.
//!
//! Ported from SakanaCode's `cli/src/spawn.rs` (Apache-2.0, Sakana AI K.K.),
//! so a GUI session confines the agent's tools exactly as the `sakana` CLI
//! does under the same `--permission-mode`.

use std::ffi::OsStr;
use std::io::Read;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use sakanacode_core::policy::Policy;

/// What the agent's file and shell tools may do. Kebab-case on the wire.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PermissionMode {
    /// Tools may read the workspace and `$HOME` (minus secrets); no writes.
    ReadOnly,
    /// Tools may also write inside the workspace (the default).
    #[default]
    WorkspaceWrite,
    /// No confinement at all.
    FullAccess,
}

impl PermissionMode {
    /// The CLI's spelling of the mode.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::ReadOnly => "read-only",
            Self::WorkspaceWrite => "workspace-write",
            Self::FullAccess => "full-access",
        }
    }
}

/// The GUI's confinement, on the core's basic policies: reads cover the
/// project and `$HOME` minus the secret floor (keys and credentials stay
/// unreadable), writes stay inside the project (`workspace-write`) or are
/// denied (`read-only`), and the network follows `allow_network`. `FullAccess`
/// is the explicit opt-out of all confinement.
pub fn policy_for(mode: PermissionMode, cwd: &Path, allow_network: bool) -> Policy {
    let network = network_allowed(mode, allow_network);
    match mode {
        PermissionMode::ReadOnly => Policy::read_only(workspace_roots(cwd)).allow_network(network),
        PermissionMode::WorkspaceWrite => {
            Policy::workspace_write(workspace_roots(cwd)).allow_network(network)
        }
        PermissionMode::FullAccess => Policy::full_access(),
    }
}

/// Whether sandboxed shell commands may reach the network: `allow_network`
/// is false under a network denial. The mode limits files, not the network,
/// except that full access is unconfined.
pub fn network_allowed(mode: PermissionMode, allow_network: bool) -> bool {
    allow_network || mode == PermissionMode::FullAccess
}

/// Write roots: the cwd widened to its enclosing project — the git repo top,
/// plus (for a linked worktree) the real gitdir and its commondir, since git
/// writes locks/objects there. Their hooks/config stay trapped by the policy.
pub fn workspace_roots(cwd: &Path) -> Vec<PathBuf> {
    let mut roots = vec![cwd.to_path_buf()];
    for ancestor in cwd.ancestors() {
        let dotgit = ancestor.join(".git");
        if dotgit.is_dir() {
            // Plain repo top-level.
            roots.push(ancestor.to_path_buf());
            break;
        }
        if dotgit.is_file() {
            // Linked worktree: `.git` is a "gitdir: <path>" pointer file.
            roots.push(ancestor.to_path_buf());
            roots.extend(linked_worktree_dirs(ancestor).into_iter().flatten());
            break;
        }
    }
    roots
}

/// The commondir and gitdir of the linked worktree checked out at `worktree`,
/// both resolved.
///
/// A workspace can hold any `.git` file, so its pointer is followed only when
/// git registered it: the gitdir is `<commondir>/worktrees/<name>`, the
/// commondir is a git directory, and the gitdir's `gitdir` file names this
/// checkout's `.git`. A submodule's gitdir names its checkout only in its
/// config, which is not read here, so it is not followed.
fn linked_worktree_dirs(worktree: &Path) -> Option<[PathBuf; 2]> {
    let worktree = worktree.canonicalize().ok()?;
    let pointer = read_small(&worktree.join(".git"))?;
    let gitdir = worktree
        .join(pointer.strip_prefix("gitdir:")?.trim())
        .canonicalize()
        .ok()?;
    // Both files hold a path, absolute or relative to the gitdir.
    let named_by = |file: &str| Some(gitdir.join(read_small(&gitdir.join(file))?.trim()));
    let common = named_by("commondir")?.canonicalize().ok()?;
    let backlink = named_by("gitdir")?;
    let registered = gitdir.parent() == Some(common.join("worktrees").as_path())
        && common.join("HEAD").is_file()
        && common.join("objects").is_dir()
        && backlink.file_name() == Some(OsStr::new(".git"))
        && backlink.parent()?.canonicalize().ok()? == worktree;
    // The policy traps hooks and config only in a root it can tell is a git
    // directory. A bare repository's is not, so its directories stay out.
    let trapped =
        |dir: &PathBuf| !Policy::workspace_write([dir.clone()]).check_write(&dir.join("config"));
    (registered && trapped(&common) && trapped(&gitdir)).then_some([common, gitdir])
}

/// The text of a regular file of at most [`POINTER_FILE_LIMIT`] bytes.
///
/// The files read for a `.git` pointer are workspace content: a FIFO there
/// must not block startup, and a huge file must not be read whole. The kind
/// is checked on the opened handle, which is the file that is then read.
fn read_small(path: &Path) -> Option<String> {
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::custom_flags(&mut options, libc::O_NONBLOCK);
    let file = options.open(path).ok()?;
    if !file.metadata().ok()?.is_file() {
        return None;
    }
    let mut text = String::new();
    file.take(POINTER_FILE_LIMIT + 1)
        .read_to_string(&mut text)
        .ok()?;
    u64::try_from(text.len())
        .is_ok_and(|len| len <= POINTER_FILE_LIMIT)
        .then_some(text)
}

/// Room for one path line: `PATH_MAX` is 4096 on Linux.
const POINTER_FILE_LIMIT: u64 = 8 * 1024;

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(tag: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!(
            "sakana-gui-policy-{tag}-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        let _ = std::fs::remove_dir_all(&p);
        std::fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn full_access_is_unconfined() {
        let p = policy_for(PermissionMode::FullAccess, Path::new("/w"), false);
        assert!(p.is_unrestricted());
        assert!(p.check_write(Path::new("/etc/hosts")));
        assert!(network_allowed(PermissionMode::FullAccess, false));
    }

    /// Read-only reads the workspace and refuses every write. Real
    /// directories, since the policy judges absolute paths.
    #[test]
    fn read_only_denies_all_writes() {
        let dir = tempfile::tempdir().unwrap();
        let p = policy_for(PermissionMode::ReadOnly, dir.path(), true);
        assert!(p.check_read(&dir.path().join("a")));
        assert!(!p.check_write(&dir.path().join("a")));
        assert!(!network_allowed(PermissionMode::ReadOnly, false));
    }

    /// Workspace-write may write inside the workspace and nowhere else.
    #[test]
    fn policy_confines_writes_to_the_workspace() {
        let dir = tempfile::tempdir().unwrap();
        let elsewhere = tempfile::tempdir().unwrap();
        let p = policy_for(PermissionMode::WorkspaceWrite, dir.path(), true);
        assert!(!p.is_unrestricted());
        assert!(p.check_write(&dir.path().join("file.txt")));
        assert!(!p.check_write(&elsewhere.path().join("file.txt")));
    }

    /// A session rooted in a SUBDIRECTORY of a plain repo may write at the
    /// repo top, where git locks its index.
    #[test]
    fn roots_widen_to_enclosing_git_repo() {
        let repo = tmp("plainrepo");
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        let sub = repo.join("crates").join("gui");
        std::fs::create_dir_all(&sub).unwrap();

        let p = policy_for(PermissionMode::WorkspaceWrite, &sub, true);
        assert!(p.check_write(&repo.join(".git").join("index.lock")));
        assert!(p.check_read(&repo.join("crates").join("core").join("lib.rs")));
        let _ = std::fs::remove_dir_all(&repo);
    }

    /// Pointer files are workspace content: only a small regular file is read.
    #[test]
    fn pointer_files_are_read_only_when_small_and_regular() {
        let dir = tempfile::tempdir().unwrap();
        let file = |name: &str| dir.path().join(name);

        std::fs::write(file("pointer"), "gitdir: elsewhere\n").unwrap();
        assert_eq!(read_small(&file("pointer")).unwrap(), "gitdir: elsewhere\n");

        let limit = usize::try_from(POINTER_FILE_LIMIT).unwrap();
        std::fs::write(file("full"), "a".repeat(limit)).unwrap();
        std::fs::write(file("large"), "a".repeat(limit + 1)).unwrap();
        assert!(read_small(&file("full")).is_some());
        assert!(read_small(&file("large")).is_none());
        assert!(read_small(dir.path()).is_none());
        assert!(read_small(&file("missing")).is_none());
    }

    #[test]
    fn modes_serialize_in_kebab_case() {
        for (mode, word) in [
            (PermissionMode::ReadOnly, "read-only"),
            (PermissionMode::WorkspaceWrite, "workspace-write"),
            (PermissionMode::FullAccess, "full-access"),
        ] {
            assert_eq!(serde_json::to_string(&mode).unwrap(), format!("\"{word}\""));
            assert_eq!(mode.as_str(), word);
        }
    }
}
