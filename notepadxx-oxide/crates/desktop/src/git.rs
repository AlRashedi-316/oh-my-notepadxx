use crate::DesktopError;
use git2::{
    Diff, DiffFormat, DiffOptions, ErrorCode, Repository, Signature, Status, StatusOptions,
    StatusShow,
};
use serde::{Deserialize, Serialize};
use std::path::{Component, Path, PathBuf};

pub const MAX_GIT_STATUS_ENTRIES: usize = 5_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RepositoryAvailability {
    Ready,
    Unavailable,
    Incomplete,
    Unsupported,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RepositoryChange {
    pub path: String,
    pub code: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LocalRepositoryStatus {
    pub status: RepositoryAvailability,
    pub branch: Option<String>,
    pub head: Option<String>,
    pub changes: Vec<RepositoryChange>,
    pub truncated: bool,
    pub diagnostics: Vec<String>,
}

fn normalize_rel_path(path: &Path) -> Result<PathBuf, DesktopError> {
    let mut normalized = PathBuf::new();
    for component in path.components() {
        match component {
            Component::Normal(part) => normalized.push(part),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(DesktopError::InvalidPath(format!(
                    "Repository path '{}' must be relative without '..' or root prefixes",
                    path.display()
                )));
            }
        }
    }
    if normalized.as_os_str().is_empty() {
        return Err(DesktopError::InvalidPath(
            "Repository path cannot be empty".to_string(),
        ));
    }
    Ok(normalized)
}

fn to_git_slash_string(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

fn short_oid(oid: git2::Oid) -> String {
    oid.to_string().chars().take(7).collect()
}

fn map_status_code(status: Status) -> Option<&'static str> {
    if status.intersects(Status::WT_RENAMED | Status::INDEX_RENAMED) {
        Some("R")
    } else if status.intersects(Status::INDEX_DELETED | Status::WT_DELETED) {
        Some("D")
    } else if status.contains(Status::INDEX_NEW) {
        Some("A")
    } else if status.contains(Status::WT_NEW) {
        Some("??")
    } else if status.intersects(
        Status::INDEX_MODIFIED
            | Status::WT_MODIFIED
            | Status::INDEX_TYPECHANGE
            | Status::WT_TYPECHANGE
            | Status::CONFLICTED,
    ) {
        Some("M")
    } else {
        None
    }
}

fn resolve_branch_and_head(
    repo: &Repository,
    diagnostics: &mut Vec<String>,
) -> (Option<String>, Option<String>) {
    match repo.head() {
        Ok(head_ref) => {
            let head_oid = head_ref
                .target()
                .or_else(|| head_ref.resolve().ok().and_then(|r| r.target()))
                .map(short_oid);

            if repo.head_detached().unwrap_or(false) || !head_ref.is_branch() {
                diagnostics.push("HEAD is detached".to_string());
                (None, head_oid)
            } else {
                let branch = head_ref.shorthand().map(str::to_string);
                (branch, head_oid)
            }
        }
        Err(err) if err.code() == ErrorCode::UnbornBranch || err.code() == ErrorCode::NotFound => {
            diagnostics.push("Repository has an unborn HEAD (no commits yet)".to_string());
            (Some("HEAD (unborn)".to_string()), None)
        }
        Err(err) => {
            diagnostics.push(format!("Unable to resolve HEAD: {}", err.message()));
            (None, None)
        }
    }
}

/// Inspects a local Git repository (or subdirectory) without any network egress.
pub fn inspect_repository(root: &Path) -> LocalRepositoryStatus {
    let repo = match Repository::discover(root) {
        Ok(repo) => repo,
        Err(err) => {
            return LocalRepositoryStatus {
                status: RepositoryAvailability::Unavailable,
                branch: None,
                head: None,
                changes: Vec::new(),
                truncated: false,
                diagnostics: vec![err.message().to_string()],
            };
        }
    };

    if repo.is_bare() {
        return LocalRepositoryStatus {
            status: RepositoryAvailability::Unsupported,
            branch: None,
            head: None,
            changes: Vec::new(),
            truncated: false,
            diagnostics: vec!["Bare repositories do not have a working tree".to_string()],
        };
    }

    let mut diagnostics = Vec::new();
    let (branch, head) = resolve_branch_and_head(&repo, &mut diagnostics);

    let mut opts = StatusOptions::new();
    opts.show(StatusShow::IndexAndWorkdir)
        .include_untracked(true)
        .recurse_untracked_dirs(true)
        .include_ignored(false)
        .renames_head_to_index(true)
        .renames_index_to_workdir(true);

    let statuses = match repo.statuses(Some(&mut opts)) {
        Ok(s) => s,
        Err(err) => {
            return LocalRepositoryStatus {
                status: RepositoryAvailability::Incomplete,
                branch,
                head,
                changes: Vec::new(),
                truncated: false,
                diagnostics: vec![err.message().to_string()],
            };
        }
    };

    let mut changes = Vec::new();
    let mut truncated = false;
    for entry in statuses.iter() {
        if changes.len() >= MAX_GIT_STATUS_ENTRIES {
            truncated = true;
            diagnostics.push(format!(
                "Status output truncated at {MAX_GIT_STATUS_ENTRIES} entries"
            ));
            break;
        }
        let Some(code) = map_status_code(entry.status()) else {
            continue;
        };
        if let Some(raw_path) = entry.path() {
            changes.push(RepositoryChange {
                path: raw_path.replace('\\', "/"),
                code: code.to_string(),
            });
        }
    }

    LocalRepositoryStatus {
        status: RepositoryAvailability::Ready,
        branch,
        head,
        changes,
        truncated,
        diagnostics,
    }
}

fn append_diff_patch(
    diff: &Diff<'_>,
    out: &mut String,
    max_bytes: usize,
) -> Result<bool, DesktopError> {
    let mut truncated = false;
    let res = diff.print(DiffFormat::Patch, |_delta, _hunk, line| {
        if out.len() >= max_bytes {
            truncated = true;
            return false;
        }
        let origin = line.origin();
        let has_origin = matches!(origin, '+' | '-' | ' ');
        let content = String::from_utf8_lossy(line.content());
        let added = usize::from(has_origin) + content.len();
        if out.len().saturating_add(added) > max_bytes {
            let mut remaining = max_bytes.saturating_sub(out.len());
            if has_origin && remaining > 0 {
                out.push(origin);
                remaining -= 1;
            }
            let mut end = remaining.min(content.len());
            while end > 0 && !content.is_char_boundary(end) {
                end -= 1;
            }
            out.push_str(&content[..end]);
            truncated = true;
            return false;
        }
        if has_origin {
            out.push(origin);
        }
        out.push_str(&content);
        true
    });
    match res {
        Ok(()) => Ok(truncated),
        Err(err) if truncated && err.code() == ErrorCode::User => Ok(true),
        Err(err) => Err(err.into()),
    }
}

/// Returns unified diff patch text for staged and unstaged changes in the worktree.
pub fn diff_workdir_patch(root: &Path, rel_path: Option<&Path>) -> Result<String, DesktopError> {
    let (patch, _) = diff_workdir_patch_bounded(root, rel_path, usize::MAX)?;
    Ok(patch)
}

/// Returns unified diff patch text capped at `max_bytes`, stopping libgit2 iteration early when full.
pub fn diff_workdir_patch_bounded(
    root: &Path,
    rel_path: Option<&Path>,
    max_bytes: usize,
) -> Result<(String, bool), DesktopError> {
    let repo = Repository::discover(root)?;
    let mut diff_opts = DiffOptions::new();
    diff_opts
        .include_untracked(true)
        .show_untracked_content(true);

    if let Some(rel) = rel_path {
        let normalized = normalize_rel_path(rel)?;
        diff_opts.pathspec(to_git_slash_string(&normalized));
    }

    let mut patch = String::new();
    let truncated = match repo.head() {
        Ok(head_ref) => {
            let tree = head_ref.peel_to_tree()?;
            let diff = repo.diff_tree_to_workdir_with_index(Some(&tree), Some(&mut diff_opts))?;
            append_diff_patch(&diff, &mut patch, max_bytes)?
        }
        Err(err) if err.code() == ErrorCode::UnbornBranch || err.code() == ErrorCode::NotFound => {
            let staged = repo.diff_tree_to_index(None, None, Some(&mut diff_opts))?;
            let staged_truncated = append_diff_patch(&staged, &mut patch, max_bytes)?;
            if staged_truncated {
                true
            } else {
                let workdir = repo.diff_index_to_workdir(None, Some(&mut diff_opts))?;
                append_diff_patch(&workdir, &mut patch, max_bytes)?
            }
        }
        Err(err) => return Err(err.into()),
    };

    Ok((patch, truncated))
}

/// Stages the provided relative paths and creates a local commit (supporting unborn HEAD).
pub fn stage_and_commit(
    root: &Path,
    rel_paths: &[&Path],
    message: &str,
    author_name: &str,
    author_email: &str,
) -> Result<String, DesktopError> {
    if message.trim().is_empty() {
        return Err(DesktopError::GitOperation(
            "Commit message cannot be empty".to_string(),
        ));
    }

    let repo = Repository::discover(root)?;
    let workdir = repo.workdir().ok_or_else(|| {
        DesktopError::GitOperation("Cannot commit in a bare repository".to_string())
    })?;

    let mut index = repo.index()?;
    for rel in rel_paths {
        let normalized = normalize_rel_path(rel)?;
        let abs = workdir.join(&normalized);
        if abs.exists() {
            index.add_path(&normalized)?;
        } else {
            index.remove_path(&normalized)?;
        }
    }
    index.write()?;

    let tree_oid = index.write_tree()?;
    let tree = repo.find_tree(tree_oid)?;
    let sig = Signature::now(author_name, author_email)?;

    let commit_oid = match repo.head() {
        Ok(head_ref) => {
            let parent = head_ref.peel_to_commit()?;
            repo.commit(Some("HEAD"), &sig, &sig, message, &tree, &[&parent])?
        }
        Err(err) if err.code() == ErrorCode::UnbornBranch || err.code() == ErrorCode::NotFound => {
            repo.commit(Some("HEAD"), &sig, &sig, message, &tree, &[])?
        }
        Err(err) => return Err(err.into()),
    };

    Ok(commit_oid.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mmap::TempFileGuard;
    use std::fs;

    struct TempDirGuard {
        path: PathBuf,
    }

    impl TempDirGuard {
        fn new(prefix: &str) -> Self {
            let path = TempFileGuard::next_path(prefix, "dir");
            fs::create_dir_all(&path).unwrap();
            Self { path }
        }

        fn path(&self) -> &Path {
            &self.path
        }
    }

    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }

    #[test]
    fn test_non_repo_dir_returns_unavailable() {
        let dir = TempDirGuard::new("oxide-nonrepo");
        let status = inspect_repository(dir.path());
        assert_eq!(status.status, RepositoryAvailability::Unavailable);
        assert_eq!(status.branch, None);
        assert_eq!(status.head, None);
        assert!(status.changes.is_empty());
        assert!(!status.truncated);
    }

    #[test]
    fn test_git_lifecycle_unborn_commit_modify_diff_untracked_and_detached() {
        let dir = TempDirGuard::new("oxide-git");
        let repo = Repository::init(dir.path()).unwrap();

        // Unborn HEAD status
        let unborn = inspect_repository(dir.path());
        assert_eq!(unborn.status, RepositoryAvailability::Ready);
        assert_eq!(unborn.branch.as_deref(), Some("HEAD (unborn)"));
        assert_eq!(unborn.head, None);

        // Create file + .gitignore + ignored file
        fs::write(dir.path().join(".gitignore"), "*.log\n").unwrap();
        fs::write(dir.path().join("ignored.log"), "skip me").unwrap();
        fs::write(dir.path().join("hello.txt"), "hello world\n").unwrap();

        let pre_commit = inspect_repository(dir.path());
        assert!(pre_commit
            .changes
            .iter()
            .any(|c| c.path == "hello.txt" && c.code == "??"));
        assert!(!pre_commit.changes.iter().any(|c| c.path == "ignored.log"));

        // Stage & initial commit
        let commit1 = stage_and_commit(
            dir.path(),
            &[Path::new("hello.txt"), Path::new(".gitignore")],
            "Initial commit",
            "Oxide Tester",
            "tester@example.com",
        )
        .unwrap();
        assert_eq!(commit1.len(), 40);

        let clean = inspect_repository(dir.path());
        assert_eq!(clean.status, RepositoryAvailability::Ready);
        assert!(clean.branch.is_some());
        assert_eq!(clean.head.as_deref(), Some(&commit1[..7]));
        assert!(clean.changes.is_empty());

        // Modify tracked file and verify diff_workdir_patch + status "M"
        fs::write(dir.path().join("hello.txt"), "hello rust\n").unwrap();
        fs::write(dir.path().join("untracked.md"), "# Untracked").unwrap();

        let dirty = inspect_repository(dir.path());
        assert!(dirty
            .changes
            .iter()
            .any(|c| c.path == "hello.txt" && c.code == "M"));
        assert!(dirty
            .changes
            .iter()
            .any(|c| c.path == "untracked.md" && c.code == "??"));

        let patch = diff_workdir_patch(dir.path(), Some(Path::new("hello.txt"))).unwrap();
        assert!(patch.contains("-hello world"));
        assert!(patch.contains("+hello rust"));

        let (bounded, truncated) =
            diff_workdir_patch_bounded(dir.path(), Some(Path::new("hello.txt")), 32).unwrap();
        assert!(truncated);
        assert!(bounded.len() <= 32);

        // Second commit and detached HEAD check
        let commit2 = stage_and_commit(
            dir.path(),
            &[Path::new("hello.txt")],
            "Second commit",
            "Oxide Tester",
            "tester@example.com",
        )
        .unwrap();
        let first_oid = git2::Oid::from_str(&commit1).unwrap();
        repo.set_head_detached(first_oid).unwrap();

        let detached = inspect_repository(dir.path());
        assert_eq!(detached.status, RepositoryAvailability::Ready);
        assert_eq!(detached.branch, None);
        assert_eq!(detached.head.as_deref(), Some(&commit1[..7]));
        assert_ne!(commit1, commit2);
    }
}
