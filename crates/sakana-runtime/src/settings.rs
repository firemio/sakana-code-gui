//! The GUI's own persisted state, in `$SAKANA_HOME/gui/settings.json`.
//!
//! The runtime treats it as one JSON object and stores whatever the frontend
//! writes (merge-patch semantics, RFC 7386: `null` deletes a key), so a new
//! frontend setting needs no runtime change. Only the keys the runtime itself
//! reads — the recent projects — have accessors here.

use std::path::PathBuf;

use serde_json::{Map, Value};

use crate::error::{codes, RpcError};

/// Where the GUI keeps its files under `$SAKANA_HOME`.
const GUI_DIR: &str = "gui";
const SETTINGS_FILE: &str = "settings.json";

/// The persisted GUI settings.
#[derive(Debug, Clone, Default)]
pub struct Settings {
    data: Map<String, Value>,
    path: Option<PathBuf>,
}

impl Settings {
    /// Load the settings, or start empty when the file is missing or damaged
    /// (a damaged file is left alone for the next successful write to replace).
    pub fn load() -> Self {
        let path = settings_path();
        let data = path
            .as_deref()
            .and_then(|path| std::fs::read(path).ok())
            .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
            .and_then(|value| match value {
                Value::Object(map) => Some(map),
                _ => None,
            })
            .unwrap_or_default();
        Self { data, path }
    }

    /// The settings as a JSON object.
    pub fn get(&self) -> &Map<String, Value> {
        &self.data
    }

    /// Apply a JSON merge patch and persist the result.
    pub fn merge_patch(&mut self, patch: &Value) -> Result<&Map<String, Value>, RpcError> {
        let Value::Object(patch) = patch else {
            return Err(RpcError::invalid_params("settings.set expects an object"));
        };
        let mut next = self.data.clone();
        merge(&mut next, patch);
        self.write(next)?;
        Ok(&self.data)
    }

    /// The projects the user added, most recent first.
    pub fn recent_projects(&self) -> Vec<RecentProject> {
        self.data
            .get("recentProjects")
            .and_then(Value::as_array)
            .map(|list| {
                list.iter()
                    .filter_map(|entry| serde_json::from_value(entry.clone()).ok())
                    .collect()
            })
            .unwrap_or_default()
    }

    fn write(&mut self, next: Map<String, Value>) -> Result<(), RpcError> {
        if let Some(path) = &self.path {
            let parent = path
                .parent()
                .ok_or_else(|| RpcError::new(codes::IO, "settings file has no parent directory"))?;
            std::fs::create_dir_all(parent)?;
            // Atomic replace: a crash mid-write must not leave the settings
            // unreadable.
            let tmp = path.with_extension("json.tmp");
            std::fs::write(&tmp, serde_json::to_vec_pretty(&next)?)?;
            std::fs::rename(&tmp, path)?;
        }
        self.data = next;
        Ok(())
    }
}

/// One entry of the recent-projects list.
#[derive(Debug, Clone, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
pub struct RecentProject {
    /// The workspace directory, absolute.
    pub path: String,
    /// The display name; the directory's own name by default.
    #[serde(default)]
    pub name: Option<String>,
    /// When the project was last opened, in epoch milliseconds.
    #[serde(default)]
    pub last_opened_ms: Option<u64>,
}

/// The directory the GUI keeps its files in, when `$SAKANA_HOME` resolves.
pub fn gui_dir() -> Option<PathBuf> {
    sakanacode_core::project_config::global_config_dir().map(|dir| dir.join(GUI_DIR))
}

/// The directory ad-hoc chats run in (created on first use).
///
/// A chat is not bound to a project the user picked, but the agent still
/// needs a working directory, so chats share one scratch workspace next to
/// the other GUI state.
pub fn scratch_workspace() -> Result<PathBuf, RpcError> {
    let dir = gui_dir()
        .ok_or_else(|| RpcError::new(codes::IO, "no home folder for $SAKANA_HOME"))?
        .join("scratch");
    std::fs::create_dir_all(&dir)?;
    crate::paths::normalize(&dir)
}

fn settings_path() -> Option<PathBuf> {
    gui_dir().map(|dir| dir.join(SETTINGS_FILE))
}

/// RFC 7386 merge patch: keys set to `null` are removed, nested objects are
/// merged, anything else replaces.
fn merge(target: &mut Map<String, Value>, patch: &Map<String, Value>) {
    for (key, value) in patch {
        match value {
            Value::Null => {
                target.remove(key);
            }
            Value::Object(nested) => match target.get_mut(key) {
                Some(Value::Object(existing)) => merge(existing, nested),
                _ => {
                    target.insert(key.clone(), Value::Object(nested.clone()));
                }
            },
            other => {
                target.insert(key.clone(), other.clone());
            }
        }
    }
}

impl std::fmt::Display for Settings {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", Value::Object(self.data.clone()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// Nested objects merge, null deletes, and scalars replace.
    #[test]
    fn merge_patch_follows_rfc_7386() {
        let mut target = json!({"a": {"x": 1, "y": 2}, "b": 1, "keep": true});
        let Value::Object(map) = &mut target else {
            unreachable!()
        };
        let Value::Object(patch) = json!({"a": {"y": null, "z": 3}, "b": [1], "c": "new"}) else {
            unreachable!()
        };
        merge(map, &patch);
        assert_eq!(
            target,
            json!({"a": {"x": 1, "z": 3}, "b": [1], "keep": true, "c": "new"})
        );
    }

    /// A missing file reads as empty settings and a bad entry is skipped.
    #[test]
    fn empty_settings_have_no_projects() {
        let settings = Settings::default();
        assert!(settings.recent_projects().is_empty());
        let Value::Object(mut map) = json!({"recentProjects": [{"path": "/p"}, {"nope": 1}]})
        else {
            unreachable!()
        };
        map.get_mut("recentProjects").unwrap();
        let settings = Settings {
            data: map,
            path: None,
        };
        assert_eq!(settings.recent_projects().len(), 1);
    }
}
