use thiserror::Error;

/// Error types for Oxide text buffer operations.
#[derive(Error, Debug, Clone, PartialEq, Eq)]
pub enum OxideError {
    #[error("Character index {0} out of bounds (buffer character length: {1})")]
    CharIndexOutOfBounds(usize, usize),

    #[error("Line index {0} out of bounds (total lines: {1})")]
    LineIndexOutOfBounds(usize, usize),

    #[error("Invalid character range {0}..{1} (buffer character length: {2})")]
    InvalidRange(usize, usize, usize),

    #[error("Regex error: {0}")]
    RegexError(String),

    #[error("Search timed out after {limit_ms}ms")]
    SearchTimeout { limit_ms: u64 },

    #[error("Search cancelled")]
    SearchCancelled,

    #[error("Invalid JSON: {0}")]
    InvalidJson(String),
}
