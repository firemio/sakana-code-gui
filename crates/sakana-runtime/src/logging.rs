//! Where the runtime's diagnostics go.
//!
//! The core logs through the `log` facade and "a frontend that does not
//! install a logger silently drops these warnings". This installs one: every
//! record goes to `$SAKANA_HOME/gui/log/app.log` and the last few hundred
//! lines stay in memory for a diagnostics view (`app.logs`).

use std::collections::VecDeque;
use std::io::Write as _;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

/// Lines kept in memory for `app.logs`.
const BUFFER_LINES: usize = 500;
/// A log file past this size starts over (the old one is kept as `.1`).
const ROTATE_AT_BYTES: u64 = 5 * 1024 * 1024;

/// The last log lines, for a diagnostics view.
#[derive(Clone, Default)]
pub struct LogBuffer {
    lines: Arc<Mutex<VecDeque<String>>>,
}

impl LogBuffer {
    fn push(&self, line: String) {
        let mut lines = self.lines.lock().expect("log buffer poisoned");
        if lines.len() == BUFFER_LINES {
            lines.pop_front();
        }
        lines.push_back(line);
    }

    /// The last `n` lines, oldest first.
    pub fn tail(&self, n: usize) -> Vec<String> {
        self.lines
            .lock()
            .expect("log buffer poisoned")
            .iter()
            .rev()
            .take(n)
            .rev()
            .cloned()
            .collect()
    }
}

/// The logger's own state.
struct Logger {
    file: Mutex<Option<std::fs::File>>,
    buffer: LogBuffer,
}

/// Install the logger and return its in-memory buffer.
///
/// The level comes from `SAKANA_GUI_LOG` (a `log` level such as `debug`),
/// else `info`. A `$SAKANA_HOME` that does not resolve leaves nothing on
/// disk; the buffer and stderr still work.
pub fn init() -> LogBuffer {
    let buffer = LogBuffer::default();
    let level = std::env::var("SAKANA_GUI_LOG")
        .ok()
        .and_then(|level| level.parse().ok())
        .unwrap_or(log::LevelFilter::Info);
    let logger = Box::new(Logger {
        file: Mutex::new(open_file()),
        buffer: buffer.clone(),
    });
    let _ = log::set_boxed_logger(logger);
    log::set_max_level(level);
    buffer
}

/// The log file, rotated first when it has grown too large.
fn open_file() -> Option<std::fs::File> {
    let path = crate::settings::gui_dir()?.join("log").join("app.log");
    std::fs::create_dir_all(path.parent()?).ok()?;
    if std::fs::metadata(&path).is_ok_and(|meta| meta.len() >= ROTATE_AT_BYTES) {
        let _ = std::fs::rename(&path, path.with_extension("log.1"));
    }
    let file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .ok()?;
    Some(file)
}

impl log::Log for Logger {
    fn enabled(&self, metadata: &log::Metadata) -> bool {
        metadata.level() <= log::max_level()
    }

    fn log(&self, record: &log::Record) {
        if !self.enabled(record.metadata()) {
            return;
        }
        let line = format!(
            "{} [{}] [{}] {}",
            jiff::Timestamp::now().strftime("%Y-%m-%dT%H:%M:%S%.3fZ"),
            record.level(),
            record.target(),
            record.args()
        );
        self.buffer.push(line.clone());
        if let Ok(mut guard) = self.file.lock() {
            if let Some(file) = guard.as_mut() {
                let _ = writeln!(file, "{line}");
            }
        }
        // Warnings and worse also reach the terminal that launched us.
        if record.level() <= log::Level::Warn {
            let _ = writeln!(std::io::stderr(), "{line}");
        }
    }

    fn flush(&self) {
        if let Ok(mut guard) = self.file.lock() {
            if let Some(file) = guard.as_mut() {
                let _ = file.flush();
            }
        }
    }
}

/// Where the log file is, when there is one.
pub fn log_path() -> Option<PathBuf> {
    Some(crate::settings::gui_dir()?.join("log").join("app.log"))
}
