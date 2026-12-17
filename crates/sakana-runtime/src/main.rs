//! `sakana-runtime`: the harness over WebSocket, for a browser frontend.
//!
//! ```sh
//! cargo run -p sakana-runtime            # any free port
//! cargo run -p sakana-runtime -- --port 4210
//! ```
//!
//! Prints the URL to connect to — `ws://127.0.0.1:<port>/<token>/` — and the
//! effective `SAKANA_HOME`, then serves until interrupted.

use std::sync::Arc;

use sakana_runtime::rpc::{CORE_VERSION, VERSION};

struct Args {
    port: u16,
}

fn parse_args() -> Args {
    let mut port = 0;
    let mut args = std::env::args_os().skip(1);
    while let Some(arg) = args.next() {
        match arg.to_string_lossy().as_ref() {
            "--port" => {
                port = args
                    .next()
                    .and_then(|value| value.to_string_lossy().parse().ok())
                    .unwrap_or(0);
            }
            "--help" | "-h" => {
                println!("sakana-runtime {VERSION} — serve the Sakana Code harness over WebSocket");
                println!();
                println!("Usage: sakana-runtime [--port <PORT>]");
                std::process::exit(0);
            }
            other => {
                eprintln!("unknown argument {other:?}; see --help");
                std::process::exit(2);
            }
        }
    }
    Args { port }
}

fn main() -> anyhow::Result<()> {
    // First: on Linux the sandbox may have started this run to become a command.
    sakanacode_core::sandbox::enter()?;
    let args = parse_args();
    let log = sakana_runtime::logging::init();
    tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()?
        .block_on(run(args, log))
}

async fn run(args: Args, log: sakana_runtime::logging::LogBuffer) -> anyhow::Result<()> {
    let runtime = sakana_runtime::rpc::Runtime::new(log).await;
    let server = sakana_runtime::ws::serve(&runtime, args.port).await?;
    let info: serde_json::Value = serde_json::from_value(
        runtime
            .handle(&sakana_runtime::protocol::RpcRequest {
                id: serde_json::Value::Null,
                method: "app.info".to_owned(),
                params: serde_json::Value::Null,
            })
            .await?,
    )?;
    println!("sakana-runtime {VERSION} (sakanacode-core {CORE_VERSION})");
    println!("  url:    {}", server.url());
    println!(
        "  home:   {}",
        info["sakana_home"].as_str().unwrap_or("(none)")
    );
    println!(
        "  auth:   {}",
        if runtime_is_signed_in(&runtime).await {
            "signed in"
        } else {
            "no API key"
        }
    );
    println!("  Ctrl+C stops it.");
    tokio::signal::ctrl_c().await?;
    runtime.shutdown().await;
    Ok(())
}

async fn runtime_is_signed_in(runtime: &Arc<sakana_runtime::rpc::Runtime>) -> bool {
    runtime
        .handle(&sakana_runtime::protocol::RpcRequest {
            id: serde_json::Value::Null,
            method: "auth.status".to_owned(),
            params: serde_json::Value::Null,
        })
        .await
        .ok()
        .and_then(|status| status["signed_in"].as_bool())
        .unwrap_or(false)
}
