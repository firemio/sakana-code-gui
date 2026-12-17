//! How a conversation is bound to the core: the model client, the sandbox
//! policy, and the engine.
//!
//! This is the seam the `sakana` CLI builds in `cli/src/spawn.rs` and the
//! official GUI drives in-process. Everything here is bound at spawn, so a
//! mid-session change is a resume under a new [`AgentState`] (see
//! `sessions::Sessions::reconfigure`).

use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::{Deserialize, Serialize};

use sakanacode_core::agent::{AgentState, UiKind};
use sakanacode_core::client::LlmClient;
use sakanacode_core::engine::EngineBuilder;
use sakanacode_core::project_config::{global_config_path, load_runtime_section};
use sakanacode_core::session::store::SessionStore;

use crate::error::{codes, RpcError};
use crate::policy::{self, PermissionMode};

/// What the user chose for a session. Every field is optional: unset fields
/// follow the environment, the user config, and the saved `/model` pick, in
/// that order, exactly as the CLI resolves them.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct SessionConfig {
    /// The model id; unset follows the default.
    pub model: Option<String>,
    /// The reasoning effort; unset follows the model's first level.
    pub effort: Option<String>,
    /// What the agent's tools may do.
    pub permission_mode: PermissionMode,
    /// Keep sandboxed shell commands off the network.
    pub deny_network: bool,
    /// Attach the provider's web-search tool; unset follows the user config.
    pub web_search: Option<bool>,
    /// `builtin`, or a Wasm engine's manifest path (an optional `wasm:` prefix
    /// is accepted; relative paths resolve against the workspace).
    pub engine: Option<String>,
}

impl Default for SessionConfig {
    fn default() -> Self {
        Self {
            model: None,
            effort: None,
            permission_mode: PermissionMode::WorkspaceWrite,
            deny_network: false,
            web_search: None,
            engine: None,
        }
    }
}

/// A [`SessionConfig`] after its unset fields were resolved.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct ResolvedConfig {
    /// The model id the client is built with.
    pub model: String,
    /// `None` only for a model that offers no efforts.
    pub reasoning_effort: Option<String>,
    pub permission_mode: PermissionMode,
    pub deny_network: bool,
    /// Whether sandboxed shell commands may reach the network.
    pub network: bool,
    pub web_search: bool,
    /// `builtin`, or the engine manifest's path.
    pub engine: String,
    /// What this host's sandbox does not give under the mode, if anything.
    pub sandbox_warning: Option<String>,
}

/// The engine a session runs on.
#[derive(Clone, Debug)]
pub struct EngineChoice {
    pub builder: EngineBuilder,
    pub label: String,
}

/// Resolve a config's engine into a spawnable builder, failing closed.
///
/// `None`, blank, or `builtin` is the built-in Rust engine. Anything else is
/// a Wasm engine manifest path — validated and compiled here, so a broken
/// module errors before any session spawns.
pub fn resolve_engine(engine: Option<&str>, cwd: &Path) -> Result<EngineChoice, RpcError> {
    let raw = engine.map(str::trim).unwrap_or("builtin");
    if raw.is_empty() || raw == "builtin" {
        return Ok(EngineChoice {
            builder: EngineBuilder::builtin(),
            label: "builtin".to_owned(),
        });
    }
    let raw = raw.strip_prefix("wasm:").unwrap_or(raw);
    let manifest = if Path::new(raw).is_absolute() {
        PathBuf::from(raw)
    } else {
        cwd.join(raw)
    };
    match EngineBuilder::checked_wasm(&manifest) {
        Ok(builder) => Ok(EngineChoice {
            builder,
            label: manifest.display().to_string(),
        }),
        Err(report) => {
            let name = report
                .module_id
                .unwrap_or_else(|| manifest.display().to_string());
            let error = report.error.map_or_else(String::new, |e| format!("{e}"));
            Err(RpcError::new(
                codes::ENGINE_INVALID,
                format!(
                    "engine module {name} failed to load: {error} — validate it with \
                     `sakana module check {}`",
                    manifest.display()
                ),
            ))
        }
    }
}

/// Whether the provider's web-search tool is on by default: off only when
/// `[runtime.client] web_search = false` in the user config says so.
fn config_web_search() -> Option<bool> {
    #[derive(Default, Deserialize)]
    struct ClientConfig {
        web_search: Option<bool>,
    }
    global_config_path()
        .and_then(|path| load_runtime_section::<ClientConfig>(&path, "client").ok()?)
        .and_then(|config| config.web_search)
}

/// The saved `/model` pick, in `$SAKANA_HOME/state.json` (camelCase), which
/// the CLI's `/model` writes.
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ModelPrefs {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    reasoning_effort: Option<String>,
}

fn load_prefs() -> ModelPrefs {
    global_config_path()
        .and_then(|config| {
            let path = config.parent()?.join("state.json");
            std::fs::read_to_string(path).ok()
        })
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

/// Persist a model pick as the default for future sessions, CLI included.
pub fn save_model_pick(model: &str, effort: Option<&str>) -> Result<(), RpcError> {
    let path = global_config_path()
        .and_then(|config| config.parent().map(|dir| dir.join("state.json")))
        .ok_or_else(|| RpcError::new(codes::IO, "no home folder for $SAKANA_HOME"))?;
    let prefs = ModelPrefs {
        model: Some(model.to_owned()),
        reasoning_effort: effort.map(str::to_owned),
    };
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    // Atomic replace, so a crash mid-write never leaves the file unparseable.
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(&prefs)?)?;
    std::fs::rename(&tmp, &path)?;
    Ok(())
}

fn non_blank(value: Option<String>) -> Option<String> {
    value.filter(|v| !v.trim().is_empty())
}

/// The model a session with no explicit pick runs on: the first entry of the
/// model list, as the official GUI defaults, else the bundled default.
fn default_model() -> String {
    sakanacode_core::model_catalog::model_ids()
        .into_iter()
        .find(|id| !id.trim().is_empty())
        .unwrap_or_else(|| sakanacode_core::constants::llm_api::DEFAULT_MODEL.to_owned())
}

/// Resolve the model and effort: an explicit pick, then the environment, then
/// the saved pick, then the default. An effort the model does not accept is
/// dropped for the model's first level, since it would fail every request.
///
/// Returns the model, the effort, and whether a model was named at all.
pub fn resolve_model(
    explicit_model: Option<&str>,
    explicit_effort: Option<&str>,
) -> (String, Option<String>, bool) {
    let saved = load_prefs();
    let named = non_blank(explicit_model.map(str::to_owned))
        .or_else(|| non_blank(std::env::var("SAKANA_MODEL").ok()));
    let model_named = named.is_some();
    // The cached list can be older than the saved pick, so it never drops one.
    let model = named.or(saved.model).unwrap_or_else(default_model);
    let offered = sakanacode_core::model_catalog::reasoning_efforts(&model);
    let effort = non_blank(explicit_effort.map(str::to_owned))
        .or_else(|| non_blank(std::env::var("SAKANA_REASONING_EFFORT").ok()))
        .or(saved.reasoning_effort)
        .filter(|effort| offered.contains(effort))
        // Always explicit: `None` only for a model that offers no efforts.
        .or_else(|| offered.first().cloned());
    (model, effort, model_named)
}

impl SessionConfig {
    /// Resolve every unset field against the environment and user config.
    pub fn resolve(&self, cwd: &Path) -> Result<ResolvedConfig, RpcError> {
        let (model, reasoning_effort, _) =
            resolve_model(self.model.as_deref(), self.effort.as_deref());
        let engine = resolve_engine(self.engine.as_deref(), cwd)?;
        let policy = policy::policy_for(self.permission_mode, cwd, !self.deny_network);
        Ok(ResolvedConfig {
            model,
            reasoning_effort,
            permission_mode: self.permission_mode,
            deny_network: self.deny_network,
            network: policy::network_allowed(self.permission_mode, !self.deny_network),
            web_search: self.web_search.or_else(config_web_search).unwrap_or(true),
            engine: engine.label,
            sandbox_warning: sakanacode_core::sandbox::warning(&policy).map(|w| w.to_string()),
        })
    }

    /// The model client a session with this config runs on.
    pub fn client(&self, resolved: &ResolvedConfig) -> Result<LlmClient, RpcError> {
        let client = LlmClient::from_env().map_err(no_key)?;
        Ok(client
            .with_model(&resolved.model)
            .with_reasoning_effort(resolved.reasoning_effort.as_deref().unwrap_or_default())
            .with_web_search(resolved.web_search)
            .with_metadata([("client", "Sakana Code")])
            .with_retry())
    }
}

/// `from_env`'s "no API key" failure is a sign-in problem, not a bug.
fn no_key(error: anyhow::Error) -> RpcError {
    if format!("{error:#}").starts_with("no API key") {
        RpcError::new(codes::NOT_AUTHENTICATED, format!("{error:#}"))
    } else {
        RpcError::from(error)
    }
}

/// The agent state a conversation spawns or resumes with.
pub fn agent_state(
    client: LlmClient,
    cwd: &Path,
    engine: EngineChoice,
    resolved: &ResolvedConfig,
    store: Arc<SessionStore>,
) -> AgentState {
    AgentState::default_with_client(client)
        .with_ui_kind(&UiKind::Gui)
        .with_policy(policy::policy_for(
            resolved.permission_mode,
            cwd,
            !resolved.deny_network,
        ))
        .with_cwd(cwd)
        .with_engine_builder(engine.builder)
        .with_session_store(store)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Unset fields deserialize to their defaults, and a full config keeps
    /// every value.
    #[test]
    fn config_deserializes_with_defaults() {
        let empty: SessionConfig = serde_json::from_str("{}").unwrap();
        assert_eq!(empty, SessionConfig::default());
        assert_eq!(empty.permission_mode, PermissionMode::WorkspaceWrite);
        assert!(empty.web_search.is_none() && empty.model.is_none());

        let full: SessionConfig = serde_json::from_str(
            r#"{"model":"fugu-max","effort":"xhigh","permission_mode":"full-access",
                "deny_network":true,"web_search":false,"engine":"builtin"}"#,
        )
        .unwrap();
        assert_eq!(full.permission_mode, PermissionMode::FullAccess);
        assert_eq!(full.effort.as_deref(), Some("xhigh"));
        assert_eq!(full.web_search, Some(false));
    }

    /// A misspelled mode is rejected rather than silently defaulted.
    #[test]
    fn unknown_mode_is_an_error() {
        assert!(serde_json::from_str::<SessionConfig>(r#"{"permission_mode":"yolo"}"#).is_err());
    }

    /// `builtin` and a blank engine resolve to the built-in engine.
    #[test]
    fn builtin_engine_resolves() {
        for engine in [None, Some("builtin"), Some("  ")] {
            let choice = resolve_engine(engine, Path::new("/w")).expect("builtin resolves");
            assert_eq!(choice.label, "builtin");
            assert!(matches!(
                choice.builder.build().expect("builtin builds"),
                sakanacode_core::engine::EngineImpl::Builtin
            ));
        }
    }

    /// A broken engine module is an error up front, never a silent fallback.
    #[test]
    fn broken_engine_fails_closed() {
        let err = resolve_engine(Some("./nope/manifest.toml"), Path::new("/w"))
            .expect_err("missing manifest must fail");
        assert_eq!(err.code, codes::ENGINE_INVALID);
        assert!(
            err.message.contains("failed to load"),
            "got: {}",
            err.message
        );
    }

    /// A blank explicit pick is no pick, and an unsupported effort falls back
    /// to the model's first level.
    #[test]
    fn blanks_and_unsupported_efforts_are_dropped() {
        let (model, effort, named) = resolve_model(Some("  "), Some("  "));
        assert!(!named);
        assert!(effort.is_some(), "an unpicked model gets its first level");
        assert!(!model.is_empty());
        let (_, effort, _) = resolve_model(Some("fugu-max"), Some("not-a-level"));
        assert_eq!(effort.as_deref(), Some("high"));
    }
}
