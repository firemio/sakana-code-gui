//! Projects: the workspaces the user opened, and what to show about each.

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Serialize;

use crate::error::RpcError;
use crate::paths;
use crate::settings::Settings;

/// How long a project's `git` probe may take before the tree gives up on it.
const GIT_TIMEOUT: Duration = Duration::from_secs(3);

/// A workspace the user opened.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ProjectInfo {
    /// Absolute.
    pub path: String,
    /// The directory's own name.
    pub name: String,
    /// Whether the directory still exists.
    pub exists: bool,
    pub is_git_repo: bool,
    /// The checked-out branch, for a repository.
    pub branch: Option<String>,
    /// Repository prompt files (`AGENTS.md`, skills) whose contents decide
    /// whether opening a session here asks for trust.
    pub prompt_files: Vec<String>,
}

/// The recent projects, most recent first.
pub async fn list(settings: &Settings) -> Vec<ProjectInfo> {
    join_all(
        settings
            .recent_projects()
            .iter()
            .map(|project| inspect(PathBuf::from(&project.path), project.name.clone())),
    )
    .await
}

/// Look at one directory, without recording it.
pub async fn look_at(settings: &Settings, path: &Path) -> Result<ProjectInfo, RpcError> {
    let path = normalize_dir(path)?;
    let name = settings
        .recent_projects()
        .into_iter()
        .find(|project| same_dir(&project.path, &path))
        .and_then(|project| project.name);
    Ok(inspect(path, name).await)
}

/// Record `path` as opened, at the front of the recent list.
pub async fn add(settings: &mut Settings, path: &Path) -> Result<ProjectInfo, RpcError> {
    let path = normalize_dir(path)?;
    let mut recent = settings.recent_projects();
    let name = recent
        .iter()
        .find(|project| same_dir(&project.path, &path))
        .and_then(|project| project.name.clone());
    recent.retain(|project| !same_dir(&project.path, &path));
    recent.insert(
        0,
        crate::settings::RecentProject {
            path: path.display().to_string(),
            name,
            last_opened_ms: Some(now_ms()),
        },
    );
    let info = inspect(path.clone(), recent[0].name.clone()).await;
    settings.merge_patch(&serde_json::json!({ "recentProjects": recent }))?;
    Ok(info)
}

/// Forget a project (its sessions stay on disk).
pub fn remove(settings: &mut Settings, path: &Path) -> Result<(), RpcError> {
    let path = normalize_dir(path)?;
    let recent: Vec<_> = settings
        .recent_projects()
        .into_iter()
        .filter(|project| !same_dir(&project.path, &path))
        .collect();
    settings.merge_patch(&serde_json::json!({ "recentProjects": recent }))?;
    Ok(())
}

/// The repository prompt files a workspace carries, relative to it (the
/// core's own list: what a trust decision covers).
pub fn prompt_files(cwd: &Path) -> Vec<String> {
    let mut files = Vec::new();
    for name in ["AGENTS.md", "CLAUDE.md"] {
        if cwd.join(name).is_file() {
            files.push(name.to_owned());
        }
    }
    for skills in [
        ".agents/skills",
        ".claude/skills",
        ".codex/skills",
        ".sakana/skills",
    ] {
        let Ok(entries) = std::fs::read_dir(cwd.join(skills)) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = format!("{skills}/{}/SKILL.md", entry.file_name().to_string_lossy());
            if cwd.join(&path).is_file() {
                files.push(path);
            }
        }
    }
    files.sort();
    files
}

fn normalize_dir(path: &Path) -> Result<PathBuf, RpcError> {
    let path = paths::normalize(path)?;
    if !path.is_dir() {
        return Err(RpcError::invalid_path(
            path.display(),
            "not an existing directory",
        ));
    }
    Ok(path)
}

/// Whether two spellings name the same directory (a failed resolve is a no).
fn same_dir(a: &str, b: &Path) -> bool {
    paths::normalize(Path::new(a)).is_ok_and(|a| a == b)
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|since| u64::try_from(since.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

/// What a directory is: a git repository on some branch, with which prompts.
async fn inspect(path: PathBuf, name: Option<String>) -> ProjectInfo {
    let exists = path.is_dir();
    let branch = if exists {
        git_branch(&path).await
    } else {
        None
    };
    ProjectInfo {
        name: name.unwrap_or_else(|| {
            path.file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_else(|| path.display().to_string())
        }),
        is_git_repo: branch.is_some() || (exists && path.join(".git").exists()),
        prompt_files: if exists {
            prompt_files(&path)
        } else {
            Vec::new()
        },
        path: path.display().to_string(),
        exists,
        branch,
    }
}

/// The checked-out branch, or `None` when git is missing, slow, or unwilling:
/// the tree must never wait on it.
async fn git_branch(path: &Path) -> Option<String> {
    let output = tokio::time::timeout(GIT_TIMEOUT, async {
        tokio::process::Command::new("git")
            .arg("-C")
            .arg(path)
            .args(["rev-parse", "--abbrev-ref", "HEAD"])
            .stdin(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .kill_on_drop(true)
            .output()
            .await
    })
    .await;
    match output {
        Ok(Ok(output)) if output.status.success() => {
            let text = String::from_utf8_lossy(&output.stdout);
            let line = text.lines().next()?.trim();
            (!line.is_empty()).then(|| line.to_owned())
        }
        _ => None,
    }
}

/// Run every probe at once; the slowest repository bounds the list.
async fn join_all<F>(probes: impl IntoIterator<Item = F>) -> Vec<ProjectInfo>
where
    F: std::future::Future<Output = ProjectInfo>,
{
    futures::future::join_all(probes).await
}
