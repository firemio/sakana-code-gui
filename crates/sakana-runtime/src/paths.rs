//! Path handling shared by the runtime's methods.

use std::path::{Path, PathBuf};

use crate::error::RpcError;

/// Resolve an existing path to its absolute canonical form.
///
/// Canonical, so one directory reached by different spellings (a symlink, a
/// different case on Windows, `..`) is one project: the session index keys
/// rows by the canonical path. Without Windows' `\\?\` verbatim prefix, which
/// shells and some tools reject.
pub fn normalize(path: &Path) -> Result<PathBuf, RpcError> {
    dunce::canonicalize(path).map_err(|error| RpcError::invalid_path(path.display(), error))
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
    fn plain_drops_the_verbatim_prefix() {
        let verbatim = Path::new(r"\\?\C:\work\app");
        assert!(verbatim.display().to_string().starts_with(r"\\?\"));
        assert_eq!(plain(verbatim), PathBuf::from(r"C:\work\app"));
        // A path that cannot do without the prefix keeps it.
        let unsimplifiable = Path::new(r"\\?\C:\work\..\app");
        assert_eq!(plain(unsimplifiable), unsimplifiable);
        // A path without the prefix is returned as it is.
        let already = Path::new(if cfg!(windows) { r"C:\work" } else { "/work" });
        assert_eq!(plain(already), already);
    }
}
