//! Errors carried across the bridge.
//!
//! Every failure the frontend sees is an [`RpcError`]: a stable
//! machine-readable [`code`](codes) the UI can switch on, a human-readable
//! message, and optional structured data (a trust signature, a session id).

use sakanacode_core::session::OpenSessionError;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// The stable error codes. A frontend may branch on these; never reorder
/// meaning, only add.
pub mod codes {
    /// The message is not a well-formed request.
    pub const INVALID_REQUEST: &str = "invalid_request";
    /// A parameter is missing or malformed.
    pub const INVALID_PARAMS: &str = "invalid_params";
    /// No handler for the requested method.
    pub const METHOD_NOT_FOUND: &str = "method_not_found";
    /// The call needs an API key and none is configured.
    pub const NOT_AUTHENTICATED: &str = "not_authenticated";
    /// The active provider offers no sign-in flow.
    pub const LOGIN_NOT_SUPPORTED: &str = "login.not_supported";
    /// The browser sign-in was not completed in time.
    pub const LOGIN_TIMEOUT: &str = "login.timeout";
    /// The sign-in was cancelled, or a newer one replaced it.
    pub const LOGIN_CANCELLED: &str = "login.cancelled";
    /// The sign-in failed for another reason (port in use, key not stored...).
    pub const LOGIN_FAILED: &str = "login.failed";
    /// The model list could not be read.
    pub const MODELS_UNAVAILABLE: &str = "models.unavailable";
    /// No session has that id.
    pub const SESSION_NOT_FOUND: &str = "session.not_found";
    /// A turn (or a compaction) is running; the call needs an idle session.
    pub const SESSION_BUSY: &str = "session.busy";
    /// The session's conversation is gone.
    pub const SESSION_CLOSED: &str = "session.closed";
    /// Another process holds the session's transcript (the core's own code).
    pub const SESSION_IN_USE: &str = "session.locked";
    /// The project carries repository prompts the user has not trusted.
    pub const SESSION_NOT_TRUSTED: &str = "session.not_trusted";
    /// The transcript has a line that will not parse; resuming would lose context.
    pub const SESSION_DAMAGED: &str = "session.damaged";
    /// The session has no turns to fork.
    pub const SESSION_EMPTY: &str = "session.empty";
    /// The configured engine module failed to load.
    pub const ENGINE_INVALID: &str = "engine.invalid";
    /// A path parameter is not usable (missing, not a directory, outside a root).
    pub const PATH_INVALID: &str = "path.invalid";
    /// A filesystem operation failed.
    pub const IO: &str = "io";
    /// Anything not classified above.
    pub const INTERNAL: &str = "internal";
}

/// A failure reported to the frontend.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RpcError {
    /// A stable machine-readable code; see [`codes`].
    pub code: String,
    /// A human-readable explanation.
    pub message: String,
    /// Structured details for the frontend, such as a trust signature.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data: Option<Value>,
}

impl RpcError {
    /// An error with a code and a message.
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self {
            code: code.to_owned(),
            message: message.into(),
            data: None,
        }
    }

    /// This error, carrying `data` for the frontend.
    #[must_use]
    pub fn with_data(mut self, data: Value) -> Self {
        self.data = Some(data);
        self
    }

    /// A malformed parameter, naming what was expected.
    pub fn invalid_params(expected: impl std::fmt::Display) -> Self {
        Self::new(codes::INVALID_PARAMS, format!("invalid params: {expected}"))
    }

    /// A path parameter that names nothing usable.
    pub fn invalid_path(path: impl std::fmt::Display, why: impl std::fmt::Display) -> Self {
        Self::new(codes::PATH_INVALID, format!("cannot use {path}: {why}"))
            .with_data(json!({ "path": path.to_string() }))
    }
}

impl std::fmt::Display for RpcError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for RpcError {}

impl From<anyhow::Error> for RpcError {
    fn from(error: anyhow::Error) -> Self {
        Self::new(codes::INTERNAL, format!("{error:#}"))
    }
}

impl From<serde_json::Error> for RpcError {
    fn from(error: serde_json::Error) -> Self {
        Self::new(codes::INTERNAL, error.to_string())
    }
}

impl From<std::io::Error> for RpcError {
    fn from(error: std::io::Error) -> Self {
        Self::new(codes::IO, error.to_string())
    }
}

impl From<OpenSessionError> for RpcError {
    fn from(error: OpenSessionError) -> Self {
        use sakanacode_core::CodedError as _;
        let code = error.code().into_owned();
        // The core's own params already carry the ids a frontend needs.
        Self::new(&code, error.to_string()).with_data(Value::Object(error.params().into_owned()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The core's open-session errors keep their code and structured params.
    #[test]
    fn open_session_errors_map_to_the_bridge() {
        let error = RpcError::from(OpenSessionError::SessionInUse {
            session_id: "s1".into(),
        });
        assert_eq!(error.code, "session.locked");
        assert_eq!(error.data.unwrap()["session_id"], "s1");

        let error = RpcError::from(OpenSessionError::TrustRequired {
            session_id: "s2".into(),
            signature: "repo\tsha".into(),
        });
        assert_eq!(error.code, "session.not_trusted");
        assert_eq!(error.data.unwrap()["signature"], "repo\tsha");
    }

    /// An error survives the JSON trip to a frontend.
    #[test]
    fn round_trips_through_json() {
        let error = RpcError::invalid_path("/nope", "missing");
        let text = serde_json::to_string(&error).unwrap();
        let back: RpcError = serde_json::from_str(&text).unwrap();
        assert_eq!(back, error);
        assert!(text.contains("\"path\":\"/nope\""));
    }
}
