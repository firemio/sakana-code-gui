//! The model catalog: what the picker lists, and the default it starts on.

use std::sync::Arc;

use sakanacode_core::model_catalog;
use sakanacode_core::providers;
use serde::Serialize;
use tokio::sync::Mutex;

use crate::auth;
use crate::config;
use crate::error::{codes, RpcError};

/// One model the picker offers.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct ModelInfo {
    pub id: String,
    /// The context window in tokens, when the endpoint reports one.
    pub context_window: Option<u64>,
    /// Whether the picker lists it first.
    pub is_preferred: bool,
    /// The reasoning efforts it accepts, in the provider's order.
    pub reasoning_efforts: Vec<String>,
}

/// The catalog as the frontend holds it.
#[derive(Clone, Debug, Serialize)]
pub struct ModelList {
    pub models: Vec<ModelInfo>,
    /// Where the list came from: `network` (fetched just now), `cache` (the
    /// last fetch on disk), or `fallback` (the bundled default).
    pub source: &'static str,
    /// The model a session with no pick runs on.
    pub default_model: String,
    /// Why the list is not fresh, when it is not.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// The catalog, and the fetch that refreshes it.
#[derive(Clone, Default)]
pub struct Models {
    refresh: Arc<Mutex<()>>,
}

impl Models {
    /// The list as last known, without touching the network.
    pub fn list(&self) -> ModelList {
        let ids = model_catalog::model_ids();
        if ids.is_empty() {
            return ModelList {
                models: sakanacode_core::constants::llm_api::FALLBACK_MODEL_LIST
                    .iter()
                    .map(|id| info(id))
                    .collect(),
                source: "fallback",
                default_model: default_model(),
                error: None,
            };
        }
        let models: Vec<ModelInfo> = ids.iter().map(|id| info(id)).collect();
        ModelList {
            models: preferred_first(models),
            source: "cache",
            default_model: default_model(),
            error: None,
        }
    }

    /// Fetch the provider's list, then return the catalog built from it.
    ///
    /// A failed fetch is not an error to the user: the picker still shows the
    /// last known list, with the reason attached.
    pub async fn refresh(&self) -> ModelList {
        // Two refreshes at once would race on the on-disk cache.
        let _serial = self.refresh.lock().await;
        let api_key = auth::api_key().unwrap_or_default();
        match model_catalog::refresh(&api_key).await {
            Ok(_) => ModelList {
                source: "network",
                ..self.list()
            },
            Err(error) => {
                let mut list = self.list();
                if list.source == "network" {
                    list.source = "cache";
                }
                if list.source == "fallback" {
                    list.error = Some(format!(
                        "could not fetch the model list: {error}; showing the bundled default"
                    ));
                } else {
                    list.error = Some(format!("could not refresh the model list: {error}"));
                }
                list
            }
        }
    }

    /// Remember a model pick as the default for future sessions.
    pub fn save_pick(&self, model: &str, effort: Option<&str>) -> Result<(), RpcError> {
        if !self.list().models.iter().any(|m| m.id == model) {
            return Err(RpcError::new(
                codes::INVALID_PARAMS,
                format!("{model} is not in the model list"),
            ));
        }
        config::save_model_pick(model, effort)
    }
}

/// What the catalog knows about one model id.
fn info(id: &str) -> ModelInfo {
    let metadata = model_catalog::lookup(id);
    ModelInfo {
        id: id.to_owned(),
        context_window: metadata.as_ref().and_then(|m| m.context_window),
        is_preferred: model_catalog::is_preferred(id),
        reasoning_efforts: model_catalog::reasoning_efforts(id),
    }
}

/// The picker lists only a family's representative, preferred models first.
fn preferred_first(mut models: Vec<ModelInfo>) -> Vec<ModelInfo> {
    models.retain(|model| model_catalog::is_representative(&model.id));
    models.sort_by_key(|model| !model.is_preferred);
    models
}

/// The model an unpicked session runs on: the list's first entry, as the
/// official GUI defaults, else the bundled default.
fn default_model() -> String {
    config::resolve_model(None, None).0
}

/// Whether the provider reports anything about model metadata at all.
pub fn provider_id() -> String {
    providers::active().id.clone()
}
