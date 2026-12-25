//! Local-only stdio Model Context Protocol (MCP) server for `notepadxx-oxide`.

pub mod bridge;
pub mod excalidraw;
pub mod prompts;
pub mod protocol;
pub mod resources;
pub mod security;
pub mod server;
pub mod tools;

pub use security::{SecurityError, WorkspacePolicy, DEFAULT_MAX_MESSAGE_BYTES};
pub use server::McpServer;
