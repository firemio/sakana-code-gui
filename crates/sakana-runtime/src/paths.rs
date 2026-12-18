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

/// Whether `path` is `root` or lies underneath it.
pub fn is_within(path: &Path, root: &Path) -> bool {
    path == root || path.starts_with(root)
}

/// The error for a path that is not an existing directory.
pub fn not_a_directory(path: &Path) -> RpcError {
    RpcError::invalid_path(path.display(), "not an existing directory")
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
