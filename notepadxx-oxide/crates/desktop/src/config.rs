use crate::DesktopError;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process;
use std::sync::atomic::{AtomicU64, Ordering};

pub const MIN_FONT_SIZE: u16 = 10;
pub const MAX_FONT_SIZE: u16 = 32;
pub const DEFAULT_FONT_SIZE: u16 = 14;

static ATOMIC_SAVE_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum ThemeMode {
    Light,
    Dark,
    #[default]
    System,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum QuickSlashAction {
    #[default]
    Search,
    CommandBar,
    Disabled,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum SplitDirection {
    #[default]
    Horizontal,
    Vertical,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum PaneId {
    #[default]
    A,
    B,
}

impl PaneId {
    pub fn other(self) -> Self {
        match self {
            Self::A => Self::B,
            Self::B => Self::A,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum PaneRole {
    #[default]
    Editor,
    Preview,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct PaneConfig {
    pub file_id: Option<String>,
    pub wrap: bool,
    pub role: PaneRole,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct LayoutState {
    pub split: bool,
    pub direction: SplitDirection,
    pub sizes: [f64; 2],
    pub focused: PaneId,
    pub pane_a: PaneConfig,
    pub pane_b: PaneConfig,
}

impl Default for LayoutState {
    fn default() -> Self {
        Self {
            split: false,
            direction: SplitDirection::Horizontal,
            sizes: [50.0, 50.0],
            focused: PaneId::A,
            pane_a: PaneConfig::default(),
            pane_b: PaneConfig::default(),
        }
    }
}

impl LayoutState {
    pub fn pane(&self, id: PaneId) -> &PaneConfig {
        match id {
            PaneId::A => &self.pane_a,
            PaneId::B => &self.pane_b,
        }
    }

    pub fn pane_mut(&mut self, id: PaneId) -> &mut PaneConfig {
        match id {
            PaneId::A => &mut self.pane_a,
            PaneId::B => &mut self.pane_b,
        }
    }

    /// Normalizes pane sizes, focus, and enforces the no-duplicate-editor-pane invariant.
    /// When `valid_file_ids` is `Some`, unknown `file_id`s are resolved against the known tabs.
    pub fn sanitize(&mut self, valid_file_ids: Option<&[String]>) {
        self.sizes = normalize_layout_sizes(self.sizes);

        if let Some(ids) = valid_file_ids {
            let valid_set: HashSet<&str> = ids.iter().map(String::as_str).collect();
            let fallback = ids.first().cloned();

            let pane_a_valid = self
                .pane_a
                .file_id
                .as_deref()
                .is_some_and(|id| valid_set.contains(id));
            if !pane_a_valid {
                self.pane_a.file_id = fallback;
            }

            if !self.split {
                self.focused = PaneId::A;
                self.pane_b = PaneConfig::default();
                return;
            }

            let pane_b_valid = self
                .pane_b
                .file_id
                .as_deref()
                .is_some_and(|id| valid_set.contains(id));
            let same_editor = self.pane_a.file_id.is_some()
                && self.pane_a.file_id == self.pane_b.file_id
                && self.pane_a.role == PaneRole::Editor
                && self.pane_b.role == PaneRole::Editor;

            if !pane_b_valid || same_editor {
                let alt = ids
                    .iter()
                    .find(|id| Some((*id).as_str()) != self.pane_a.file_id.as_deref())
                    .cloned();
                if let Some(alt_id) = alt {
                    self.pane_b.file_id = Some(alt_id);
                    if same_editor || !pane_b_valid {
                        self.pane_b.role = PaneRole::Editor;
                    }
                } else {
                    self.split = false;
                    self.focused = PaneId::A;
                    self.pane_b = PaneConfig::default();
                }
            }
            return;
        }

        if !self.split {
            self.focused = PaneId::A;
            self.pane_b = PaneConfig::default();
            return;
        }

        let same_editor = self.pane_a.file_id.is_some()
            && self.pane_a.file_id == self.pane_b.file_id
            && self.pane_a.role == PaneRole::Editor
            && self.pane_b.role == PaneRole::Editor;
        if same_editor {
            self.split = false;
            self.focused = PaneId::A;
            self.pane_b = PaneConfig::default();
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkspaceFileMeta {
    pub id: String,
    pub name: String,
    pub language: String,
    #[serde(default)]
    pub path: Option<String>,
    #[serde(default)]
    pub saved_content_hash: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct DesktopConfig {
    pub revision: u64,
    pub theme: ThemeMode,
    pub font_size: u16,
    pub quick_slash_action: QuickSlashAction,
    pub layout: LayoutState,
    pub files: Vec<WorkspaceFileMeta>,
}

impl Default for DesktopConfig {
    fn default() -> Self {
        Self {
            revision: 0,
            theme: ThemeMode::System,
            font_size: DEFAULT_FONT_SIZE,
            quick_slash_action: QuickSlashAction::Search,
            layout: LayoutState::default(),
            files: Vec::new(),
        }
    }
}

impl DesktopConfig {
    /// Clamps font size, normalizes layout sizes, validates FNV-1a hashes,
    /// deduplicates file metadata, and resolves duplicate editor panes.
    pub fn sanitize(&mut self) {
        self.font_size = clamp_font_size(self.font_size);

        let mut seen_ids = HashSet::new();
        self.files.retain(|f| seen_ids.insert(f.id.clone()));
        for file in &mut self.files {
            file.saved_content_hash = file
                .saved_content_hash
                .as_deref()
                .filter(|hash| is_valid_fnv1a_hex(hash))
                .map(|hash| hash.to_ascii_lowercase());
        }

        if self.files.is_empty() {
            self.layout.sanitize(None);
        } else {
            let ids: Vec<String> = self.files.iter().map(|f| f.id.clone()).collect();
            self.layout.sanitize(Some(&ids));
        }
    }
}

/// Clamps font size into the supported `[10, 32]` px range.
pub fn clamp_font_size(font_size: u16) -> u16 {
    font_size.clamp(MIN_FONT_SIZE, MAX_FONT_SIZE)
}

/// Normalizes two pane split percentages so both are strictly positive and sum to `100.0`.
pub fn normalize_layout_sizes(sizes: [f64; 2]) -> [f64; 2] {
    let [a, b] = sizes;
    if !a.is_finite() || !b.is_finite() || a <= 0.0 || b <= 0.0 {
        return [50.0, 50.0];
    }
    let sum = a + b;
    if !sum.is_finite() || sum <= 0.0 {
        return [50.0, 50.0];
    }
    let norm_a = (a / sum) * 100.0;
    let norm_b = 100.0 - norm_a;
    if !norm_a.is_finite() || !norm_b.is_finite() || norm_a <= 0.0 || norm_b <= 0.0 {
        return [50.0, 50.0];
    }
    [norm_a, norm_b]
}

/// Validates an 8-character hexadecimal FNV-1a digest.
pub fn is_valid_fnv1a_hex(hash: &str) -> bool {
    hash.len() == 8 && hash.bytes().all(|b| b.is_ascii_hexdigit())
}

fn sibling_temp_path(target: &Path) -> PathBuf {
    let seq = ATOMIC_SAVE_SEQ.fetch_add(1, Ordering::Relaxed);
    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("config.toml");
    let temp_name = format!(".{file_name}.{}.{seq}.tmp", process::id());
    match target.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent.join(temp_name),
        _ => PathBuf::from(temp_name),
    }
}

/// Atomically persists `config` as TOML via a sibling temp file and rename.
pub fn save_config_atomic(path: &Path, config: &DesktopConfig) -> Result<(), DesktopError> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }

    let mut clean = config.clone();
    clean.sanitize();
    let encoded = toml::to_string_pretty(&clean)?;

    let tmp_path = sibling_temp_path(path);
    let write_res = (|| -> Result<(), DesktopError> {
        let mut opts = OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut file = opts.open(&tmp_path)?;
        file.write_all(encoded.as_bytes())?;
        file.sync_all()?;
        drop(file);
        fs::rename(&tmp_path, path)?;
        Ok(())
    })();

    if write_res.is_err() {
        let _ = fs::remove_file(&tmp_path);
    }
    write_res
}

/// Reads and sanitizes a `DesktopConfig` from a `config.toml` file.
pub fn load_config(path: &Path) -> Result<DesktopConfig, DesktopError> {
    let raw = fs::read_to_string(path)?;
    let mut config: DesktopConfig = toml::from_str(&raw)?;
    config.sanitize();
    Ok(config)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mmap::TempFileGuard;

    #[test]
    fn test_config_toml_round_trip_and_atomic_save() {
        let path = TempFileGuard::next_path("oxide-config", "toml");
        let _cleanup = TempCleanup(path.clone());

        let mut cfg = DesktopConfig {
            revision: 7,
            theme: ThemeMode::Dark,
            font_size: 16,
            quick_slash_action: QuickSlashAction::CommandBar,
            layout: LayoutState {
                split: true,
                direction: SplitDirection::Vertical,
                sizes: [30.0, 70.0],
                focused: PaneId::B,
                pane_a: PaneConfig {
                    file_id: Some("tab-1".to_string()),
                    wrap: true,
                    role: PaneRole::Editor,
                },
                pane_b: PaneConfig {
                    file_id: Some("tab-2".to_string()),
                    wrap: false,
                    role: PaneRole::Preview,
                },
            },
            files: vec![
                WorkspaceFileMeta {
                    id: "tab-1".to_string(),
                    name: "notes.md".to_string(),
                    language: "markdown".to_string(),
                    path: Some("notes.md".to_string()),
                    saved_content_hash: Some("DEADBEEF".to_string()),
                },
                WorkspaceFileMeta {
                    id: "tab-2".to_string(),
                    name: "main.rs".to_string(),
                    language: "rust".to_string(),
                    path: None,
                    saved_content_hash: Some("0123abcd".to_string()),
                },
            ],
        };

        save_config_atomic(&path, &cfg).expect("atomic save failed");
        let loaded = load_config(&path).expect("load_config failed");

        cfg.files[0].saved_content_hash = Some("deadbeef".to_string());
        assert_eq!(loaded, cfg);

        // Overwrite atomically with updated revision.
        cfg.revision = 8;
        save_config_atomic(&path, &cfg).expect("second atomic save failed");
        let reloaded = load_config(&path).expect("second load_config failed");
        assert_eq!(reloaded.revision, 8);
    }

    #[test]
    fn test_font_size_clamping_and_fnv1a_validation() {
        assert_eq!(clamp_font_size(4), 10);
        assert_eq!(clamp_font_size(14), 14);
        assert_eq!(clamp_font_size(99), 32);

        assert!(is_valid_fnv1a_hex("0123abcd"));
        assert!(is_valid_fnv1a_hex("DEADBEEF"));
        assert!(!is_valid_fnv1a_hex("1234567"));
        assert!(!is_valid_fnv1a_hex("123456789"));
        assert!(!is_valid_fnv1a_hex("zzzzzzzz"));

        let mut cfg = DesktopConfig {
            font_size: 4,
            files: vec![WorkspaceFileMeta {
                id: "1".to_string(),
                name: "a.txt".to_string(),
                language: "plaintext".to_string(),
                path: None,
                saved_content_hash: Some("not-a-hash".to_string()),
            }],
            ..Default::default()
        };
        cfg.sanitize();
        assert_eq!(cfg.font_size, 10);
        assert_eq!(cfg.files[0].saved_content_hash, None);
    }

    #[test]
    fn test_layout_size_normalization() {
        assert_eq!(normalize_layout_sizes([0.0, 100.0]), [50.0, 50.0]);
        assert_eq!(normalize_layout_sizes([-10.0, 110.0]), [50.0, 50.0]);
        assert_eq!(normalize_layout_sizes([f64::NAN, 50.0]), [50.0, 50.0]);

        let norm = normalize_layout_sizes([1.0, 3.0]);
        assert!((norm[0] - 25.0).abs() < 1e-9);
        assert!((norm[1] - 75.0).abs() < 1e-9);
        assert!(((norm[0] + norm[1]) - 100.0).abs() < 1e-9);
    }

    #[test]
    fn test_duplicate_editor_pane_sanitization_and_preview_allowance() {
        let files = vec![
            WorkspaceFileMeta {
                id: "tab-1".to_string(),
                name: "doc.md".to_string(),
                language: "markdown".to_string(),
                path: None,
                saved_content_hash: None,
            },
            WorkspaceFileMeta {
                id: "tab-2".to_string(),
                name: "other.txt".to_string(),
                language: "plaintext".to_string(),
                path: None,
                saved_content_hash: None,
            },
        ];

        // Duplicate Editor+Editor on tab-1 with two tabs resolves pane_b to tab-2.
        let mut cfg = DesktopConfig {
            files: files.clone(),
            layout: LayoutState {
                split: true,
                direction: SplitDirection::Horizontal,
                sizes: [60.0, 40.0],
                focused: PaneId::B,
                pane_a: PaneConfig {
                    file_id: Some("tab-1".to_string()),
                    wrap: false,
                    role: PaneRole::Editor,
                },
                pane_b: PaneConfig {
                    file_id: Some("tab-1".to_string()),
                    wrap: true,
                    role: PaneRole::Editor,
                },
            },
            ..Default::default()
        };
        cfg.sanitize();
        assert!(cfg.layout.split);
        assert_eq!(cfg.layout.pane_a.file_id.as_deref(), Some("tab-1"));
        assert_eq!(cfg.layout.pane_b.file_id.as_deref(), Some("tab-2"));

        // Editor + Preview on the same tab-1 is preserved.
        let mut preview_cfg = DesktopConfig {
            files: vec![files[0].clone()],
            layout: LayoutState {
                split: true,
                direction: SplitDirection::Horizontal,
                sizes: [50.0, 50.0],
                focused: PaneId::B,
                pane_a: PaneConfig {
                    file_id: Some("tab-1".to_string()),
                    wrap: false,
                    role: PaneRole::Editor,
                },
                pane_b: PaneConfig {
                    file_id: Some("tab-1".to_string()),
                    wrap: false,
                    role: PaneRole::Preview,
                },
            },
            ..Default::default()
        };
        preview_cfg.sanitize();
        assert!(preview_cfg.layout.split);
        assert_eq!(preview_cfg.layout.pane_a.file_id.as_deref(), Some("tab-1"));
        assert_eq!(preview_cfg.layout.pane_b.file_id.as_deref(), Some("tab-1"));
        assert_eq!(preview_cfg.layout.pane_b.role, PaneRole::Preview);

        // Duplicate Editor+Editor with only 1 tab collapses split.
        let mut single_tab_cfg = DesktopConfig {
            files: vec![files[0].clone()],
            layout: LayoutState {
                split: true,
                pane_a: PaneConfig {
                    file_id: Some("tab-1".to_string()),
                    wrap: false,
                    role: PaneRole::Editor,
                },
                pane_b: PaneConfig {
                    file_id: Some("tab-1".to_string()),
                    wrap: false,
                    role: PaneRole::Editor,
                },
                ..Default::default()
            },
            ..Default::default()
        };
        single_tab_cfg.sanitize();
        assert!(!single_tab_cfg.layout.split);
        assert_eq!(single_tab_cfg.layout.focused, PaneId::A);
        assert_eq!(single_tab_cfg.layout.pane_b.file_id, None);
    }

    #[test]
    fn test_invalid_toml_returns_error() {
        let path = TempFileGuard::next_path("oxide-bad-config", "toml");
        let _cleanup = TempCleanup(path.clone());
        fs::write(&path, "font_size = \"not-an-int\"\n[broken").unwrap();

        let err = load_config(&path).unwrap_err();
        assert!(matches!(err, DesktopError::TomlDeserialize(_)));
    }

    struct TempCleanup(PathBuf);
    impl Drop for TempCleanup {
        fn drop(&mut self) {
            let _ = fs::remove_file(&self.0);
        }
    }
}
