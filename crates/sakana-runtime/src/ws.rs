//! The standalone server: the runtime over WebSocket, for a browser frontend.
//!
//! For development (the web UI in an ordinary browser with hot reload) and
//! for tests. The listener binds loopback only and every connection must name
//! a per-run random token in its path, so nothing else on the machine — or a
//! web page in one — can drive the agent.

use std::net::{Ipv4Addr, SocketAddr};
use std::sync::Arc;

use futures::{SinkExt, StreamExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::handshake::server::{Request, Response};
use tokio_tungstenite::tungstenite::http::StatusCode;
use tokio_tungstenite::tungstenite::Message;

use crate::protocol::{Notification, RpcRequest};
use crate::rpc::Runtime;

/// Enough room for a burst of deltas while one request is being answered.
const OUTBOUND_QUEUE: usize = 8192;

/// A running server.
pub struct Server {
    /// Where it listens.
    pub addr: SocketAddr,
    /// The secret every connection must carry.
    pub token: String,
}

impl Server {
    /// The URL a frontend connects to.
    pub fn url(&self) -> String {
        format!("ws://{}/{}/", self.addr, self.token)
    }
}

/// Serve `runtime` on `127.0.0.1`, on `port` or any free port.
pub async fn serve(runtime: &Arc<Runtime>, port: u16) -> anyhow::Result<Server> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port)).await?;
    let addr = listener.local_addr()?;
    let token: String = (0..2)
        .map(|_| sakanacode_core::transcript::new_session_id())
        .map(|id| id.split('-').next_back().unwrap_or(&id).to_owned())
        .collect();
    let expected = format!("/{token}");
    let runtime = Arc::clone(runtime);
    tokio::spawn(async move {
        loop {
            let Ok((stream, _)) = listener.accept().await else {
                continue;
            };
            let runtime = Arc::clone(&runtime);
            let expected = expected.clone();
            tokio::spawn(async move {
                if let Err(error) = connection(stream, &expected, runtime).await {
                    log::debug!("bridge connection ended: {error}");
                }
            });
        }
    });
    Ok(Server { addr, token })
}

/// One connection: handshake, then requests in and responses + notifications
/// out until either side closes.
async fn connection(
    stream: TcpStream,
    expected: &str,
    runtime: Arc<Runtime>,
) -> anyhow::Result<()> {
    let expected = expected.to_owned();
    let socket = tokio_tungstenite::accept_hdr_async(
        stream,
        move |request: &Request, response: Response| {
            if request.uri().path().trim_end_matches('/') != expected {
                // A wrong token is refused before the upgrade completes.
                let refused = Response::builder()
                    .status(StatusCode::FORBIDDEN)
                    .body(Some("wrong token".into()))
                    .unwrap_or_default();
                return Err(refused);
            }
            Ok(response)
        },
    )
    .await?;
    let (mut sink, mut source) = socket.split();
    let (outbound, mut outbound_rx) = mpsc::channel::<Message>(OUTBOUND_QUEUE);
    let _subscription = runtime.subscribe(Arc::new({
        let outbound = outbound.clone();
        move |notification: &Notification| {
            let line = serde_json::to_string(notification).unwrap_or_default();
            // A full queue means the frontend stopped reading; its reconnect
            // re-syncs, so dropping is the right response.
            let _ = outbound.try_send(Message::Text(line.into()));
        }
    }));

    // Everything that goes out — responses and notifications alike — is
    // serialized here, in the order it was produced.
    let writer = async {
        while let Some(message) = outbound_rx.recv().await {
            if sink.send(message).await.is_err() {
                break;
            }
        }
        let _ = sink.close().await;
    };

    let reader = async {
        while let Some(Ok(message)) = source.next().await {
            match message {
                Message::Text(text) => {
                    let request: RpcRequest = match serde_json::from_str(&text) {
                        Ok(request) => request,
                        Err(error) => {
                            let reply = serde_json::json!({
                                "id": serde_json::Value::Null,
                                "ok": false,
                                "error": crate::error::RpcError::new(
                                    crate::error::codes::INVALID_REQUEST,
                                    error.to_string(),
                                ),
                            });
                            let line = serde_json::to_string(&reply).unwrap_or_default();
                            if outbound.send(Message::Text(line.into())).await.is_err() {
                                break;
                            }
                            continue;
                        }
                    };
                    let response = runtime.dispatch(request).await;
                    let line = serde_json::to_string(&response).unwrap_or_default();
                    if outbound.send(Message::Text(line.into())).await.is_err() {
                        break;
                    }
                }
                // Pings are answered by tungstenite; binary frames are not
                // part of the bridge.
                Message::Binary(_) | Message::Ping(_) | Message::Pong(_) | Message::Frame(_) => {}
                Message::Close(_) => break,
            }
        }
        // The reader is done: let the writer drain and close.
        outbound.closed().await;
    };

    tokio::select! {
        _ = writer => {},
        _ = reader => {},
    }
    Ok(())
}
