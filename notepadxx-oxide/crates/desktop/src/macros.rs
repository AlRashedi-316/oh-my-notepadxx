//! Local macro storage, starter templates, and action ID validation.

use crate::DesktopError;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

static MACRO_ID_SEQ: AtomicU64 = AtomicU64::new(0);
static ATOMIC_TMP_SEQ: AtomicU64 = AtomicU64::new(0);

/// Action IDs rejected by macro storage and validation to prevent unsafe or recursive execution.
pub const BLOCKED_ACTION_IDS: &[&str] = &[
    "eval",
    "exec",
    "shell",
    "fetch",
    "network",
    "fs_write",
    "app.save",
    "app.open",
    "app.close",
    "app.backup",
    "app.restore",
    "app.quit",
    "macro.record",
    "macro.stop",
    "macro.pause",
    "macro.playback",
    "macro.play",
    "editor.action.quickCommand",
    "workbench.action.quickOpen",
];

/// Individual step in a keystroke or transformation macro.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum MacroAction {
    InsertText { text: String },
    DeleteBackward { count: usize },
    Transform { script_code: String },
}

/// Distinguishes recorded keystroke sequences from script-based transformation macros.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum MacroKind {
    Keystroke,
    Script,
}

/// Persisted macro record mirroring `src/lib/macro-storage.ts`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MacroRecord {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub kind: MacroKind,
    pub tags: Vec<String>,
    pub created_at: u64,
    pub updated_at: u64,
    pub shortcut: Option<String>,
    pub repeat_count: u32,
    pub actions: Vec<MacroAction>,
    pub script_code: Option<String>,
}

/// Static template definition for built-in starter macros.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StarterMacroTemplate {
    pub id: &'static str,
    pub name: &'static str,
    pub description: &'static str,
    pub tags: &'static [&'static str],
    pub script_code: &'static str,
}

/// Built-in starter macros matching `BUILTIN_STARTER_MACROS` in `src/lib/macro-storage.ts`.
pub const BUILTIN_STARTER_MACROS: [StarterMacroTemplate; 5] = [
    StarterMacroTemplate {
        id: "starter-trim-trailing-whitespace",
        name: "Trim Trailing Whitespace",
        description: "Removes trailing whitespace from all lines in the document.",
        tags: &["formatting", "clean"],
        script_code: "buffer.trimLines({ leading: false, trailing: true });",
    },
    StarterMacroTemplate {
        id: "starter-format-json-document",
        name: "Format JSON Document",
        description: "Parses and pretty-prints JSON with 2-space indentation.",
        tags: &["json", "formatting"],
        script_code: "buffer.formatJson({ indent: 2 });",
    },
    StarterMacroTemplate {
        id: "starter-uppercase-selection",
        name: "Uppercase Selection",
        description: "Converts selected text or entire document to uppercase.",
        tags: &["text", "case"],
        script_code: "buffer.transformCase('upper');",
    },
    StarterMacroTemplate {
        id: "starter-lowercase-selection",
        name: "Lowercase Selection",
        description: "Converts selected text or entire document to lowercase.",
        tags: &["text", "case"],
        script_code: "buffer.transformCase('lower');",
    },
    StarterMacroTemplate {
        id: "starter-sort-lines-alphabetically",
        name: "Sort Lines Alphabetically",
        description: "Sorts lines in ascending alphabetical order.",
        tags: &["text", "sort"],
        script_code: "buffer.sortLines();",
    },
];

/// Returns `true` when `action_id` matches a blocked action ID.
pub fn is_blocked_action_id(action_id: &str) -> bool {
    let trimmed = action_id.trim();
    BLOCKED_ACTION_IDS
        .iter()
        .any(|blocked| blocked.eq_ignore_ascii_case(trimmed))
}

/// Rejects dangerous or recursive action IDs.
pub fn validate_action_id(action_id: &str) -> Result<(), DesktopError> {
    if is_blocked_action_id(action_id) {
        return Err(DesktopError::SandboxError(format!(
            "Blocked macro action ID: '{}'",
            action_id.trim()
        )));
    }
    Ok(())
}

fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

fn next_macro_id() -> String {
    let seq = MACRO_ID_SEQ.fetch_add(1, Ordering::Relaxed);
    format!("macro-{}-{seq}", now_unix_ms())
}

fn normalize_tags(tags: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::with_capacity(tags.len());
    for tag in tags {
        let lower = tag.trim().to_ascii_lowercase();
        if !lower.is_empty() && seen.insert(lower.clone()) {
            out.push(lower);
        }
    }
    out
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct PersistedMacroStore {
    macros: Vec<MacroRecord>,
}

#[derive(Serialize)]
struct PersistedMacroStoreRef<'a> {
    macros: &'a [MacroRecord],
}

fn save_slice_atomic(path: &Path, macros: &[MacroRecord]) -> Result<(), DesktopError> {
    let payload = PersistedMacroStoreRef { macros };
    let encoded = serde_json::to_vec_pretty(&payload)?;
    write_bytes_atomic(path, &encoded)?;
    Ok(())
}

/// In-memory and optional atomic JSON file store for `MacroRecord` entries.
#[derive(Debug, Default)]
pub struct MacroStore {
    file_path: Option<PathBuf>,
    macros: Vec<MacroRecord>,
}

impl MacroStore {
    /// Creates an in-memory macro store with no backing file.
    pub fn in_memory() -> Self {
        Self::default()
    }

    /// Creates a macro store backed by `path`, loading and validating any existing persisted macros.
    pub fn with_file(path: impl Into<PathBuf>) -> Result<Self, DesktopError> {
        let path = path.into();
        let macros = if path.exists() {
            let raw = fs::read_to_string(&path)?;
            let parsed: PersistedMacroStore = serde_json::from_str(&raw)?;
            parsed
                .macros
                .into_iter()
                .map(validate_and_normalize_record)
                .collect::<Result<Vec<_>, _>>()?
        } else {
            Vec::new()
        };
        Ok(Self {
            file_path: Some(path),
            macros,
        })
    }

    /// Populates the 5 built-in starter macros when the store is empty.
    pub fn ensure_starter_macros(&mut self) -> Result<&[MacroRecord], DesktopError> {
        if self.macros.is_empty() {
            let now = now_unix_ms();
            let mut next_macros = Vec::with_capacity(BUILTIN_STARTER_MACROS.len());
            for template in BUILTIN_STARTER_MACROS {
                next_macros.push(MacroRecord {
                    id: template.id.to_string(),
                    name: template.name.to_string(),
                    description: Some(template.description.to_string()),
                    kind: MacroKind::Script,
                    tags: template.tags.iter().map(|t| (*t).to_string()).collect(),
                    created_at: now,
                    updated_at: now,
                    shortcut: None,
                    repeat_count: 1,
                    actions: Vec::new(),
                    script_code: Some(template.script_code.to_string()),
                });
            }
            if let Some(path) = &self.file_path {
                save_slice_atomic(path, &next_macros)?;
            }
            self.macros = next_macros;
        }
        Ok(&self.macros)
    }

    /// Atomically persists the current macros to `file_path`, if configured.
    pub fn save_atomic(&self) -> Result<(), DesktopError> {
        let Some(path) = &self.file_path else {
            return Ok(());
        };
        save_slice_atomic(path, &self.macros)
    }

    /// Validates, normalizes, inserts or updates `record`, and persists atomically.
    pub fn save_macro(&mut self, record: MacroRecord) -> Result<MacroRecord, DesktopError> {
        let mut record = validate_and_normalize_record(record)?;
        let existing_idx = self.macros.iter().position(|m| m.id == record.id);
        let now = now_unix_ms();

        let mut next_macros = self.macros.clone();
        if let Some(idx) = existing_idx {
            let prev = &next_macros[idx];
            if record.created_at == 0 {
                record.created_at = prev.created_at;
            }
            if record.updated_at == 0 || record.updated_at == prev.updated_at {
                record.updated_at = now.max(prev.updated_at.saturating_add(1));
            }
            next_macros[idx] = record.clone();
        } else {
            if record.created_at == 0 {
                record.created_at = now;
            }
            if record.updated_at == 0 {
                record.updated_at = now;
            }
            next_macros.push(record.clone());
        }

        if let Some(path) = &self.file_path {
            save_slice_atomic(path, &next_macros)?;
        }
        self.macros = next_macros;
        Ok(record)
    }

    /// Looks up a macro by its ID.
    pub fn get_macro(&self, id: &str) -> Option<&MacroRecord> {
        self.macros.iter().find(|m| m.id == id)
    }

    /// Lists all stored macros in insertion order.
    pub fn list_macros(&self) -> &[MacroRecord] {
        &self.macros
    }

    /// Deletes a macro by ID, returning `true` if a record was removed.
    pub fn delete_macro(&mut self, id: &str) -> Result<bool, DesktopError> {
        if !self.macros.iter().any(|m| m.id == id) {
            return Ok(false);
        }
        let mut next_macros = self.macros.clone();
        next_macros.retain(|m| m.id != id);
        if let Some(path) = &self.file_path {
            save_slice_atomic(path, &next_macros)?;
        }
        self.macros = next_macros;
        Ok(true)
    }

    /// Duplicates an existing macro with a new ID and optional custom name.
    pub fn duplicate_macro(
        &mut self,
        id: &str,
        new_name: Option<&str>,
    ) -> Result<MacroRecord, DesktopError> {
        let existing = self
            .get_macro(id)
            .cloned()
            .ok_or_else(|| DesktopError::InvalidConfig(format!("Macro '{id}' does not exist")))?;

        let name = new_name
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .unwrap_or_else(|| format!("{} (Copy)", existing.name));
        let now = now_unix_ms();

        let copy = MacroRecord {
            id: next_macro_id(),
            name,
            description: existing.description,
            kind: existing.kind,
            tags: existing.tags,
            created_at: now,
            updated_at: now,
            shortcut: existing.shortcut,
            repeat_count: existing.repeat_count,
            actions: existing.actions,
            script_code: existing.script_code,
        };
        self.save_macro(copy)
    }

    /// Searches macros by case-insensitive substring query (name, description, tags) and/or tag.
    pub fn search_macros(&self, query: Option<&str>, tag: Option<&str>) -> Vec<&MacroRecord> {
        let trimmed_query = query
            .map(str::trim)
            .filter(|q| !q.is_empty())
            .map(str::to_ascii_lowercase);
        let trimmed_tag = tag
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .map(str::to_ascii_lowercase);

        self.macros
            .iter()
            .filter(|macro_rec| {
                if let Some(ref wanted_tag) = trimmed_tag {
                    if !macro_rec
                        .tags
                        .iter()
                        .any(|t| t.eq_ignore_ascii_case(wanted_tag))
                    {
                        return false;
                    }
                }
                if let Some(ref q) = trimmed_query {
                    let in_name = macro_rec.name.to_ascii_lowercase().contains(q);
                    let in_desc = macro_rec
                        .description
                        .as_deref()
                        .is_some_and(|d| d.to_ascii_lowercase().contains(q));
                    let in_tags = macro_rec
                        .tags
                        .iter()
                        .any(|t| t.to_ascii_lowercase().contains(q));
                    if !in_name && !in_desc && !in_tags {
                        return false;
                    }
                }
                true
            })
            .collect()
    }
}

fn validate_and_normalize_record(mut record: MacroRecord) -> Result<MacroRecord, DesktopError> {
    let clean_name = record.name.trim().to_string();
    if clean_name.is_empty() {
        return Err(DesktopError::InvalidConfig(
            "Macro name must not be empty".to_string(),
        ));
    }

    let clean_id = record.id.trim().to_string();
    if !clean_id.is_empty() {
        validate_action_id(&clean_id)?;
    }
    record.id = if clean_id.is_empty() {
        next_macro_id()
    } else {
        clean_id
    };
    record.name = clean_name;
    record.description = record
        .description
        .map(|d| d.trim().chars().take(500).collect::<String>())
        .filter(|d| !d.is_empty());
    record.tags = normalize_tags(record.tags);
    record.shortcut = record
        .shortcut
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    record.repeat_count = record.repeat_count.clamp(1, 10_000);
    Ok(record)
}

fn sibling_temp_path(target: &Path) -> PathBuf {
    let seq = ATOMIC_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("macros.json");
    let temp_name = format!(".{file_name}.{}.{seq}.tmp", process::id());
    match target.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent.join(temp_name),
        _ => PathBuf::from(temp_name),
    }
}

fn write_bytes_atomic(path: &Path, bytes: &[u8]) -> Result<(), std::io::Error> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }
    let tmp_path = sibling_temp_path(path);
    let res = (|| {
        let mut opts = OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut file = opts.open(&tmp_path)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&tmp_path, path)
    })();
    if res.is_err() {
        let _ = fs::remove_file(&tmp_path);
    }
    res
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mmap::TempFileGuard;

    struct CleanupFile(PathBuf);
    impl Drop for CleanupFile {
        fn drop(&mut self) {
            let _ = fs::remove_file(&self.0);
        }
    }

    #[test]
    fn test_starter_macros_and_atomic_persistence() {
        let path = TempFileGuard::next_path("oxide-macros", "json");
        let _cleanup = CleanupFile(path.clone());

        let mut store = MacroStore::with_file(&path).unwrap();
        let starters = store.ensure_starter_macros().unwrap();
        assert_eq!(starters.len(), 5);
        assert_eq!(starters[0].name, "Trim Trailing Whitespace");
        assert_eq!(
            starters[0].script_code.as_deref(),
            Some("buffer.trimLines({ leading: false, trailing: true });")
        );
        assert_eq!(starters[1].name, "Format JSON Document");
        assert_eq!(starters[2].name, "Uppercase Selection");
        assert_eq!(starters[3].name, "Lowercase Selection");
        assert_eq!(starters[4].name, "Sort Lines Alphabetically");

        // Second call does not duplicate starter macros.
        assert_eq!(store.ensure_starter_macros().unwrap().len(), 5);

        let reloaded = MacroStore::with_file(&path).unwrap();
        assert_eq!(reloaded.list_macros().len(), 5);
    }

    #[test]
    fn test_macro_crud_search_and_blocked_action_ids() {
        let mut store = MacroStore::in_memory();
        store.ensure_starter_macros().unwrap();

        for blocked in ["eval", "exec", "shell", "fetch", "network", "fs_write"] {
            assert!(is_blocked_action_id(blocked));
            let err = validate_action_id(blocked).unwrap_err();
            assert!(matches!(err, DesktopError::SandboxError(_)));

            let bad_rec = MacroRecord {
                id: blocked.to_string(),
                name: "Malicious".to_string(),
                description: None,
                kind: MacroKind::Keystroke,
                tags: vec![],
                created_at: 0,
                updated_at: 0,
                shortcut: None,
                repeat_count: 1,
                actions: vec![MacroAction::InsertText {
                    text: "x".to_string(),
                }],
                script_code: None,
            };
            assert!(matches!(
                store.save_macro(bad_rec),
                Err(DesktopError::SandboxError(_))
            ));
        }

        let custom = MacroRecord {
            id: "custom-1".to_string(),
            name: "  Header Insert  ".to_string(),
            description: Some("Inserts a banner".to_string()),
            kind: MacroKind::Keystroke,
            tags: vec!["Docs".to_string(), "docs".to_string()],
            created_at: 0,
            updated_at: 0,
            shortcut: Some("Ctrl+Alt+H".to_string()),
            repeat_count: 2,
            actions: vec![
                MacroAction::InsertText {
                    text: "// Header!".to_string(),
                },
                MacroAction::DeleteBackward { count: 1 },
            ],
            script_code: None,
        };
        let saved = store.save_macro(custom).unwrap();
        assert_eq!(saved.name, "Header Insert");
        assert_eq!(saved.tags, vec!["docs"]);
        assert!(store.get_macro("custom-1").is_some());

        let dup = store.duplicate_macro("custom-1", None).unwrap();
        assert_eq!(dup.name, "Header Insert (Copy)");
        assert_ne!(dup.id, "custom-1");

        let by_tag = store.search_macros(None, Some("json"));
        assert_eq!(by_tag.len(), 1);
        assert_eq!(by_tag[0].name, "Format JSON Document");

        let by_query = store.search_macros(Some("banner"), Some("docs"));
        assert_eq!(by_query.len(), 2);

        assert!(store.delete_macro(&dup.id).unwrap());
        assert!(!store.delete_macro(&dup.id).unwrap());
        assert_eq!(store.list_macros().len(), 6);
    }

    #[test]
    fn test_transactional_persistence_leaves_memory_unchanged_on_error() {
        let blocker_file = TempFileGuard::next_path("oxide-macros-blocker", "txt");
        let _cleanup = CleanupFile(blocker_file.clone());
        fs::write(&blocker_file, b"not-a-directory").unwrap();
        let bad_storage_path = blocker_file.join("macros.json");

        // 1. ensure_starter_macros leaves self.macros empty if persistence fails.
        let mut empty_store = MacroStore::with_file(&bad_storage_path).unwrap();
        assert!(empty_store.ensure_starter_macros().is_err());
        assert!(empty_store.list_macros().is_empty());

        // 2. save_macro and delete_macro leave existing in-memory macros unchanged on failure.
        let mut store = MacroStore::in_memory();
        store.ensure_starter_macros().unwrap();
        let snapshot = store.list_macros().to_vec();
        store.file_path = Some(bad_storage_path);

        let new_rec = MacroRecord {
            id: "new-macro".to_string(),
            name: "New Macro".to_string(),
            description: None,
            kind: MacroKind::Keystroke,
            tags: vec![],
            created_at: 1,
            updated_at: 1,
            shortcut: None,
            repeat_count: 1,
            actions: vec![MacroAction::InsertText {
                text: "hi".to_string(),
            }],
            script_code: None,
        };
        assert!(store.save_macro(new_rec).is_err());
        assert_eq!(store.list_macros(), snapshot.as_slice());

        let mut updated = snapshot[0].clone();
        updated.name = "Modified Name".to_string();
        assert!(store.save_macro(updated).is_err());
        assert_eq!(store.list_macros(), snapshot.as_slice());

        assert!(store.delete_macro(&snapshot[0].id).is_err());
        assert_eq!(store.list_macros(), snapshot.as_slice());
    }

    #[test]
    fn test_with_file_validates_loaded_records_and_sets_private_permissions() {
        let path = TempFileGuard::next_path("oxide-macros-validate", "json");
        let _cleanup = CleanupFile(path.clone());

        // 1. Blocked action ID in persisted JSON is rejected on load.
        let blocked_json = r#"{
            "macros": [{
                "id": "EVAL",
                "name": "Bad",
                "description": null,
                "kind": "keystroke",
                "tags": [],
                "created_at": 1,
                "updated_at": 1,
                "shortcut": null,
                "repeat_count": 1,
                "actions": [],
                "script_code": null
            }]
        }"#;
        fs::write(&path, blocked_json).unwrap();
        assert!(matches!(
            MacroStore::with_file(&path),
            Err(DesktopError::SandboxError(_))
        ));

        // 2. Blank name in persisted JSON is rejected on load.
        let empty_name_json = r#"{
            "macros": [{
                "id": "ok-id",
                "name": "   ",
                "description": null,
                "kind": "keystroke",
                "tags": [],
                "created_at": 1,
                "updated_at": 1,
                "shortcut": null,
                "repeat_count": 1,
                "actions": [],
                "script_code": null
            }]
        }"#;
        fs::write(&path, empty_name_json).unwrap();
        assert!(matches!(
            MacroStore::with_file(&path),
            Err(DesktopError::InvalidConfig(_))
        ));

        // 3. Oversized repeat_count is clamped and tags/names normalized on load.
        let clamped_json = r#"{
            "macros": [{
                "id": "ok-id",
                "name": "  Trimmed  ",
                "description": null,
                "kind": "keystroke",
                "tags": ["TagA", "taga"],
                "created_at": 1,
                "updated_at": 1,
                "shortcut": "  Ctrl+M  ",
                "repeat_count": 999999,
                "actions": [],
                "script_code": null
            }]
        }"#;
        fs::write(&path, clamped_json).unwrap();
        let store = MacroStore::with_file(&path).unwrap();
        let loaded = &store.list_macros()[0];
        assert_eq!(loaded.name, "Trimmed");
        assert_eq!(loaded.tags, vec!["taga"]);
        assert_eq!(loaded.shortcut.as_deref(), Some("Ctrl+M"));
        assert_eq!(loaded.repeat_count, 10_000);

        // 4. Atomic save writes 0o600 permissions on Unix.
        store.save_atomic().unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }
    }
}
