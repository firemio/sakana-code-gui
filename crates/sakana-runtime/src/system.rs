//! The environment report: what the `sakana doctor` command says, shaped for
//! a settings page.

use std::path::PathBuf;

use sakanacode_core::middleware;
use sakanacode_core::policy::Policy;
use serde::Serialize;

use crate::policy::{self, PermissionMode};
use crate::sessions::snapshot;

/// How the machine stands: where state lives, and what the sandbox does.
#[derive(Debug, Clone, Serialize)]
pub struct SystemStatus {
    pub platform: String,
    pub arch: String,
    /// `$SAKANA_HOME`, when it resolves.
    pub sakana_home: Option<String>,
    /// The session index's path, or `in-memory` when it would not open.
    pub session_store: String,
    /// The active provider's id.
    pub provider: String,
    pub sandbox: SandboxStatus,
    /// Whether the `SAKANA_MIDDLEWARE` switch turned every module off.
    pub middleware_disabled_by_env: bool,
    pub middleware: Vec<MiddlewareEntry>,
}

/// What confines shell commands here.
#[derive(Debug, Clone, Serialize)]
pub struct SandboxStatus {
    /// The backend's name, proven by running a command under it.
    pub backend: Option<String>,
    /// Why it could not be proven, when it could not.
    pub error: Option<String>,
    /// What `workspace-write` asks for that this host does not give.
    pub warning: Option<String>,
    /// Whether `read-only` and `workspace-write` bind any sandbox at all:
    /// `false` means only `full-access` sessions can run shell commands.
    pub enforced: bool,
}

/// One middleware module and whether it is active.
#[derive(Debug, Clone, Serialize)]
pub struct MiddlewareEntry {
    pub id: String,
    pub description: String,
    /// Where it came from: `builtin`, or its manifest's path.
    pub source: String,
    pub enabled: bool,
    /// Why a module that should be active is not, with its error code.
    pub error: Option<MiddlewareError>,
}

/// A module that failed to load.
#[derive(Debug, Clone, Serialize)]
pub struct MiddlewareError {
    pub code: String,
    pub message: String,
}

/// Gather the report. `probe_dir` is where the sandbox is proven (the scratch
/// workspace, or any existing directory).
pub async fn status(store_path: Option<PathBuf>, probe_dir: &std::path::Path) -> SystemStatus {
    let probe_dir = if probe_dir.is_dir() {
        probe_dir.to_path_buf()
    } else {
        std::env::temp_dir()
    };
    let workspace = policy::policy_for(PermissionMode::WorkspaceWrite, &probe_dir, true);
    let sandbox = probe(&workspace, &probe_dir).await;
    let middleware = middleware_entries();
    SystemStatus {
        platform: std::env::consts::OS.to_owned(),
        arch: std::env::consts::ARCH.to_owned(),
        sakana_home: sakanacode_core::project_config::global_config_dir()
            .map(|dir| dir.display().to_string()),
        session_store: store_path
            .map(|path| path.display().to_string())
            .unwrap_or_else(|| "in-memory".to_owned()),
        provider: sakanacode_core::providers::active().id.clone(),
        sandbox,
        middleware_disabled_by_env: middleware_disabled_by_env(),
        middleware,
    }
}

/// Prove the sandbox the way a session would use it.
async fn probe(workspace: &Policy, probe_dir: &std::path::Path) -> SandboxStatus {
    let warning = sakanacode_core::sandbox::warning(workspace).map(|w| w.to_string());
    let (backend, error) = match sakanacode_core::sandbox::backend(workspace, probe_dir).await {
        Ok(name) => (Some(name), None),
        Err(error) => (None, Some(format!("{error:#}"))),
    };
    SandboxStatus {
        enforced: backend.is_some(),
        backend,
        error,
        warning,
    }
}

/// `SAKANA_MIDDLEWARE=0` (or `off`/`false`) turns every module off.
fn middleware_disabled_by_env() -> bool {
    std::env::var("SAKANA_MIDDLEWARE")
        .map(|value| {
            matches!(
                value.trim().to_ascii_lowercase().as_str(),
                "0" | "off" | "false"
            )
        })
        .unwrap_or(false)
}

/// The built-in and user modules with their load status.
fn middleware_entries() -> Vec<MiddlewareEntry> {
    let reports = middleware::reload_user_middlewares();
    // The rebuild leaves the GUI's own hook out. Back it goes — and out of
    // this list, which is of the modules a user may switch off.
    snapshot::register();
    let mut entries: Vec<MiddlewareEntry> = middleware::registered_middlewares()
        .into_iter()
        .filter(|info| info.id != snapshot::ID)
        .map(|info| MiddlewareEntry {
            enabled: true,
            error: None,
            id: info.id,
            description: info.description,
            source: info.source,
        })
        .collect();
    for report in reports {
        if entries
            .iter()
            .any(|entry| Some(&entry.id) == report.module_id.as_ref())
        {
            continue;
        }
        let error = report.error.map(|error| {
            // The error's own serialization carries its code.
            let code = serde_json::to_value(&error)
                .ok()
                .and_then(|value| value["code"].as_str().map(str::to_owned))
                .unwrap_or_else(|| "module.invalid".to_owned());
            MiddlewareError {
                code,
                message: error.to_string(),
            }
        });
        entries.push(MiddlewareEntry {
            id: report
                .module_id
                .clone()
                .unwrap_or_else(|| report.manifest_path.display().to_string()),
            description: String::new(),
            source: report.manifest_path.display().to_string(),
            enabled: error.is_none(),
            error,
        });
    }
    entries.sort_by(|a, b| a.id.cmp(&b.id));
    entries
}
