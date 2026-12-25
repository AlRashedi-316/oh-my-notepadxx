//! Workspace filesystem containment, `.git/` write blocking, and `--read-only` guards.

use std::ffi::{OsStr, OsString};
use std::fs;
use std::io;
use std::path::{self, Component, Path, PathBuf, Prefix};
use thiserror::Error;

/// Default maximum JSON-RPC line frame size (16 MiB).
pub const DEFAULT_MAX_MESSAGE_BYTES: usize = 16 * 1024 * 1024;

#[derive(Error, Debug)]
pub enum SecurityError {
    #[error("Invalid workspace policy: {0}")]
    InvalidPolicy(String),

    #[error("Invalid path: {0}")]
    InvalidPath(String),

    #[error("Path escapes workspace root: {0}")]
    OutsideWorkspace(String),

    #[error("Writes into '.git' are prohibited: {0}")]
    GitDirectoryBlocked(String),

    #[error("Operation denied in --read-only mode")]
    ReadOnlyMode,

    #[error("Filesystem error: {0}")]
    Io(#[from] io::Error),
}

/// Enforces canonical `--root` containment, `.git/` write prohibition, and `--read-only` mode.
#[derive(Debug, Clone)]
pub struct WorkspacePolicy {
    canonical_root: PathBuf,
    read_only: bool,
    max_message_bytes: usize,
}

impl WorkspacePolicy {
    /// Creates a policy anchored to the canonicalized `root` directory.
    pub fn new(
        root: impl AsRef<Path>,
        read_only: bool,
        max_message_bytes: usize,
    ) -> Result<Self, SecurityError> {
        if max_message_bytes == 0 {
            return Err(SecurityError::InvalidPolicy(
                "max_message_bytes must be greater than zero".to_string(),
            ));
        }
        let canonical_root = fs::canonicalize(root.as_ref())?;
        if !canonical_root.is_dir() {
            return Err(SecurityError::InvalidPolicy(format!(
                "Workspace root '{}' is not a directory",
                canonical_root.display()
            )));
        }
        Ok(Self {
            canonical_root,
            read_only,
            max_message_bytes,
        })
    }

    pub fn canonical_root(&self) -> &Path {
        &self.canonical_root
    }

    pub fn is_read_only(&self) -> bool {
        self.read_only
    }

    pub fn max_message_bytes(&self) -> usize {
        self.max_message_bytes
    }

    /// Resolves and canonicalizes an existing path for reading inside `canonical_root`.
    pub fn resolve_read_path(&self, raw: &str) -> Result<PathBuf, SecurityError> {
        self.resolve_workspace_path(raw, true, false)
    }

    /// Validates a write target inside `canonical_root`, rejecting `--read-only` and `.git/`.
    pub fn resolve_write_path(&self, raw: &str) -> Result<PathBuf, SecurityError> {
        if self.read_only {
            return Err(SecurityError::ReadOnlyMode);
        }
        self.resolve_contained_path_no_git(raw)
    }

    /// Validates containment and `.git/` rules for paths that may not exist yet.
    pub(crate) fn resolve_contained_path_no_git(
        &self,
        raw: &str,
    ) -> Result<PathBuf, SecurityError> {
        self.resolve_workspace_path(raw, false, true)
    }

    fn resolve_workspace_path(
        &self,
        raw: &str,
        must_exist: bool,
        block_dot_git: bool,
    ) -> Result<PathBuf, SecurityError> {
        validate_raw_path(raw)?;

        let raw_path = Path::new(raw);
        let mut comps = raw_path.components();
        let (mut current, remainder) = if raw_path.is_absolute() {
            let root_prefix_kind = self.canonical_root.components().find_map(|c| match c {
                Component::Prefix(p) => Some(p.kind()),
                _ => None,
            });
            let mut root_prefix = PathBuf::new();
            let mut prefix_len = 0usize;
            while let Some(comp) = comps.clone().next() {
                match comp {
                    Component::Prefix(p) => {
                        // Reject UNC, DeviceNS, and cross-drive prefixes before `fs::canonicalize`
                        // touches the OS (avoids outbound SMB/NTLM auth leaks on Windows).
                        validate_prefix(p.kind(), root_prefix_kind, raw)?;
                        prefix_len = p.as_os_str().len();
                        root_prefix.push(comp);
                        comps.next();
                    }
                    Component::RootDir => {
                        root_prefix.push(comp);
                        comps.next();
                    }
                    _ => break,
                }
            }
            let tail = raw.get(prefix_len..).ok_or_else(|| {
                SecurityError::InvalidPath(format!("Malformed path prefix: '{raw}'"))
            })?;
            (
                fs::canonicalize(&root_prefix)?,
                tail.trim_start_matches(path::is_separator),
            )
        } else {
            if matches!(
                comps.next(),
                Some(Component::Prefix(_) | Component::RootDir)
            ) {
                return Err(SecurityError::InvalidPath(format!(
                    "Unsupported partially qualified path: '{raw}'"
                )));
            }
            (self.canonical_root.clone(), raw)
        };

        let mut steps = Vec::new();
        push_normal_steps(OsStr::new(remainder), &mut steps);

        let mut missing_tail: Vec<OsString> = Vec::new();
        for step in steps {
            match step {
                LogicalStep::CurDir => {
                    if !missing_tail.is_empty() {
                        return Err(SecurityError::InvalidPath(format!(
                            "Dot segment after nonexistent directory: '{raw}'"
                        )));
                    }
                }
                LogicalStep::ParentDir => {
                    if !missing_tail.is_empty() {
                        return Err(SecurityError::InvalidPath(format!(
                            "Parent traversal after nonexistent directory: '{raw}'"
                        )));
                    }
                    current = fs::canonicalize(&current)?;
                    if !current.pop() {
                        return Err(SecurityError::OutsideWorkspace(raw.to_string()));
                    }
                }
                LogicalStep::Normal(part) => {
                    validate_normal_segment(&part, raw)?;
                    if block_dot_git && is_dot_git_name(&part) {
                        return Err(SecurityError::GitDirectoryBlocked(raw.to_string()));
                    }
                    if !missing_tail.is_empty() {
                        if must_exist {
                            return Err(SecurityError::Io(io::Error::new(
                                io::ErrorKind::NotFound,
                                "path not found",
                            )));
                        }
                        missing_tail.push(part);
                    } else {
                        let next = current.join(&part);
                        match fs::symlink_metadata(&next) {
                            Ok(_) => {
                                current = fs::canonicalize(&next)?;
                                if block_dot_git && has_dot_git_component(&current) {
                                    return Err(SecurityError::GitDirectoryBlocked(
                                        raw.to_string(),
                                    ));
                                }
                            }
                            Err(err) if err.kind() == io::ErrorKind::NotFound => {
                                if must_exist {
                                    return Err(SecurityError::Io(err));
                                }
                                missing_tail.push(part);
                            }
                            Err(err) => return Err(SecurityError::Io(err)),
                        }
                    }
                }
            }
        }

        if !current.starts_with(&self.canonical_root) {
            return Err(SecurityError::OutsideWorkspace(raw.to_string()));
        }
        if block_dot_git && has_dot_git_component(&current) {
            return Err(SecurityError::GitDirectoryBlocked(raw.to_string()));
        }
        if block_dot_git && missing_tail.is_empty() && current == self.canonical_root {
            return Err(SecurityError::InvalidPath(
                "Target path cannot be the workspace root directory".to_string(),
            ));
        }
        for part in missing_tail {
            current.push(part);
        }
        if !current.starts_with(&self.canonical_root) {
            return Err(SecurityError::OutsideWorkspace(raw.to_string()));
        }
        Ok(current)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum LogicalStep {
    CurDir,
    ParentDir,
    Normal(OsString),
}

// Split `/` and dot segments explicitly because Windows `\\?\` verbatim paths treat them literally
// and `Path::components` drops non-leading `.` segments before traversal checks can run.
fn push_normal_steps(os: &OsStr, steps: &mut Vec<LogicalStep>) {
    if let Some(s) = os.to_str() {
        for seg in s.split(path::is_separator).filter(|seg| !seg.is_empty()) {
            match seg {
                "." => steps.push(LogicalStep::CurDir),
                ".." => steps.push(LogicalStep::ParentDir),
                other => steps.push(LogicalStep::Normal(OsString::from(other))),
            }
        }
        return;
    }
    if os == "." {
        steps.push(LogicalStep::CurDir);
    } else if os == ".." {
        steps.push(LogicalStep::ParentDir);
    } else if !os.is_empty() {
        steps.push(LogicalStep::Normal(os.to_os_string()));
    }
}

fn prefix_drive(prefix: Prefix<'_>) -> Option<u8> {
    match prefix {
        Prefix::Disk(d) | Prefix::VerbatimDisk(d) => Some(d.to_ascii_uppercase()),
        _ => None,
    }
}

fn validate_prefix(
    prefix: Prefix<'_>,
    root_prefix: Option<Prefix<'_>>,
    raw: &str,
) -> Result<(), SecurityError> {
    match prefix {
        Prefix::UNC(..) | Prefix::VerbatimUNC(..) | Prefix::DeviceNS(..) => {
            Err(SecurityError::InvalidPath(format!(
                "Network or device path prefix is not allowed: '{raw}'"
            )))
        }
        Prefix::Disk(d) | Prefix::VerbatimDisk(d) => match root_prefix.and_then(prefix_drive) {
            Some(root_d) if root_d == d.to_ascii_uppercase() => Ok(()),
            _ => Err(SecurityError::OutsideWorkspace(raw.to_string())),
        },
        Prefix::Verbatim(name) => match root_prefix {
            Some(Prefix::Verbatim(root_name))
                if root_name
                    .to_string_lossy()
                    .eq_ignore_ascii_case(&name.to_string_lossy()) =>
            {
                Ok(())
            }
            _ => Err(SecurityError::InvalidPath(format!(
                "Unsupported verbatim path prefix: '{raw}'"
            ))),
        },
    }
}

#[cfg(any(windows, test))]
fn is_dot_git_short_alias(name: &str) -> bool {
    let trimmed = name.trim_end_matches([' ', '.']);
    let stem = trimmed.split('.').next().unwrap_or("");
    let upper = stem.to_ascii_uppercase();
    upper
        .strip_prefix("GIT~")
        .is_some_and(|rest| !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_digit()))
}

#[cfg(any(windows, test))]
fn validate_windows_segment_name(seg: &str, raw: &str) -> Result<(), SecurityError> {
    if seg.contains(':') {
        return Err(SecurityError::InvalidPath(format!(
            "Invalid path segment in '{raw}'"
        )));
    }
    if notepadxx_desktop::shell::is_windows_reserved_device_name(seg) {
        return Err(SecurityError::InvalidPath(format!(
            "Reserved Windows device name in '{raw}'"
        )));
    }
    if is_dot_git_short_alias(seg) {
        return Err(SecurityError::GitDirectoryBlocked(raw.to_string()));
    }
    Ok(())
}

fn validate_normal_segment(part: &OsStr, raw: &str) -> Result<(), SecurityError> {
    #[cfg(windows)]
    validate_windows_segment_name(&part.to_string_lossy(), raw)?;
    let mut comps = Path::new(part).components();
    if !matches!(
        (comps.next(), comps.next()),
        (Some(Component::Normal(_)), None)
    ) {
        return Err(SecurityError::InvalidPath(format!(
            "Invalid path segment in '{raw}'"
        )));
    }
    Ok(())
}

fn validate_raw_path(raw: &str) -> Result<(), SecurityError> {
    if raw.trim().is_empty() {
        return Err(SecurityError::InvalidPath(
            "Path cannot be empty".to_string(),
        ));
    }
    if raw.contains('\0') {
        return Err(SecurityError::InvalidPath(
            "Path cannot contain NUL bytes".to_string(),
        ));
    }
    Ok(())
}

fn is_dot_git_name(part: &OsStr) -> bool {
    part.to_string_lossy()
        .trim_end_matches([' ', '.'])
        .eq_ignore_ascii_case(".git")
}

fn has_dot_git_component(path: &Path) -> bool {
    path.components().any(|comp| match comp {
        Component::Normal(part) => is_dot_git_name(part),
        _ => false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    struct TempDirGuard(PathBuf);

    impl TempDirGuard {
        fn new(label: &str) -> Self {
            let nanos = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_or(0, |d| d.as_nanos());
            let dir = std::env::temp_dir().join(format!(
                "notepadxx-mcp-sec-{label}-{}-{nanos}",
                std::process::id()
            ));
            fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
    }

    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn test_read_write_containment_and_git_blocking() {
        let root_guard = TempDirGuard::new("containment");
        let outside_guard = TempDirGuard::new("outside");
        let sub = root_guard.0.join("src");
        fs::create_dir_all(&sub).unwrap();
        let existing = sub.join("lib.rs");
        fs::write(&existing, "fn ok() {}\n").unwrap();
        let outside_file = outside_guard.0.join("secret.txt");
        fs::write(&outside_file, "nope").unwrap();

        let policy = WorkspacePolicy::new(&root_guard.0, false, DEFAULT_MAX_MESSAGE_BYTES).unwrap();

        assert!(policy.resolve_read_path("src/lib.rs").is_ok());
        assert!(matches!(
            policy.resolve_read_path("../outside"),
            Err(SecurityError::OutsideWorkspace(_)) | Err(SecurityError::Io(_))
        ));
        assert!(matches!(
            policy.resolve_read_path(&outside_file.to_string_lossy()),
            Err(SecurityError::OutsideWorkspace(_))
        ));
        assert!(matches!(
            policy.resolve_read_path(""),
            Err(SecurityError::InvalidPath(_))
        ));
        assert!(matches!(
            policy.resolve_read_path("a\0b"),
            Err(SecurityError::InvalidPath(_))
        ));

        // Nested new file creation inside workspace succeeds and re-validates cleanly.
        let nested = policy.resolve_write_path("new_dir/nested/out.txt").unwrap();
        assert!(nested.starts_with(policy.canonical_root()));
        assert_eq!(
            policy
                .resolve_write_path(&nested.to_string_lossy())
                .unwrap(),
            nested
        );

        // Stepping out of an existing directory while staying inside canonical_root succeeds.
        let valid_in_root = policy.resolve_write_path("src/../valid_in_root.txt");
        assert!(valid_in_root.is_ok());
        assert_eq!(
            valid_in_root.unwrap(),
            policy.canonical_root().join("valid_in_root.txt")
        );

        // Dot or parent traversal after a nonexistent directory or escaping root fails.
        assert!(policy
            .resolve_write_path("missing_dir/../escape.txt")
            .is_err());
        assert!(policy
            .resolve_write_path("missing_dir/./escape.txt")
            .is_err());
        assert!(matches!(
            policy.resolve_write_path(&outside_file.to_string_lossy()),
            Err(SecurityError::OutsideWorkspace(_))
        ));

        // `.git` writes are blocked regardless of casing or trailing dots/spaces.
        assert!(matches!(
            policy.resolve_write_path(".git/hooks/pre-commit"),
            Err(SecurityError::GitDirectoryBlocked(_))
        ));
        assert!(matches!(
            policy.resolve_write_path("sub/.GIT/config"),
            Err(SecurityError::GitDirectoryBlocked(_))
        ));
        assert!(matches!(
            policy.resolve_write_path(".GiT./hooks/pre-commit"),
            Err(SecurityError::GitDirectoryBlocked(_))
        ));

        // Write target cannot resolve to the workspace root directory itself.
        assert!(matches!(
            policy.resolve_write_path("."),
            Err(SecurityError::InvalidPath(_))
        ));
        assert!(matches!(
            policy.resolve_write_path("src/.."),
            Err(SecurityError::InvalidPath(_))
        ));
    }

    #[test]
    fn test_push_normal_steps_splits_forward_slashes_and_dots() {
        let mut escape_steps = Vec::new();
        push_normal_steps(OsStr::new("missing_dir/../escape.txt"), &mut escape_steps);
        assert_eq!(
            escape_steps,
            vec![
                LogicalStep::Normal(OsString::from("missing_dir")),
                LogicalStep::ParentDir,
                LogicalStep::Normal(OsString::from("escape.txt")),
            ]
        );

        let mut mixed_steps = Vec::new();
        push_normal_steps(OsStr::new("a/b/./../c"), &mut mixed_steps);
        assert_eq!(
            mixed_steps,
            vec![
                LogicalStep::Normal(OsString::from("a")),
                LogicalStep::Normal(OsString::from("b")),
                LogicalStep::CurDir,
                LogicalStep::ParentDir,
                LogicalStep::Normal(OsString::from("c")),
            ]
        );

        let mut dot_steps = Vec::new();
        push_normal_steps(OsStr::new("."), &mut dot_steps);
        push_normal_steps(OsStr::new(".."), &mut dot_steps);
        assert_eq!(dot_steps, vec![LogicalStep::CurDir, LogicalStep::ParentDir]);
    }

    #[test]
    fn test_read_only_rejects_writes_and_allows_reads() {
        let root_guard = TempDirGuard::new("ro");
        let file = root_guard.0.join("readme.md");
        fs::write(&file, "# hi\n").unwrap();

        let policy = WorkspacePolicy::new(&root_guard.0, true, DEFAULT_MAX_MESSAGE_BYTES).unwrap();
        assert!(policy.resolve_read_path("readme.md").is_ok());
        assert!(matches!(
            policy.resolve_write_path("readme.md"),
            Err(SecurityError::ReadOnlyMode)
        ));
    }

    #[cfg(unix)]
    #[test]
    fn test_symlink_escape_rejected() {
        use std::os::unix::fs::symlink;

        let root_guard = TempDirGuard::new("sym-root");
        let outside_guard = TempDirGuard::new("sym-out");
        let outside_file = outside_guard.0.join("secret.txt");
        fs::write(&outside_file, "secret").unwrap();

        let escape_dir = root_guard.0.join("escape_dir");
        symlink(&outside_guard.0, &escape_dir).unwrap();
        let escape_file = root_guard.0.join("escape_file");
        symlink(&outside_file, &escape_file).unwrap();

        let policy = WorkspacePolicy::new(&root_guard.0, false, DEFAULT_MAX_MESSAGE_BYTES).unwrap();
        assert!(matches!(
            policy.resolve_read_path("escape_file"),
            Err(SecurityError::OutsideWorkspace(_))
        ));
        assert!(matches!(
            policy.resolve_write_path("escape_dir/new.txt"),
            Err(SecurityError::OutsideWorkspace(_))
        ));
    }

    #[test]
    fn test_windows_prefix_and_device_name_guards() {
        let root_c = Some(Prefix::VerbatimDisk(b'C'));
        assert!(validate_prefix(Prefix::Disk(b'c'), root_c, r"c:\work\a.txt").is_ok());
        assert!(validate_prefix(Prefix::VerbatimDisk(b'C'), root_c, r"\\?\C:\work\a.txt").is_ok());
        assert!(matches!(
            validate_prefix(Prefix::Disk(b'D'), root_c, r"D:\other\a.txt"),
            Err(SecurityError::OutsideWorkspace(_))
        ));
        assert!(matches!(
            validate_prefix(
                Prefix::UNC(OsStr::new("server"), OsStr::new("share")),
                root_c,
                r"\\server\share\a.txt"
            ),
            Err(SecurityError::InvalidPath(_))
        ));
        assert!(matches!(
            validate_prefix(
                Prefix::VerbatimUNC(OsStr::new("server"), OsStr::new("share")),
                root_c,
                r"\\?\UNC\server\share\a.txt"
            ),
            Err(SecurityError::InvalidPath(_))
        ));
        assert!(matches!(
            validate_prefix(
                Prefix::DeviceNS(OsStr::new("pipe")),
                root_c,
                r"\\.\pipe\foo"
            ),
            Err(SecurityError::InvalidPath(_))
        ));

        for bad_dev in [
            "CON", "prn", "aux.txt", "NUL.md", "com1", "COM9.log", "lpt1", "LPT9.rs", "CON .txt",
        ] {
            assert!(
                matches!(
                    validate_windows_segment_name(bad_dev, bad_dev),
                    Err(SecurityError::InvalidPath(_))
                ),
                "expected reserved device rejection for {bad_dev}"
            );
        }
        for bad_git in ["GIT~1", "git~2", "GiT~12", "git~1.bak", "GIT~1 "] {
            assert!(
                matches!(
                    validate_windows_segment_name(bad_git, bad_git),
                    Err(SecurityError::GitDirectoryBlocked(_))
                ),
                "expected .git short alias rejection for {bad_git}"
            );
        }
        assert!(matches!(
            validate_windows_segment_name("file.txt:ads", "file.txt:ads"),
            Err(SecurityError::InvalidPath(_))
        ));
        for ok in [
            "config.toml",
            "git~foo",
            "conduit.rs",
            "com10.txt",
            "notes..v2.md",
        ] {
            assert!(
                validate_windows_segment_name(ok, ok).is_ok(),
                "unexpected rejection for {ok}"
            );
        }
    }
}
