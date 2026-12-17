//! Sign-in: the stored API key, the browser flow, and the plan usage.
//!
//! Everything here goes through the core's own credential vault, so a key
//! saved by the GUI is the key the `sakana` CLI reads, and the other way
//! around. The key itself never crosses the bridge: only where it came from.

use std::sync::{Arc, Mutex};

use sakanacode_core::credentials;
use sakanacode_core::login::{BrowserCallback, BrowserLogin};
use sakanacode_core::providers;
use serde::Serialize;
use serde_json::{json, Value};
use tokio::sync::watch;

use crate::error::{codes, RpcError};

/// The sign-in state as the frontend shows it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct AuthStatus {
    /// Whether a key is configured.
    pub signed_in: bool,
    /// `env` when `SAKANA_API_KEY` is set, `store` for a saved key, else
    /// `None`. An environment key wins over a saved one, as in the CLI.
    pub key_source: Option<&'static str>,
    /// Where a saved key lives: the credentials file's path.
    pub key_store: Option<String>,
    /// The API endpoint model requests go to.
    pub base_url: String,
    /// The console a browser sign-in starts from, when the provider has one.
    pub console_url: Option<String>,
}

/// The key the client is built with: the environment's, else the stored one.
pub fn api_key() -> Option<String> {
    providers::active()
        .api_key_from_env()
        .or_else(credentials::load_api_key)
        .filter(|key| !key.trim().is_empty())
}

/// Where the current sign-in stands.
pub fn status() -> AuthStatus {
    let provider = providers::active();
    AuthStatus {
        key_source: if provider.api_key_from_env().is_some() {
            Some("env")
        } else if credentials::load_api_key().is_some() {
            Some("store")
        } else {
            None
        },
        signed_in: api_key().is_some(),
        key_store: sakanacode_core::project_config::global_config_dir()
            .map(|dir| dir.join("credentials.json").display().to_string()),
        base_url: provider.resolved_base_url(),
        console_url: provider.sakana_console_url().map(|url| url.into_owned()),
    }
}

/// A sign-in flow in progress.
struct Pending {
    id: u64,
    result: watch::Receiver<Option<Result<Value, PendingError>>>,
}

/// A browser sign-in's failure, cloned into the watch channel.
#[derive(Clone, Debug, Serialize)]
struct PendingError {
    code: &'static str,
    message: String,
}

impl From<PendingError> for RpcError {
    fn from(error: PendingError) -> Self {
        Self::new(error.code, error.message)
    }
}

/// The sign-in flows, and the calls that start and settle them.
#[derive(Default)]
pub struct Auth {
    pending: Mutex<Option<Arc<Pending>>>,
    next_id: Mutex<u64>,
}

impl Auth {
    /// Start the browser sign-in: returns the console page to open.
    ///
    /// One flow runs at a time; starting another abandons the first (its
    /// loopback listener closes when the task sees it was replaced).
    pub async fn start_browser_login(&self) -> Result<Value, RpcError> {
        let provider = providers::active();
        let Some(console) = provider.sakana_console_url() else {
            return Err(RpcError::new(
                codes::LOGIN_NOT_SUPPORTED,
                format!(
                    "provider {} offers no browser sign-in; paste an API key",
                    provider.id
                ),
            ));
        };
        let console = console.into_owned();
        let login = BrowserLogin::start(&console).await.map_err(|error| {
            RpcError::new(
                codes::LOGIN_FAILED,
                format!("could not start the browser sign-in: {error:#}"),
            )
        })?;
        let url = login.url.clone();

        let id = {
            let mut next = self.next_id.lock().expect("login counter poisoned");
            *next += 1;
            *next
        };
        let (tx, rx) = watch::channel(None);
        // Abandon an earlier flow: its answer no longer matters.
        if let Some(old) = self
            .pending
            .lock()
            .expect("login state poisoned")
            .replace(Arc::new(Pending { id, result: rx }))
        {
            let _ = old;
        }
        tokio::spawn(async move {
            let settled = match login.finish().await {
                Ok(callback) => settle(callback).await,
                Err(error) => Err(PendingError {
                    code: codes::LOGIN_FAILED,
                    message: format!("{error:#}"),
                }),
            };
            let _ = tx.send(Some(settled));
        });
        Ok(json!({ "login_id": id, "url": url }))
    }

    /// Wait for the browser sign-in `login_id` to settle, and store its key.
    pub async fn wait_browser_login(&self, login_id: u64) -> Result<Value, RpcError> {
        let Some(pending) = self.pending_for(login_id) else {
            return Err(RpcError::new(
                codes::LOGIN_CANCELLED,
                "that sign-in is no longer in progress",
            ));
        };
        let mut rx = pending.result.clone();
        // The flow's own five-minute timeout is the only one; a dropped
        // sender means the task was killed.
        let settled = rx
            .wait_for(|settled| settled.is_some())
            .await
            .map_err(|_| RpcError::new(codes::LOGIN_CANCELLED, "the sign-in was abandoned"))?
            .clone();
        self.clear(login_id);
        match settled {
            Some(Ok(extra)) => Ok(extra),
            Some(Err(error)) => Err(error.into()),
            None => Err(RpcError::new(
                codes::LOGIN_CANCELLED,
                "the sign-in was abandoned",
            )),
        }
    }

    /// Abandon the browser sign-in in progress.
    pub fn cancel(&self) {
        self.pending.lock().expect("login state poisoned").take();
    }

    /// Save a pasted key after checking it against the provider.
    pub async fn set_api_key(&self, key: &str) -> Result<AuthStatus, RpcError> {
        let key = key.trim();
        if key.is_empty() {
            return Err(RpcError::invalid_params("api_key is empty"));
        }
        // A wrong key would otherwise fail every session's first request.
        if let Err(error) = providers::active().list_models(key).await {
            return Err(RpcError::new(
                codes::LOGIN_FAILED,
                format!("the API key was rejected: {error}"),
            ));
        }
        credentials::store_api_key(key)?;
        Ok(status())
    }

    fn pending_for(&self, login_id: u64) -> Option<Arc<Pending>> {
        self.pending
            .lock()
            .expect("login state poisoned")
            .as_ref()
            .filter(|pending| pending.id == login_id)
            .cloned()
    }

    fn clear(&self, login_id: u64) {
        let mut pending = self.pending.lock().expect("login state poisoned");
        if pending.as_ref().is_some_and(|p| p.id == login_id) {
            pending.take();
        }
    }
}

/// Store the callback's key, and shape the rest of its fields for the
/// frontend (a promotion credit, for one).
async fn settle(callback: BrowserCallback) -> Result<Value, PendingError> {
    let BrowserCallback { api_key, extra } = callback;
    credentials::store_api_key(&api_key).map_err(|error| PendingError {
        code: codes::LOGIN_FAILED,
        message: format!("could not save the API key: {error:#}"),
    })?;
    Ok(Value::Object(extra))
}

/// Remove the saved key and point at the console for server-side revocation.
pub fn logout() -> Result<AuthStatus, RpcError> {
    credentials::delete_api_key()?;
    Ok(status())
}

/// The user's plan usage and balance, as the provider reports it.
pub async fn usage() -> Result<Value, RpcError> {
    let Some(key) = api_key() else {
        return Err(RpcError::new(
            codes::NOT_AUTHENTICATED,
            "sign in to see your usage",
        ));
    };
    let quota = providers::active().quota(&key).await;
    serde_json::to_value(quota).map_err(Into::into)
}
