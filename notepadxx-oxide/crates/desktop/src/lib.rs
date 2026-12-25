//! Native desktop subsystems for `notepadxx-oxide`:
//! memory-mapped streaming I/O, benchmarks, `config.toml` persistence,
//! multi-window workspace IPC sync, local `git2` integration, and a
//! pure-Rust headless `DesktopShell`.

use thiserror::Error;

pub mod assets;
pub mod bench;
pub mod config;
pub mod git;
pub mod gui;
pub mod ipc;
pub mod macros;
pub mod mmap;
pub mod preview;
pub mod sandbox;
pub mod shell;
pub mod updater;

/// Unified error type for desktop crate operations.
#[derive(Error, Debug)]
pub enum DesktopError {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("TOML parse error: {0}")]
    TomlDeserialize(#[from] toml::de::Error),

    #[error("TOML serialization error: {0}")]
    TomlSerialize(#[from] toml::ser::Error),

    #[error("JSON error: {0}")]
    Json(#[from] serde_json::Error),

    #[error("Git error: {0}")]
    Git(#[from] git2::Error),

    #[error("Core buffer error: {0}")]
    Core(#[from] notepadxx_core::OxideError),

    #[error("Invalid configuration: {0}")]
    InvalidConfig(String),

    #[error("Invalid path: {0}")]
    InvalidPath(String),

    #[error("Tab not found: {0}")]
    TabNotFound(String),

    #[error("Sync conflict: {0}")]
    SyncConflict(String),

    #[error("Git operation failed: {0}")]
    GitOperation(String),

    #[error("GUI unavailable: {0}")]
    GuiUnavailable(String),

    #[error("Preview blocked: {0}")]
    PreviewBlocked(String),

    #[error("Script timed out after {0}ms")]
    ScriptTimeout(u64),

    #[error("Script aborted")]
    ScriptAborted,

    #[error("Sandbox error: {0}")]
    SandboxError(String),
}
