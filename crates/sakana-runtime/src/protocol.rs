//! The wire types of the bridge: what a frontend sends and what comes back.
//!
//! One JSON envelope over any transport (a Tauri channel, a WebSocket):
//!
//! * frontend → runtime: `{ "id", "method", "params" }`
//! * runtime → frontend: `{ "id", "ok": true, "result" }` or
//!   `{ "id", "ok": false, "error": { code, message, data } }`
//! * runtime → frontend, unsolicited: `{ "method", "params" }`
//!   (a [`Notification`])

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Frontend → runtime: one call.
#[derive(Debug, Clone, Deserialize)]
pub struct RpcRequest {
    /// The caller's correlation id, echoed back unchanged.
    #[serde(default)]
    pub id: Value,
    /// The method name, such as `session.submit`.
    pub method: String,
    /// The method's parameters.
    #[serde(default)]
    pub params: Value,
}

/// Runtime → frontend: an unsolicited update.
#[derive(Debug, Clone, Serialize)]
pub struct Notification {
    /// The notification name; one of [`methods`].
    pub method: &'static str,
    /// The payload.
    pub params: Value,
}

impl Notification {
    /// A notification carrying `params`.
    pub fn new(method: &'static str, params: Value) -> Self {
        Self { method, params }
    }
}

/// Notification names. A frontend may branch on these.
pub mod methods {
    /// A core event from an open conversation: `{ session_id, event }`.
    pub const SESSION_EVENT: &str = "session.event";
    /// A conversation's status changed: `{ session_id, status }`.
    pub const SESSION_STATUS: &str = "session.status";
    /// A conversation was re-bound under new settings: `{ session }`.
    pub const SESSION_CONFIG: &str = "session.config";
    /// A conversation ended: `{ session_id }`.
    pub const SESSION_CLOSED: &str = "session.closed";
    /// The session list may differ from what the frontend last fetched.
    pub const SESSIONS_CHANGED: &str = "sessions.changed";
    /// The sign-in state changed: an `AuthStatus`.
    pub const AUTH_CHANGED: &str = "auth.changed";
    /// The model catalog changed: a `ModelList`.
    pub const MODELS_CHANGED: &str = "models.changed";
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A request parses without an id or params, and ids of any JSON kind pass.
    #[test]
    fn requests_parse_loosely() {
        let bare: RpcRequest = serde_json::from_str(r#"{"method":"app.info"}"#).unwrap();
        assert_eq!(bare.method, "app.info");
        assert!(bare.id.is_null() && bare.params.is_null());

        let named: RpcRequest =
            serde_json::from_str(r#"{"id":"a","method":"m","params":{"x":1}}"#).unwrap();
        assert_eq!(named.id, Value::String("a".into()));
        assert_eq!(named.params["x"], 1);
    }

    /// A notification carries its method name and payload as-is.
    #[test]
    fn notifications_serialize_flat() {
        let text = serde_json::to_string(&Notification::new(
            methods::SESSION_STATUS,
            serde_json::json!({
                "session_id": "s", "status": "running"
            }),
        ))
        .unwrap();
        assert_eq!(
            text,
            r#"{"method":"session.status","params":{"session_id":"s","status":"running"}}"#
        );
    }
}
