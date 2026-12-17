//! The workspace file viewer's reads: directory listings and file contents.
//!
//! Reads are confined to roots the user opened — the recent projects and the
//! scratch workspace — so nothing a model prints can make the viewer show a
//! file outside a workspace.

use std::path::{Path, PathBuf};

use base64::Engine as _;
use serde::Serialize;
use serde_json::Value;

use crate::error::{codes, RpcError};
use crate::paths;
use crate::settings::{self, Settings};

/// The largest text file shown whole; larger ones are cut and flagged.
const TEXT_LIMIT: u64 = 2 * 1024 * 1024;
/// The largest image shown; larger ones are listed by name only.
const IMAGE_LIMIT: u64 = 8 * 1024 * 1024;

/// One entry of a directory listing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DirEntry {
    pub name: String,
    /// Absolute.
    pub path: String,
    pub is_dir: bool,
    /// Bytes, for a file.
    pub size: Option<u64>,
    /// Modification time, in epoch milliseconds.
    pub modified_ms: Option<u64>,
}

/// A file's contents for the viewer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct FileContent {
    /// Absolute.
    pub path: String,
    pub size: u64,
    /// Text contents, for a text file (possibly cut at `TEXT_LIMIT`).
    pub text: Option<String>,
    /// A `data:` URL, for an image within `IMAGE_LIMIT`.
    pub data_url: Option<String>,
    /// Whether the file is binary and shown neither way.
    pub binary: bool,
    pub truncated: bool,
}

/// The roots the viewer may read: every recent project and the scratch
/// workspace, resolved.
fn roots(settings: &Settings) -> Vec<PathBuf> {
    settings
        .recent_projects()
        .into_iter()
        .map(|project| PathBuf::from(project.path))
        .chain(settings::scratch_workspace().ok())
        .filter_map(|root| paths::normalize(&root).ok())
        .collect()
}

/// Whether `path`, resolved, lies under one of the viewer's roots.
fn allowed(path: &Path, settings: &Settings) -> Result<PathBuf, RpcError> {
    let path = paths::normalize(path)?;
    if roots(settings)
        .iter()
        .any(|root| paths::is_within(&path, root))
    {
        Ok(path)
    } else {
        Err(RpcError::invalid_path(
            path.display(),
            "outside every project opened in this app",
        ))
    }
}

/// List a directory, files and folders interleaved, sorted by name.
pub fn list_dir(path: &Path, settings: &Settings) -> Result<Vec<DirEntry>, RpcError> {
    let path = allowed(path, settings)?;
    if !path.is_dir() {
        return Err(RpcError::invalid_path(path.display(), "not a directory"));
    }
    // The object database is noise in a tree of source files, and so are the
    // transcripts the core keeps in a project's `.sakana`.
    let transcripts_here = path.file_name() == Some(std::ffi::OsStr::new(".sakana"));
    let mut entries: Vec<DirEntry> = std::fs::read_dir(&path)?
        .flatten()
        .filter(|entry| entry.file_name() != ".git")
        .filter(|entry| !(transcripts_here && entry.file_name() == "sessions"))
        .filter_map(|entry| {
            let meta = entry.metadata().ok()?;
            Some(DirEntry {
                name: entry.file_name().to_string_lossy().into_owned(),
                path: entry.path().display().to_string(),
                is_dir: meta.is_dir(),
                size: meta.is_file().then_some(meta.len()),
                modified_ms: meta
                    .modified()
                    .ok()
                    .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|since| u64::try_from(since.as_millis()).unwrap_or(u64::MAX)),
            })
        })
        .collect();
    // Folders first, then files, each by name.
    entries.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then_with(|| a.name.cmp(&b.name)));
    Ok(entries)
}

/// Read a file for the viewer: text as text, an image as a data URL.
pub fn read_file(path: &Path, settings: &Settings) -> Result<FileContent, RpcError> {
    let path = allowed(path, settings)?;
    let meta = std::fs::metadata(&path)?;
    if !meta.is_file() {
        return Err(RpcError::invalid_path(path.display(), "not a file"));
    }
    let size = meta.len();
    let mut content = FileContent {
        path: path.display().to_string(),
        size,
        text: None,
        data_url: None,
        binary: false,
        truncated: false,
    };
    let limit = if is_image(&path) {
        IMAGE_LIMIT
    } else {
        TEXT_LIMIT
    };
    if size > limit {
        // Too large to show whole; show what fits of a text file.
        content.truncated = true;
    }
    let bytes = read_prefix(&path, limit)?;
    if is_image(&path) {
        if size <= IMAGE_LIMIT {
            let mime = mime_of(&path).unwrap_or("application/octet-stream");
            content.data_url = Some(format!(
                "data:{mime};base64,{}",
                base64::engine::general_purpose::STANDARD.encode(bytes)
            ));
        } else {
            content.binary = true;
        }
        return Ok(content);
    }
    match String::from_utf8(bytes) {
        Ok(text) if !text.contains('\0') => {
            content.truncated = size > TEXT_LIMIT;
            content.text = Some(text);
        }
        _ => content.binary = true,
    }
    Ok(content)
}

/// A preview of a file the user is attaching to a message: the attachment's
/// description, plus the image itself when it is a small one.
pub fn preview_attachment(path: &Path) -> Result<Value, RpcError> {
    let attachment = sakanacode_core::attachments::inspect(path)?;
    let mut value = serde_json::to_value(&attachment)?;
    if attachment.is_image() && u64::from(attachment.size) <= IMAGE_LIMIT {
        let bytes = std::fs::read(path)?;
        let data_url = format!(
            "data:{};base64,{}",
            attachment.mime,
            base64::engine::general_purpose::STANDARD.encode(bytes)
        );
        if let Some(object) = value.as_object_mut() {
            object.insert("data_url".into(), Value::String(data_url));
        }
    }
    Ok(value)
}

fn is_image(path: &Path) -> bool {
    mime_of(path).is_some()
}

/// The image type a file name suggests, or `None` for anything else.
fn mime_of(path: &Path) -> Option<&'static str> {
    match path
        .extension()
        .and_then(|ext| ext.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("png") => Some("image/png"),
        Some("jpg" | "jpeg") => Some("image/jpeg"),
        Some("gif") => Some("image/gif"),
        Some("webp") => Some("image/webp"),
        Some("bmp") => Some("image/bmp"),
        Some("ico") => Some("image/x-icon"),
        Some("avif") => Some("image/avif"),
        Some("svg") => Some("image/svg+xml"),
        _ => None,
    }
}

/// An image file as a `data:` URL, for an attachment shown from history.
pub fn image_data_url(path: &Path) -> Result<Value, RpcError> {
    let meta = std::fs::metadata(path)?;
    if meta.len() > IMAGE_LIMIT {
        return Err(RpcError::new(
            codes::PATH_INVALID,
            format!("{} is too large to preview", path.display()),
        ));
    }
    let mime = mime_of(path).unwrap_or("application/octet-stream");
    let bytes = std::fs::read(path)?;
    Ok(serde_json::json!({
        "data_url": format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)),
        "size": meta.len(),
    }))
}

/// The first `limit` bytes of a file, read with a bound so a growing file
/// cannot stream forever.
fn read_prefix(path: &Path, limit: u64) -> Result<Vec<u8>, RpcError> {
    use std::io::Read as _;
    let file = std::fs::File::open(path)?;
    let mut bytes = Vec::new();
    file.take(limit).read_to_end(&mut bytes)?;
    Ok(bytes)
}
