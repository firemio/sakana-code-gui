//! Path handling shared by the runtime's methods.

use std::path::{Path, PathBuf};

use crate::error::RpcError;

/// How long to wait out another program's hold on a file, and between tries.
const HOLD_LIMIT: std::time::Duration = std::time::Duration::from_millis(600);
const HOLD_PAUSE: std::time::Duration = std::time::Duration::from_millis(25);

/// `attempt` again and again while only another program's momentary hold
/// stands in the way — an antivirus going over what was just written, an
/// indexer — for about half a second in all. Anything else, success or
/// failure, returns at once.
pub fn patiently<T>(mut attempt: impl FnMut() -> std::io::Result<T>) -> std::io::Result<T> {
    let started = std::time::Instant::now();
    loop {
        match attempt() {
            Err(error) if held(&error) && started.elapsed() < HOLD_LIMIT => {
                std::thread::sleep(HOLD_PAUSE)
            }
            other => return other,
        }
    }
}

/// Whether the OS says another program holds the file without sharing:
/// Windows' `ERROR_SHARING_VIOLATION` and `ERROR_LOCK_VIOLATION`.
fn held(error: &std::io::Error) -> bool {
    cfg!(windows) && matches!(error.raw_os_error(), Some(32 | 33))
}

/// Resolve an existing path to its absolute canonical form.
///
/// Canonical, so one directory reached by different spellings (a symlink, a
/// different case on Windows, `..`) is one project: the session index keys
/// rows by the canonical path. Without Windows' `\\?\` verbatim prefix, which
/// shells and some tools reject.
pub fn normalize(path: &Path) -> Result<PathBuf, RpcError> {
    patiently(|| dunce::canonicalize(path))
        .map_err(|error| RpcError::invalid_path(path.display(), error))
}

/// A path as the user spells it: Windows' `\\?\` verbatim prefix removed,
/// when that leaves the same file. The core's index keeps canonical paths,
/// prefix and all; the GUI groups sessions by the path it opened the project
/// with.
pub fn plain(path: &Path) -> PathBuf {
    dunce::simplified(path).to_path_buf()
}

/// Resolve a path that need not exist yet to an absolute, lexically cleaned
/// form.
pub fn absolute(path: &Path) -> Result<PathBuf, RpcError> {
    let absolute =
        std::path::absolute(path).map_err(|error| RpcError::invalid_path(path.display(), error))?;
    Ok(path_clean::clean(&absolute))
}

/// Resolve a path that need not exist yet the way an existing one is
/// resolved: absolute and clean, then — as far as the disk can say — through
/// the nearest ancestor that exists, canonically, with the rest appended as
/// spelled.
///
/// A folder reached by another spelling — a symlink, another case or a short
/// name on Windows — then is where it really is, and what is new under it
/// lies in a project, or outside it, whichever way the path was written.
pub fn resolve(path: &Path) -> Result<PathBuf, RpcError> {
    let mut missing = Vec::new();
    let mut ancestor = absolute(path)?;
    loop {
        if let Ok(mut real) = normalize(&ancestor) {
            real.extend(missing.into_iter().rev());
            return Ok(real);
        }
        match (ancestor.parent(), ancestor.file_name()) {
            (Some(parent), Some(name)) => {
                let parent = parent.to_path_buf();
                missing.push(name.to_owned());
                ancestor = parent;
            }
            // Not even the root is there.
            _ => {
                return Err(RpcError::invalid_path(
                    path.display(),
                    "nothing along the path exists",
                ))
            }
        }
    }
}

/// Whether `path` is `root` or lies underneath it.
pub fn is_within(path: &Path, root: &Path) -> bool {
    path == root || path.starts_with(root)
}

/// The error for a path that is not an existing directory.
pub fn not_a_directory(path: &Path) -> RpcError {
    RpcError::invalid_path(path.display(), "not an existing directory")
}

/// The same folder spelled another way than it is on disk: through a symlink
/// beside it — or, where making one takes a privilege (Windows, which does
/// not mind the case), in capitals.
#[cfg(test)]
pub(crate) fn alias(target: &Path) -> PathBuf {
    #[cfg(unix)]
    let alias = {
        let alias = target.with_file_name("alias");
        std::os::unix::fs::symlink(target, &alias).unwrap();
        alias
    };
    #[cfg(windows)]
    let alias = PathBuf::from(target.display().to_string().to_uppercase());
    alias
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain_leaves_a_plain_path_alone() {
        let path = Path::new(if cfg!(windows) { r"C:\work" } else { "/work" });
        assert_eq!(plain(path), path);
    }

    /// The verbatim prefix is Windows'; elsewhere there is nothing to drop.
    #[test]
    #[cfg(windows)]
    fn plain_drops_the_verbatim_prefix() {
        let verbatim = Path::new(r"\\?\C:\work\app");
        assert!(verbatim.display().to_string().starts_with(r"\\?\"));
        assert_eq!(plain(verbatim), PathBuf::from(r"C:\work\app"));
        // A path that cannot do without the prefix keeps it.
        let unsimplifiable = Path::new(r"\\?\C:\work\..\app");
        assert_eq!(plain(unsimplifiable), unsimplifiable);
    }

    /// A path that is not there yet resolves through the nearest folder that
    /// is, so the same folder spelled another way is one path.
    #[test]
    fn what_is_not_there_yet_resolves_through_what_is() {
        let dir = tempfile::tempdir().unwrap();
        let project = dir.path().join("project");
        std::fs::create_dir(&project).unwrap();
        let real = normalize(&project).unwrap();
        let alias = alias(&project);
        let new = Path::new("src").join("new.rs");
        assert!(!alias.join(&new).exists());
        assert_eq!(resolve(&alias.join(&new)).unwrap(), real.join(&new));
        // With folders missing on the way.
        assert_eq!(
            resolve(&alias.join("deep/er/new.rs")).unwrap(),
            real.join("deep/er/new.rs")
        );
        // What exists resolves as ever.
        std::fs::write(project.join("note.txt"), "x").unwrap();
        assert_eq!(
            resolve(&alias.join("note.txt")).unwrap(),
            normalize(&project.join("note.txt")).unwrap()
        );
        // A relative path resolves from here.
        assert!(is_within(
            &resolve(Path::new("src/new.rs")).unwrap(),
            &absolute(Path::new(".")).unwrap()
        ));
    }

    #[test]
    #[cfg(windows)]
    fn normalize_waits_out_a_momentary_hold() {
        use std::os::windows::fs::OpenOptionsExt as _;
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("fresh.txt");
        std::fs::write(&file, "just written").unwrap();
        // Held without sharing, the way a scanner holds a file for a moment.
        let held = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&file)
            .unwrap();
        let waiter = {
            let file = file.clone();
            std::thread::spawn(move || normalize(&file))
        };
        std::thread::sleep(std::time::Duration::from_millis(200));
        drop(held);
        assert_eq!(
            waiter.join().unwrap().unwrap(),
            dunce::canonicalize(&file).unwrap()
        );
        // A path that is not there is still refused at once.
        assert!(normalize(&dir.path().join("absent.txt")).is_err());
    }
}
