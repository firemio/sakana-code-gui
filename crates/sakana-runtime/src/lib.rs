//! # sakana-runtime
//!
//! The harness between a GUI and [`sakanacode_core`]: the official desktop app
//! drives the core in-process, and so does this — every session is a real
//! core `Conversation`, with the same middleware, tools, sandbox policy, and
//! session index as the `sakana` CLI.
//!
//! The surface is transport-agnostic. [`rpc::Runtime::handle`] runs one
//! method call (JSON in, JSON or an [`error::RpcError`] out) and
//! [`rpc::Runtime::subscribe`] delivers [`protocol::Notification`]s. A Tauri
//! channel and the standalone WebSocket server ([`ws`]) are thin adapters
//! over these two.
//!
//! ```
//! # async fn example() -> Result<(), sakana_runtime::RpcError> {
//! use serde_json::json;
//! use sakana_runtime::protocol::RpcRequest;
//! use sakana_runtime::rpc::Runtime;
//!
//! let runtime = Runtime::new(sakana_runtime::logging::LogBuffer::default()).await;
//! let request = RpcRequest {
//!     id: json!(1),
//!     method: "app.info".to_owned(),
//!     params: json!({}),
//! };
//! let info = runtime.handle(&request).await?;
//! assert_eq!(info["name"], "sakana-code-gui");
//! # Ok(())
//! # }
//! ```

#![forbid(unsafe_code)]

pub mod auth;
pub mod config;
pub mod error;
pub mod fs;
pub mod logging;
pub mod models;
pub mod paths;
pub mod policy;
pub mod projects;
pub mod protocol;
pub mod rpc;
pub mod sessions;
pub mod settings;
pub mod system;
pub mod trust;
#[cfg(feature = "standalone")]
pub mod ws;

pub use sakanacode_core;

pub use error::RpcError;
pub use protocol::Notification;
pub use rpc::{EventSink, Runtime, Subscription, CORE_VERSION};
