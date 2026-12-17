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
