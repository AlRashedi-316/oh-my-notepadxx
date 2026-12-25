use crate::assets::{HttpTransport, OfflineAssetManager};
use crate::config::{
    DesktopConfig, LayoutState, PaneConfig, PaneId, PaneRole, SplitDirection, ThemeMode,
    WorkspaceFileMeta,
};
use crate::git::{inspect_repository, LocalRepositoryStatus};
use crate::ipc::{WorkspaceSyncEngine, WorkspaceSyncMessage, WorkspaceSyncOutcome};
use crate::preview::{
    build_html_preview_document, escape_html, render_markdown_preview,
    validate_and_summarize_excalidraw, ContainedPreviewDocument, HtmlPreviewPolicyOptions,
};
use crate::sandbox::{
    run_script_sandboxed, run_script_sandboxed_with_worker, SandboxExecutionReport,
};
use crate::updater::{check_remote_version, CheckUpdateOptions, UpdateCheckResult};
use crate::DesktopError;
use notepadxx_core::buffer::OxideBuffer;
use notepadxx_core::cursor::{CursorPosition, Selection, SelectionSet};
use notepadxx_core::parity::{compute_viewport_layout, AssetDiagnosticState, ViewportLayout};
use notepadxx_core::syntax::{extract_outline, OutlineResult};
use std::collections::{BTreeMap, HashMap};
use std::fs::{self, OpenOptions};
use std::io::{BufWriter, Write};
#[cfg(unix)]
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::process;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

const MAX_PREVIEW_LINE_CHARS: usize = 4096;
const MIN_VIEWPORT_SLICE_LINES: usize = 64;
static ATOMIC_SAVE_SEQ: AtomicU64 = AtomicU64::new(0);

/// Cursor movement actions supported by `DesktopShell::move_focused_cursor`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CursorMove {
    Left,
    Right,
    Up,
    Down,
    LineStart,
    LineEnd,
    PageUp(usize),
    PageDown(usize),
}

/// An open editor tab backed by a Rope `OxideBuffer` and multi-cursor `SelectionSet`.
#[derive(Debug, Clone)]
pub struct TabDocument {
    pub id: String,
    pub name: String,
    pub language: String,
    pub path: Option<PathBuf>,
    pub buffer: OxideBuffer,
    pub cursors: SelectionSet,
}

/// Snapshot of a single visible pane sent to a `ShellRenderer`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PaneRenderSnapshot {
    pub pane_id: PaneId,
    pub file_id: Option<String>,
    pub file_name: Option<String>,
    pub role: PaneRole,
    pub wrap: bool,
    pub focused: bool,
    pub dirty: bool,
    pub line_count: usize,
    pub cursor_count: usize,
    pub scroll_line: usize,
    pub cursor_line: usize,
    pub cursor_col: usize,
    pub preview_text: Option<String>,
}

/// Immutable UI frame state rendered by `ShellRenderer` implementations.
#[derive(Debug, Clone, PartialEq)]
pub struct ShellFrameSnapshot {
    pub revision: u64,
    pub theme: ThemeMode,
    pub font_size: u16,
    pub split: bool,
    pub direction: SplitDirection,
    pub sizes: [f64; 2],
    pub focused_pane: PaneId,
    pub panes: Vec<PaneRenderSnapshot>,
    pub open_tabs: Vec<String>,
    pub tab_entries: Vec<(String, String, bool)>,
    pub viewport: ViewportLayout,
    pub asset_diagnostics: BTreeMap<String, AssetDiagnosticState>,
    pub git_status: Option<LocalRepositoryStatus>,
}

/// Pure-Rust UI rendering target trait (headless in CI/tests, native backend later).
pub trait ShellRenderer {
    fn render(&mut self, frame: &ShellFrameSnapshot);
}

/// Headless renderer storing rendered frames for deterministic assertions.
#[derive(Debug, Default)]
pub struct HeadlessRenderer {
    pub frames: Vec<ShellFrameSnapshot>,
}

impl HeadlessRenderer {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn last_frame(&self) -> Option<&ShellFrameSnapshot> {
        self.frames.last()
    }

    pub fn frame_count(&self) -> usize {
        self.frames.len()
    }

    pub fn clear(&mut self) {
        self.frames.clear();
    }
}

impl ShellRenderer for HeadlessRenderer {
    fn render(&mut self, frame: &ShellFrameSnapshot) {
        self.frames.push(frame.clone());
    }
}

/// Pure-Rust headless desktop application state and command controller.
#[derive(Debug)]
pub struct DesktopShell {
    tabs: Vec<TabDocument>,
    layout: LayoutState,
    config: DesktopConfig,
    sync_engine: WorkspaceSyncEngine,
    viewport: ViewportLayout,
    asset_diagnostics: HashMap<String, AssetDiagnosticState>,
    git_status: Option<LocalRepositoryStatus>,
    last_update_check: Option<UpdateCheckResult>,
    scroll_lines: [usize; 2],
}

/// Returns `true` if `name` (with or without extensions, case-insensitive) is a Windows reserved device name.
pub fn is_windows_reserved_device_name(name: &str) -> bool {
    let trimmed = name.trim().trim_end_matches([' ', '.']);
    let stem = trimmed
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end_matches(' ');
    matches!(
        stem.to_ascii_uppercase().as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    )
}

/// Validates a single-segment tab display name (no path separators, control characters,
/// traversal segments, trailing dots, invalid filename characters, or Windows reserved names).
pub fn validate_tab_name(raw_name: &str) -> Result<String, DesktopError> {
    if raw_name.chars().any(char::is_control) {
        return Err(DesktopError::InvalidPath(
            "tab name cannot contain control characters".to_string(),
        ));
    }
    let trimmed = raw_name.trim();
    if trimmed.is_empty()
        || trimmed == "."
        || trimmed.ends_with('.')
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
        || trimmed
            .chars()
            .any(|c| matches!(c, ':' | '*' | '?' | '"' | '<' | '>' | '|'))
    {
        return Err(DesktopError::InvalidPath(
            "tab name cannot be empty, '.', end with '.', or contain path/reserved characters"
                .to_string(),
        ));
    }
    if trimmed.chars().count() > 255 {
        return Err(DesktopError::InvalidPath(
            "tab name cannot exceed 255 characters".to_string(),
        ));
    }
    if is_windows_reserved_device_name(trimmed) {
        return Err(DesktopError::InvalidPath(format!(
            "tab name '{trimmed}' uses a reserved system device name"
        )));
    }
    Ok(trimmed.to_string())
}

impl DesktopShell {
    pub fn new(window_id: impl Into<String>, mut config: DesktopConfig) -> Self {
        config.sanitize();
        let revision = config.revision;
        let tabs: Vec<TabDocument> = config
            .files
            .iter()
            .map(|meta| {
                let mut buffer = OxideBuffer::new();
                buffer.set_saved_hash(meta.saved_content_hash.clone());
                TabDocument {
                    id: meta.id.clone(),
                    name: meta.name.clone(),
                    language: meta.language.clone(),
                    path: meta.path.as_ref().map(PathBuf::from),
                    buffer,
                    cursors: SelectionSet::single(Selection::point(CursorPosition::default())),
                }
            })
            .collect();

        let layout = config.layout.clone();
        Self {
            tabs,
            layout,
            config,
            sync_engine: WorkspaceSyncEngine::new(window_id, revision),
            viewport: compute_viewport_layout(1280.0, 800.0, 16.0),
            asset_diagnostics: HashMap::new(),
            git_status: None,
            last_update_check: None,
            scroll_lines: [0, 0],
        }
    }

    pub fn tabs(&self) -> &[TabDocument] {
        &self.tabs
    }

    pub fn tab(&self, id: &str) -> Option<&TabDocument> {
        self.tabs.iter().find(|t| t.id == id)
    }

    pub fn tab_mut(&mut self, id: &str) -> Option<&mut TabDocument> {
        self.tabs.iter_mut().find(|t| t.id == id)
    }

    pub fn layout(&self) -> &LayoutState {
        &self.layout
    }

    pub fn config(&self) -> &DesktopConfig {
        &self.config
    }

    pub fn viewport(&self) -> &ViewportLayout {
        &self.viewport
    }

    pub fn asset_diagnostics(&self) -> &HashMap<String, AssetDiagnosticState> {
        &self.asset_diagnostics
    }

    pub fn git_status(&self) -> Option<&LocalRepositoryStatus> {
        self.git_status.as_ref()
    }

    pub fn last_update_check(&self) -> Option<&UpdateCheckResult> {
        self.last_update_check.as_ref()
    }

    pub fn sync_engine(&self) -> &WorkspaceSyncEngine {
        &self.sync_engine
    }

    pub fn active_tab(&self) -> Option<&TabDocument> {
        let active_id = self.layout.pane(self.layout.focused).file_id.as_deref()?;
        self.tab(active_id)
    }

    pub fn active_tab_mut(&mut self) -> Option<&mut TabDocument> {
        let active_id = self.layout.pane(self.layout.focused).file_id.clone()?;
        self.tabs.iter_mut().find(|t| t.id == active_id)
    }

    /// Extracts the structural or Tree-sitter AST outline for `tab_id`.
    pub fn tab_outline(&self, tab_id: &str) -> Option<OutlineResult> {
        let tab = self.tab(tab_id)?;
        Some(extract_outline(
            &tab.buffer.to_string(),
            &tab.language,
            &tab.name,
        ))
    }

    /// Extracts the structural or Tree-sitter AST outline for the active focused tab.
    pub fn active_outline(&self) -> Option<OutlineResult> {
        let active_id = self.layout.pane(self.layout.focused).file_id.as_deref()?;
        self.tab_outline(active_id)
    }

    /// Opens a tab (or focuses it if already open) and marks its initial content as saved.
    pub fn open_tab(
        &mut self,
        id: impl Into<String>,
        name: impl Into<String>,
        language: impl Into<String>,
        path: Option<PathBuf>,
        content: &str,
    ) -> &TabDocument {
        let id = id.into();
        if self.tabs.iter().any(|t| t.id == id) {
            let _ = self.switch_tab(&id);
            return self.tab(&id).expect("tab exists");
        }

        let buffer = OxideBuffer::from_str(content);
        self.insert_loaded_tab(id.clone(), name.into(), language.into(), path, buffer);
        self.tab(&id).expect("tab inserted")
    }

    /// Loads a file from disk via `memmap2`, infers its language, focuses it, and returns its tab ID.
    pub fn open_file(&mut self, path: &Path) -> Result<String, DesktopError> {
        if let Some(existing) = self.tabs.iter().find(|t| t.path.as_deref() == Some(path)) {
            let existing_id = existing.id.clone();
            let _ = self.switch_tab(&existing_id);
            return Ok(existing_id);
        }

        let buffer = crate::mmap::load_file(path)?;
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .map(String::from)
            .unwrap_or_else(|| path.to_string_lossy().into_owned());
        let id = self.next_unique_tab_id(&name);
        let language = infer_language_from_path(path).to_string();
        self.insert_loaded_tab(id.clone(), name, language, Some(path.to_path_buf()), buffer);
        Ok(id)
    }

    /// Atomically writes `tab_id` to `target_path` (or its existing path), marks it saved, and bumps sync revision.
    pub fn save_tab_to(
        &mut self,
        tab_id: &str,
        target_path: Option<&Path>,
    ) -> Result<PathBuf, DesktopError> {
        let tab_idx = self
            .tabs
            .iter()
            .position(|t| t.id == tab_id)
            .ok_or_else(|| DesktopError::TabNotFound(tab_id.to_string()))?;
        let path = match target_path {
            Some(p) => p.to_path_buf(),
            None => self.tabs[tab_idx]
                .path
                .clone()
                .ok_or_else(|| DesktopError::InvalidPath("tab has no file path".to_string()))?,
        };

        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent)?;
            }
        }

        let tmp_path = sibling_temp_path(&path);
        let write_res = (|| -> Result<(), DesktopError> {
            let mut opts = OpenOptions::new();
            opts.write(true).create_new(true);
            #[cfg(unix)]
            opts.mode(0o600);
            let file = opts.open(&tmp_path)?;
            let mut writer = BufWriter::with_capacity(64 * 1024, file);
            for chunk in self.tabs[tab_idx].buffer.rope().chunks() {
                writer.write_all(chunk.as_bytes())?;
            }
            writer.flush()?;
            let file = writer.into_inner().map_err(|e| e.into_error())?;
            file.sync_all()?;
            drop(file);
            fs::rename(&tmp_path, &path)?;
            Ok(())
        })();

        if write_res.is_err() {
            let _ = fs::remove_file(&tmp_path);
        }
        write_res?;

        if target_path.is_some() {
            let name = path
                .file_name()
                .and_then(|n| n.to_str())
                .map(String::from)
                .unwrap_or_else(|| path.to_string_lossy().into_owned());
            let tab = &mut self.tabs[tab_idx];
            tab.path = Some(path.clone());
            tab.name = name.clone();
            if tab.language == "plaintext" {
                tab.language = infer_language_from_path(&path).to_string();
            }
            let language = tab.language.clone();
            if let Some(meta) = self.config.files.iter_mut().find(|f| f.id == tab_id) {
                meta.path = Some(path.to_string_lossy().into_owned());
                meta.name = name;
                meta.language = language;
            }
        }

        let saved_hash = self.tabs[tab_idx].buffer.mark_saved();
        if let Some(meta) = self.config.files.iter_mut().find(|f| f.id == tab_id) {
            meta.saved_content_hash = Some(saved_hash);
        }
        let _ = self.sync_engine.next_outgoing(self.config.clone(), 0);
        self.config.revision = self.sync_engine.local_revision();
        Ok(path)
    }

    /// Atomically writes the active focused tab's buffer to disk, marks it saved, and bumps sync revision.
    pub fn save_active_tab(&mut self) -> Result<PathBuf, DesktopError> {
        let active_id = self
            .layout
            .pane(self.layout.focused)
            .file_id
            .clone()
            .ok_or_else(|| DesktopError::TabNotFound("no active tab".to_string()))?;
        self.save_tab_to(&active_id, None)
    }

    fn next_unique_tab_id(&self, base: &str) -> String {
        let base = if base.is_empty() { "untitled" } else { base };
        if !self.tabs.iter().any(|t| t.id == base) {
            return base.to_string();
        }
        let mut suffix = 2usize;
        loop {
            let candidate = format!("{base}-{suffix}");
            if !self.tabs.iter().any(|t| t.id == candidate) {
                return candidate;
            }
            suffix += 1;
        }
    }

    fn insert_loaded_tab(
        &mut self,
        id: String,
        name: String,
        language: String,
        path: Option<PathBuf>,
        mut buffer: OxideBuffer,
    ) {
        let hash = buffer.mark_saved();
        self.config.files.push(WorkspaceFileMeta {
            id: id.clone(),
            name: name.clone(),
            language: language.clone(),
            path: path.as_ref().map(|p| p.to_string_lossy().into_owned()),
            saved_content_hash: Some(hash),
        });

        self.tabs.push(TabDocument {
            id: id.clone(),
            name,
            language,
            path,
            buffer,
            cursors: SelectionSet::single(Selection::point(CursorPosition::default())),
        });

        if self.layout.pane_a.file_id.is_none() {
            self.layout.pane_a.file_id = Some(id);
            self.layout.pane_a.role = PaneRole::Editor;
            self.layout.focused = PaneId::A;
            self.scroll_lines[0] = 0;
        } else {
            let _ = self.switch_tab(&id);
        }
        self.sync_config_layout();
    }

    /// Closes `tab_id` and updates panes cleanly, collapsing split if needed.
    pub fn close_tab(&mut self, tab_id: &str) -> Result<(), DesktopError> {
        let Some(pos) = self.tabs.iter().position(|t| t.id == tab_id) else {
            return Err(DesktopError::TabNotFound(tab_id.to_string()));
        };
        self.tabs.remove(pos);
        self.config.files.retain(|f| f.id != tab_id);

        if self.tabs.is_empty() {
            self.layout = LayoutState::default();
            self.scroll_lines = [0, 0];
            self.sync_config_layout();
            return Ok(());
        }

        if !self.layout.split {
            if self.layout.pane_a.file_id.as_deref() == Some(tab_id) {
                self.layout.pane_a.file_id = Some(self.tabs[0].id.clone());
                self.layout.pane_a.role = PaneRole::Editor;
                self.scroll_lines[0] = 0;
            }
            self.sync_config_layout();
            return Ok(());
        }

        let a_closed = self.layout.pane_a.file_id.as_deref() == Some(tab_id);
        let b_closed = self.layout.pane_b.file_id.as_deref() == Some(tab_id);

        if a_closed && b_closed {
            self.layout = LayoutState::default();
            self.layout.pane_a.file_id = Some(self.tabs[0].id.clone());
            self.scroll_lines = [0, 0];
        } else if a_closed {
            self.scroll_lines[0] = 0;
            if let Some(alt) = self
                .tabs
                .iter()
                .find(|t| Some(t.id.as_str()) != self.layout.pane_b.file_id.as_deref())
            {
                self.layout.pane_a.file_id = Some(alt.id.clone());
                self.layout.pane_a.role = PaneRole::Editor;
            } else {
                self.close_pane(PaneId::A);
            }
        } else if b_closed {
            self.scroll_lines[1] = 0;
            if let Some(alt) = self
                .tabs
                .iter()
                .find(|t| Some(t.id.as_str()) != self.layout.pane_a.file_id.as_deref())
            {
                self.layout.pane_b.file_id = Some(alt.id.clone());
                self.layout.pane_b.role = PaneRole::Editor;
            } else {
                self.close_pane(PaneId::B);
            }
        }

        self.sync_config_layout();
        Ok(())
    }

    /// Renames `tab_id` (keeping `tab.id` immutable), updates `language` if provided or inferred
    /// from the new extension, updates `config.files`, and bumps the workspace sync revision.
    pub fn rename_tab(
        &mut self,
        tab_id: &str,
        new_name: &str,
        new_language: Option<&str>,
    ) -> Result<&TabDocument, DesktopError> {
        let trimmed = validate_tab_name(new_name)?;

        let tab_idx = self
            .tabs
            .iter()
            .position(|t| t.id == tab_id)
            .ok_or_else(|| DesktopError::TabNotFound(tab_id.to_string()))?;

        let next_language = match new_language.map(str::trim).filter(|s| !s.is_empty()) {
            Some(lang) => lang.to_string(),
            None => {
                let candidate = Path::new(&trimmed);
                if candidate.extension().is_some() {
                    infer_language_from_path(candidate).to_string()
                } else {
                    self.tabs[tab_idx].language.clone()
                }
            }
        };

        self.tabs[tab_idx].name = trimmed.clone();
        self.tabs[tab_idx].language = next_language.clone();

        if let Some(meta) = self.config.files.iter_mut().find(|f| f.id == tab_id) {
            meta.name = trimmed;
            meta.language = next_language;
        }

        let _ = self.sync_engine.next_outgoing(self.config.clone(), 0);
        self.config.revision = self.sync_engine.local_revision();
        self.sync_config_layout();
        Ok(&self.tabs[tab_idx])
    }

    /// Sets the multi-cursor selection set on the active focused tab.
    pub fn set_active_cursors(&mut self, cursors: SelectionSet) -> Result<(), DesktopError> {
        let tab = self
            .active_tab_mut()
            .ok_or_else(|| DesktopError::TabNotFound("no active tab".to_string()))?;
        tab.cursors = cursors;
        Ok(())
    }

    /// Inserts `text` across all cursors in the currently focused tab's `OxideBuffer`.
    pub fn edit_active(&mut self, text: &str) -> Result<SelectionSet, DesktopError> {
        let tab = self
            .active_tab_mut()
            .ok_or_else(|| DesktopError::TabNotFound("no active tab".to_string()))?;
        let updated = tab.buffer.insert_at_cursors(&tab.cursors, text)?;
        tab.cursors = updated.clone();
        Ok(updated)
    }

    /// Inserts `text` at the primary cursor of the focused tab and keeps the caret visible.
    pub fn insert_text_at_focused_cursor(&mut self, text: &str) -> Result<(), DesktopError> {
        let pane_idx = pane_index(self.layout.focused);
        let visible_rows = self.pane_visible_rows();
        let tab = self
            .active_tab_mut()
            .ok_or_else(|| DesktopError::TabNotFound("no active tab".to_string()))?;

        let sel = tab
            .cursors
            .primary()
            .copied()
            .unwrap_or_else(|| Selection::point(CursorPosition::default()));

        let insert_at = if !sel.is_empty() {
            let range = sel.char_range();
            tab.buffer.delete(range.clone())?;
            range.start
        } else {
            sel.head.char_idx.min(tab.buffer.len_chars())
        };

        tab.buffer.insert(insert_at, text)?;
        let new_idx = insert_at + text.chars().count();
        let new_pos = cursor_position_for_char(&tab.buffer, new_idx);
        tab.cursors = SelectionSet::single(Selection::point(new_pos));

        let total_lines = tab.buffer.len_lines();
        keep_line_visible(
            &mut self.scroll_lines[pane_idx],
            new_pos.line,
            visible_rows,
            total_lines,
        );
        Ok(())
    }

    /// Deletes the character (or CRLF pair / active selection) before the focused cursor.
    pub fn backspace_at_focused_cursor(&mut self) -> Result<bool, DesktopError> {
        let pane_idx = pane_index(self.layout.focused);
        let visible_rows = self.pane_visible_rows();
        let tab = self
            .active_tab_mut()
            .ok_or_else(|| DesktopError::TabNotFound("no active tab".to_string()))?;

        let sel = tab
            .cursors
            .primary()
            .copied()
            .unwrap_or_else(|| Selection::point(CursorPosition::default()));

        let new_idx = if !sel.is_empty() {
            let range = sel.char_range();
            tab.buffer.delete(range.clone())?;
            range.start
        } else {
            let idx = sel.head.char_idx.min(tab.buffer.len_chars());
            if idx == 0 {
                return Ok(false);
            }
            let rope = tab.buffer.rope();
            let del_start = if idx >= 2 && rope.char(idx - 2) == '\r' && rope.char(idx - 1) == '\n'
            {
                idx - 2
            } else {
                idx - 1
            };
            tab.buffer.delete(del_start..idx)?;
            del_start
        };

        let new_pos = cursor_position_for_char(&tab.buffer, new_idx);
        tab.cursors = SelectionSet::single(Selection::point(new_pos));
        let total_lines = tab.buffer.len_lines();
        keep_line_visible(
            &mut self.scroll_lines[pane_idx],
            new_pos.line,
            visible_rows,
            total_lines,
        );
        Ok(true)
    }

    /// Deletes the character (or CRLF pair / active selection) at/after the focused cursor.
    pub fn delete_at_focused_cursor(&mut self) -> Result<bool, DesktopError> {
        let pane_idx = pane_index(self.layout.focused);
        let visible_rows = self.pane_visible_rows();
        let tab = self
            .active_tab_mut()
            .ok_or_else(|| DesktopError::TabNotFound("no active tab".to_string()))?;

        let sel = tab
            .cursors
            .primary()
            .copied()
            .unwrap_or_else(|| Selection::point(CursorPosition::default()));

        let new_idx = if !sel.is_empty() {
            let range = sel.char_range();
            tab.buffer.delete(range.clone())?;
            range.start
        } else {
            let total_chars = tab.buffer.len_chars();
            let idx = sel.head.char_idx.min(total_chars);
            if idx >= total_chars {
                return Ok(false);
            }
            let rope = tab.buffer.rope();
            let del_end =
                if idx + 1 < total_chars && rope.char(idx) == '\r' && rope.char(idx + 1) == '\n' {
                    idx + 2
                } else {
                    idx + 1
                };
            tab.buffer.delete(idx..del_end)?;
            idx
        };

        let new_pos = cursor_position_for_char(&tab.buffer, new_idx);
        tab.cursors = SelectionSet::single(Selection::point(new_pos));
        let total_lines = tab.buffer.len_lines();
        keep_line_visible(
            &mut self.scroll_lines[pane_idx],
            new_pos.line,
            visible_rows,
            total_lines,
        );
        Ok(true)
    }

    /// Moves the primary cursor in the focused tab and scrolls the viewport to keep it visible.
    pub fn move_focused_cursor(&mut self, movement: CursorMove) {
        let pane_idx = pane_index(self.layout.focused);
        let visible_rows = self.pane_visible_rows();
        let Some(tab) = self.active_tab_mut() else {
            return;
        };

        let total_chars = tab.buffer.len_chars();
        let total_lines = tab.buffer.len_lines().max(1);
        let cur_idx = tab
            .cursors
            .primary()
            .map_or(0, |s| s.head.char_idx)
            .min(total_chars);
        let cur_pos = cursor_position_for_char(&tab.buffer, cur_idx);

        let new_idx = match movement {
            CursorMove::Left => {
                if cur_idx == 0 {
                    0
                } else {
                    let rope = tab.buffer.rope();
                    if cur_idx >= 2
                        && rope.char(cur_idx - 2) == '\r'
                        && rope.char(cur_idx - 1) == '\n'
                    {
                        cur_idx - 2
                    } else {
                        cur_idx - 1
                    }
                }
            }
            CursorMove::Right => {
                if cur_idx >= total_chars {
                    total_chars
                } else {
                    let rope = tab.buffer.rope();
                    if cur_idx + 1 < total_chars
                        && rope.char(cur_idx) == '\r'
                        && rope.char(cur_idx + 1) == '\n'
                    {
                        cur_idx + 2
                    } else {
                        cur_idx + 1
                    }
                }
            }
            CursorMove::Up => {
                if cur_pos.line == 0 {
                    cur_idx
                } else {
                    let target_line = cur_pos.line - 1;
                    let target_col = cur_pos.column.min(line_body_len(&tab.buffer, target_line));
                    tab.buffer.line_to_char(target_line).unwrap_or(0) + target_col
                }
            }
            CursorMove::Down => {
                if cur_pos.line + 1 >= total_lines {
                    cur_idx
                } else {
                    let target_line = cur_pos.line + 1;
                    let target_col = cur_pos.column.min(line_body_len(&tab.buffer, target_line));
                    tab.buffer.line_to_char(target_line).unwrap_or(0) + target_col
                }
            }
            CursorMove::LineStart => tab.buffer.line_to_char(cur_pos.line).unwrap_or(0),
            CursorMove::LineEnd => {
                tab.buffer.line_to_char(cur_pos.line).unwrap_or(0)
                    + line_body_len(&tab.buffer, cur_pos.line)
            }
            CursorMove::PageUp(lines) => {
                let target_line = cur_pos.line.saturating_sub(lines.max(1));
                let target_col = cur_pos.column.min(line_body_len(&tab.buffer, target_line));
                tab.buffer.line_to_char(target_line).unwrap_or(0) + target_col
            }
            CursorMove::PageDown(lines) => {
                let target_line = cur_pos
                    .line
                    .saturating_add(lines.max(1))
                    .min(total_lines - 1);
                let target_col = cur_pos.column.min(line_body_len(&tab.buffer, target_line));
                tab.buffer.line_to_char(target_line).unwrap_or(0) + target_col
            }
        };

        let new_pos = cursor_position_for_char(&tab.buffer, new_idx);
        tab.cursors = SelectionSet::single(Selection::point(new_pos));
        keep_line_visible(
            &mut self.scroll_lines[pane_idx],
            new_pos.line,
            visible_rows,
            total_lines,
        );
    }

    /// Scrolls the focused pane vertically by `delta_lines`, clamped to `0..len_lines.saturating_sub(1)`.
    pub fn scroll_focused_pane(&mut self, delta_lines: isize) {
        let total_lines = self.active_tab().map_or(0, |t| t.buffer.len_lines());
        let max_scroll = total_lines.saturating_sub(1);
        let pane_idx = pane_index(self.layout.focused);
        let current = self.scroll_lines[pane_idx].min(max_scroll);
        let next = if delta_lines < 0 {
            current.saturating_sub(delta_lines.unsigned_abs())
        } else {
            current.saturating_add(delta_lines as usize)
        };
        self.scroll_lines[pane_idx] = next.min(max_scroll);
    }

    /// Cycles the active tab forward or backward across open tabs.
    pub fn cycle_active_tab(&mut self, forward: bool) {
        let len = self.tabs.len();
        if len == 0 {
            return;
        }
        let current_id = self.layout.pane(self.layout.focused).file_id.as_deref();
        let current_idx = current_id.and_then(|id| self.tabs.iter().position(|t| t.id == id));
        let next_idx = match current_idx {
            Some(idx) if forward => (idx + 1) % len,
            Some(idx) => (idx + len - 1) % len,
            None if forward => 0,
            None => len - 1,
        };
        let next_id = self.tabs[next_idx].id.clone();
        let _ = self.switch_tab(&next_id);
    }

    /// Undoes the last edit in the focused tab and clamps cursors safely within bounds.
    pub fn undo_focused_tab(&mut self) -> Result<bool, DesktopError> {
        let pane_idx = pane_index(self.layout.focused);
        let visible_rows = self.pane_visible_rows();
        let tab = self
            .active_tab_mut()
            .ok_or_else(|| DesktopError::TabNotFound("no active tab".to_string()))?;
        let changed = tab.buffer.undo()?;
        tab.cursors = clamp_selections(&tab.buffer, &tab.cursors);
        let cursor_line = tab.cursors.primary().map_or(0, |s| s.head.line);
        let total_lines = tab.buffer.len_lines();
        keep_line_visible(
            &mut self.scroll_lines[pane_idx],
            cursor_line,
            visible_rows,
            total_lines,
        );
        Ok(changed)
    }

    /// Redoes the last undone edit in the focused tab and clamps cursors safely within bounds.
    pub fn redo_focused_tab(&mut self) -> Result<bool, DesktopError> {
        let pane_idx = pane_index(self.layout.focused);
        let visible_rows = self.pane_visible_rows();
        let tab = self
            .active_tab_mut()
            .ok_or_else(|| DesktopError::TabNotFound("no active tab".to_string()))?;
        let changed = tab.buffer.redo()?;
        tab.cursors = clamp_selections(&tab.buffer, &tab.cursors);
        let cursor_line = tab.cursors.primary().map_or(0, |s| s.head.line);
        let total_lines = tab.buffer.len_lines();
        keep_line_visible(
            &mut self.scroll_lines[pane_idx],
            cursor_line,
            visible_rows,
            total_lines,
        );
        Ok(changed)
    }

    /// Switches focus between Pane A and Pane B when split mode is active.
    pub fn toggle_focused_pane(&mut self) {
        if !self.layout.split {
            return;
        }
        self.layout.focused = self.layout.focused.other();
        self.sync_config_layout();
    }

    /// Splits the workspace into two panes or updates the split direction if already split.
    pub fn split_pane(&mut self, direction: SplitDirection) {
        if self.layout.split {
            self.layout.direction = direction;
            self.sync_config_layout();
            return;
        }

        let pane_a_id = self.layout.pane_a.file_id.as_deref();
        let other_tab = self
            .tabs
            .iter()
            .find(|t| Some(t.id.as_str()) != pane_a_id)
            .map(|t| t.id.clone());

        self.layout.split = true;
        self.layout.direction = direction;
        self.layout.sizes = [50.0, 50.0];
        self.layout.focused = PaneId::B;
        self.layout.pane_b = PaneConfig {
            file_id: other_tab,
            wrap: false,
            role: PaneRole::Editor,
        };
        self.sync_config_layout();
    }

    /// Closes one of the split panes; closing `PaneId::A` promotes `PaneId::B`.
    pub fn close_pane(&mut self, target: PaneId) {
        if !self.layout.split {
            return;
        }
        if target == PaneId::A {
            self.layout.pane_a = self.layout.pane_b.clone();
            self.scroll_lines[0] = self.scroll_lines[1];
        }
        self.scroll_lines[1] = 0;
        self.layout.split = false;
        self.layout.sizes = [50.0, 50.0];
        self.layout.focused = PaneId::A;
        self.layout.pane_b = PaneConfig::default();
        self.sync_config_layout();
    }

    /// Swaps pane A and pane B configurations when split.
    pub fn swap_panes(&mut self) {
        if !self.layout.split {
            return;
        }
        std::mem::swap(&mut self.layout.pane_a, &mut self.layout.pane_b);
        self.scroll_lines.swap(0, 1);
        self.sync_config_layout();
    }

    /// Focuses the requested pane (if split; single pane stays on `PaneId::A`).
    pub fn focus_pane(&mut self, target: PaneId) {
        self.layout.focused = if self.layout.split { target } else { PaneId::A };
        self.sync_config_layout();
    }

    /// Switches the focused pane to `tab_id`, redirecting focus if already open as an editor in the other pane.
    pub fn switch_tab(&mut self, tab_id: &str) -> Result<bool, DesktopError> {
        if !self.tabs.iter().any(|t| t.id == tab_id) {
            return Err(DesktopError::TabNotFound(tab_id.to_string()));
        }

        let pane_ids = if self.layout.split {
            [PaneId::A, PaneId::B]
        } else {
            [PaneId::A, PaneId::A]
        };

        for pane_id in pane_ids {
            let pane = self.layout.pane(pane_id);
            if pane.file_id.as_deref() == Some(tab_id) && pane.role != PaneRole::Preview {
                let redirected = pane_id != self.layout.focused;
                self.layout.focused = pane_id;
                self.sync_config_layout();
                return Ok(redirected);
            }
        }

        let focused = self.layout.focused;
        let pane = self.layout.pane_mut(focused);
        pane.file_id = Some(tab_id.to_string());
        pane.role = PaneRole::Editor;
        self.scroll_lines[pane_index(focused)] = 0;
        self.ensure_focused_cursor_visible();
        self.sync_config_layout();
        Ok(false)
    }

    /// Opens `tab_id` in the opposite pane (splitting if single-pane) while preventing duplicate editor panes.
    pub fn open_in_other_pane(
        &mut self,
        tab_id: &str,
        direction: SplitDirection,
    ) -> Result<(), DesktopError> {
        if !self.tabs.iter().any(|t| t.id == tab_id) {
            return Err(DesktopError::TabNotFound(tab_id.to_string()));
        }

        if self.layout.split {
            for pane_id in [PaneId::A, PaneId::B] {
                let pane = self.layout.pane(pane_id);
                if pane.file_id.as_deref() == Some(tab_id) && pane.role != PaneRole::Preview {
                    self.layout.focused = pane_id;
                    self.sync_config_layout();
                    return Ok(());
                }
            }

            let target = self.layout.focused.other();
            let other = self.layout.focused;

            if self.layout.pane(other).file_id.as_deref() == Some(tab_id)
                && self.layout.pane(other).role == PaneRole::Editor
            {
                let prev_target_file = self.layout.pane(target).file_id.clone();
                if prev_target_file.as_deref() != Some(tab_id) {
                    self.layout.pane_mut(other).file_id = prev_target_file;
                } else if let Some(alt) = self.tabs.iter().find(|t| t.id != tab_id) {
                    self.layout.pane_mut(other).file_id = Some(alt.id.clone());
                }
            }

            let target_pane = self.layout.pane_mut(target);
            target_pane.file_id = Some(tab_id.to_string());
            target_pane.role = PaneRole::Editor;
            self.layout.focused = target;
            self.sync_config_layout();
            return Ok(());
        }

        if self.layout.pane_a.file_id.as_deref() == Some(tab_id)
            && self.layout.pane_a.role == PaneRole::Editor
        {
            let alt = self
                .tabs
                .iter()
                .find(|t| t.id != tab_id)
                .map(|t| t.id.clone());
            self.layout.pane_a.file_id = alt;
        }

        self.layout.split = true;
        self.layout.direction = direction;
        self.layout.sizes = [50.0, 50.0];
        self.layout.focused = PaneId::B;
        self.layout.pane_b = PaneConfig {
            file_id: Some(tab_id.to_string()),
            wrap: false,
            role: PaneRole::Editor,
        };
        self.sync_config_layout();
        Ok(())
    }

    /// Toggles word wrap on `target` or the focused pane.
    pub fn toggle_wrap(&mut self, target: Option<PaneId>) {
        let pane_id = target.unwrap_or(self.layout.focused);
        if pane_id == PaneId::B && !self.layout.split {
            return;
        }
        let pane = self.layout.pane_mut(pane_id);
        pane.wrap = !pane.wrap;
        self.sync_config_layout();
    }

    /// Toggles `Editor <-> Preview` on `target` (or redirects if the other pane already shows the opposite role).
    pub fn toggle_preview(&mut self, target: Option<PaneId>) {
        let pane_id = target.unwrap_or(self.layout.focused);
        if pane_id == PaneId::B && !self.layout.split {
            return;
        }
        if self.layout.split {
            let other_id = pane_id.other();
            let pane = self.layout.pane(pane_id);
            let other = self.layout.pane(other_id);
            if pane.file_id.is_some() && other.file_id == pane.file_id && other.role != pane.role {
                self.layout.focused = other_id;
                self.sync_config_layout();
                return;
            }
        }
        let pane = self.layout.pane_mut(pane_id);
        pane.role = match pane.role {
            PaneRole::Editor => PaneRole::Preview,
            PaneRole::Preview => PaneRole::Editor,
        };
        self.sync_config_layout();
    }

    /// Applies an incoming multi-window sync message, adopting when all local buffers are clean.
    pub fn apply_sync(&mut self, msg: &WorkspaceSyncMessage) -> WorkspaceSyncOutcome {
        let outcome = self
            .sync_engine
            .apply_incoming(msg, self.tabs.iter().map(|t| (t.id.as_str(), &t.buffer)));

        if let WorkspaceSyncOutcome::Adopted { .. } = outcome {
            let mut next_config = msg.config.clone();
            next_config.sanitize();
            let existing_tabs: HashMap<String, TabDocument> =
                self.tabs.drain(..).map(|t| (t.id.clone(), t)).collect();

            self.tabs = next_config
                .files
                .iter()
                .map(|meta| {
                    if let Some(mut existing) = existing_tabs.get(&meta.id).cloned() {
                        existing.name = meta.name.clone();
                        existing.language = meta.language.clone();
                        existing.path = meta.path.as_ref().map(PathBuf::from);
                        existing
                    } else {
                        let mut buffer = OxideBuffer::new();
                        buffer.set_saved_hash(meta.saved_content_hash.clone());
                        TabDocument {
                            id: meta.id.clone(),
                            name: meta.name.clone(),
                            language: meta.language.clone(),
                            path: meta.path.as_ref().map(PathBuf::from),
                            buffer,
                            cursors: SelectionSet::single(Selection::point(
                                CursorPosition::default(),
                            )),
                        }
                    }
                })
                .collect();

            self.layout = next_config.layout.clone();
            self.config = next_config;
            self.scroll_lines = [0, 0];
        }

        outcome
    }

    pub fn refresh_git_status(&mut self, root: &Path) -> &LocalRepositoryStatus {
        self.git_status = Some(inspect_repository(root));
        self.git_status.as_ref().expect("git status set")
    }

    pub fn set_asset_diagnostic(
        &mut self,
        category_id: impl Into<String>,
        state: AssetDiagnosticState,
    ) {
        self.asset_diagnostics.insert(category_id.into(), state);
    }

    pub fn set_viewport(
        &mut self,
        width_px: f64,
        height_px: f64,
        root_font_px: f64,
    ) -> ViewportLayout {
        self.viewport = compute_viewport_layout(width_px, height_px, root_font_px);
        self.viewport
    }

    /// Renders the active tab into a contained HTML preview document based on file type.
    pub fn render_active_preview(
        &self,
        opts: &HtmlPreviewPolicyOptions,
    ) -> Option<ContainedPreviewDocument> {
        let tab = self.active_tab()?;
        let content = tab.buffer.to_string();
        let ext = preview_extension(tab);
        let workspace_files = self.preview_workspace_files();

        match ext.as_deref() {
            Some("html" | "htm") => Some(build_html_preview_document(&content, opts)),
            Some("md" | "markdown") => Some(render_markdown_preview(
                &content,
                &workspace_files,
                &opts.policy,
            )),
            Some("mmd" | "mermaid") => {
                let fence = safe_mermaid_fence(&content);
                let wrapped = format!("{fence}mermaid\n{content}\n{fence}\n");
                Some(render_markdown_preview(
                    &wrapped,
                    &workspace_files,
                    &opts.policy,
                ))
            }
            Some("excalidraw") => {
                let static_opts = HtmlPreviewPolicyOptions {
                    policy: opts.policy,
                    allow_scripts: false,
                };
                match validate_and_summarize_excalidraw(&content) {
                    Ok(summary) => {
                        let theme = summary.app_state_theme.as_deref().unwrap_or("light");
                        let body = format!(
                            "<div class=\"excalidraw-preview\" data-version=\"{}\" data-elements=\"{}\" data-non-deleted=\"{}\" data-theme=\"{}\"><p>Excalidraw v{} ({} active / {} total elements)</p></div>",
                            summary.version,
                            summary.element_count,
                            summary.non_deleted_count,
                            escape_html(theme),
                            summary.version,
                            summary.non_deleted_count,
                            summary.element_count
                        );
                        Some(build_html_preview_document(&body, &static_opts))
                    }
                    Err(err) => {
                        let body = format!(
                            "<div class=\"excalidraw-diagnostic-alert\" role=\"alert\">{}</div>",
                            escape_html(&err.to_string())
                        );
                        let mut doc = build_html_preview_document(&body, &static_opts);
                        doc.blocked_elements += 1;
                        doc.warnings.push(err.to_string());
                        Some(doc)
                    }
                }
            }
            _ => {
                let static_opts = HtmlPreviewPolicyOptions {
                    policy: opts.policy,
                    allow_scripts: false,
                };
                let body = format!("<pre><code>{}</code></pre>", escape_html(&content));
                Some(build_html_preview_document(&body, &static_opts))
            }
        }
    }

    /// Refreshes cached 6-state diagnostics for each asset category from `manager`.
    pub fn sync_asset_diagnostics(
        &mut self,
        manager: &OfflineAssetManager,
        categories: &[(&str, &[String], Option<&str>)],
    ) {
        for &(category_id, fallback_urls, expected_version) in categories {
            let state = manager.inspect_category(category_id, fallback_urls, expected_version);
            self.asset_diagnostics
                .insert(category_id.to_string(), state);
        }
    }

    /// Downloads and validates an offline asset category and syncs its diagnostic state.
    #[allow(clippy::too_many_arguments)]
    pub fn install_asset_category(
        &mut self,
        manager: &mut OfflineAssetManager,
        category_id: &str,
        base_url: &str,
        fallback_urls: &[String],
        expected_version: Option<&str>,
        transport: &dyn HttpTransport,
        timeout: Duration,
    ) -> AssetDiagnosticState {
        let state = manager.install_category(
            category_id,
            base_url,
            fallback_urls,
            expected_version,
            transport,
            timeout,
        );
        self.asset_diagnostics
            .insert(category_id.to_string(), state);
        state
    }

    /// Repairs a failed/corrupted asset group without disturbing healthy sibling caches.
    #[allow(clippy::too_many_arguments)]
    pub fn repair_asset_group(
        &mut self,
        manager: &mut OfflineAssetManager,
        category_id: &str,
        base_url: &str,
        group_urls: &[String],
        auxiliary_urls: &[String],
        expected_version: Option<&str>,
        transport: &dyn HttpTransport,
        timeout: Duration,
    ) -> AssetDiagnosticState {
        let state = manager.repair_group(
            category_id,
            base_url,
            group_urls,
            auxiliary_urls,
            expected_version,
            transport,
            timeout,
        );
        self.asset_diagnostics
            .insert(category_id.to_string(), state);
        state
    }

    /// Clears poisoned `InitFailed` state, retries `init_fn`, and updates diagnostics.
    pub fn retry_asset_category_init<F, T, E>(
        &mut self,
        manager: &mut OfflineAssetManager,
        category_id: &str,
        fallback_urls: &[String],
        expected_version: Option<&str>,
        init_fn: F,
    ) -> Result<T, E>
    where
        F: FnOnce() -> Result<T, E>,
    {
        let res = manager.retry_init(category_id, init_fn);
        let state = manager.inspect_category(category_id, fallback_urls, expected_version);
        self.asset_diagnostics
            .insert(category_id.to_string(), state);
        res
    }

    /// Checks `version.json` over `transport` and stores the latest `UpdateCheckResult`.
    pub fn check_for_updates(
        &mut self,
        transport: &dyn HttpTransport,
        opts: &CheckUpdateOptions,
    ) -> UpdateCheckResult {
        let result = check_remote_version(transport, opts);
        self.last_update_check = Some(result.clone());
        result
    }

    /// Executes `script_code` in the isolated sandbox worker and applies changes as one undoable edit.
    pub fn run_script_on_active(
        &mut self,
        script_code: &str,
        timeout: Duration,
    ) -> Result<SandboxExecutionReport, DesktopError> {
        let input = self
            .active_tab()
            .ok_or_else(|| DesktopError::TabNotFound("no active tab".to_string()))?
            .buffer
            .to_string();
        let report = run_script_sandboxed(&input, script_code, timeout, None)?;
        self.apply_sandbox_report_to_active(report)
    }

    /// Executes `script_code` using an explicit `--sandbox-worker` executable path.
    pub fn run_script_on_active_with_worker(
        &mut self,
        worker_exe: &Path,
        script_code: &str,
        timeout: Duration,
    ) -> Result<SandboxExecutionReport, DesktopError> {
        let input = self
            .active_tab()
            .ok_or_else(|| DesktopError::TabNotFound("no active tab".to_string()))?
            .buffer
            .to_string();
        let report = run_script_sandboxed_with_worker(
            worker_exe,
            &input,
            script_code,
            timeout,
            None,
            false,
        )?;
        self.apply_sandbox_report_to_active(report)
    }

    fn apply_sandbox_report_to_active(
        &mut self,
        report: SandboxExecutionReport,
    ) -> Result<SandboxExecutionReport, DesktopError> {
        let tab = self
            .active_tab_mut()
            .ok_or_else(|| DesktopError::TabNotFound("no active tab".to_string()))?;
        if tab.buffer.to_string() != report.output {
            let total_chars = tab.buffer.len_chars();
            let last_line = tab.buffer.len_lines().saturating_sub(1);
            let line_start = tab.buffer.line_to_char(last_line)?;
            let end_pos = CursorPosition::new(last_line, total_chars - line_start, total_chars);
            let full_sel = SelectionSet::single(Selection::new(CursorPosition::default(), end_pos));
            tab.cursors = tab
                .buffer
                .apply_multi_cursor_replace(&full_sel, &report.output)?;
        }
        Ok(report)
    }

    fn preview_workspace_files(&self) -> Vec<String> {
        let mut files = Vec::with_capacity(self.tabs.len() * 2);
        for tab in &self.tabs {
            files.push(tab.name.clone());
            if let Some(ref p) = tab.path {
                files.push(p.to_string_lossy().into_owned());
            }
        }
        files
    }

    pub fn render_frame(&mut self, renderer: &mut dyn ShellRenderer) -> ShellFrameSnapshot {
        let mut panes = Vec::with_capacity(if self.layout.split { 2 } else { 1 });
        panes.push(self.build_pane_snapshot(PaneId::A));
        if self.layout.split {
            panes.push(self.build_pane_snapshot(PaneId::B));
        }

        let snapshot = ShellFrameSnapshot {
            revision: self.sync_engine.local_revision(),
            theme: self.config.theme,
            font_size: self.config.font_size,
            split: self.layout.split,
            direction: self.layout.direction,
            sizes: self.layout.sizes,
            focused_pane: self.layout.focused,
            panes,
            open_tabs: self.tabs.iter().map(|t| t.id.clone()).collect(),
            tab_entries: self
                .tabs
                .iter()
                .map(|t| (t.id.clone(), t.name.clone(), t.buffer.is_dirty()))
                .collect(),
            viewport: self.viewport,
            asset_diagnostics: self
                .asset_diagnostics
                .iter()
                .map(|(k, v)| (k.clone(), *v))
                .collect(),
            git_status: self.git_status.clone(),
        };

        renderer.render(&snapshot);
        snapshot
    }

    /// Estimated number of editor text rows that fit inside a single pane.
    pub fn pane_visible_rows(&self) -> usize {
        let h = if self.viewport.height_px.is_finite() && self.viewport.height_px > 0.0 {
            self.viewport.height_px
        } else {
            800.0
        };
        let font_px = f64::from(self.config.font_size.clamp(10, 32));
        let root_px = if self.viewport.root_font_px.is_finite() && self.viewport.root_font_px > 0.0
        {
            self.viewport.root_font_px
        } else {
            16.0
        };
        let scale = ((font_px / 12.0) * (root_px / 16.0))
            .round()
            .clamp(1.0, 3.0);
        let line_step = (8.0 * scale + 4.0).max(10.0);
        let ribbon_h = if self.viewport.compact_ribbon {
            (root_px * 3.5).round().max(24.0)
        } else {
            (root_px * 2.25).round().max(24.0)
        };
        let strip_h = (root_px * 1.75).round().max(18.0);
        let status_h = (root_px * 1.5).round().max(20.0).min(h);
        let content_h = (h - ribbon_h - strip_h - status_h).max(0.0);
        let pane_h = if self.layout.split && self.layout.direction == SplitDirection::Vertical {
            content_h * 0.5
        } else {
            content_h
        };
        let header_h = 8.0 * scale + 10.0;
        let text_h = (pane_h - header_h - 10.0).max(line_step);
        ((text_h / line_step).floor() as usize).max(1)
    }

    fn visible_line_count(&self) -> usize {
        let h = if self.viewport.height_px.is_finite() && self.viewport.height_px > 0.0 {
            self.viewport.height_px
        } else {
            800.0
        };
        let font_px = f64::from(self.config.font_size.clamp(10, 32));
        let root_px = if self.viewport.root_font_px.is_finite() && self.viewport.root_font_px > 0.0
        {
            self.viewport.root_font_px
        } else {
            16.0
        };
        let scale = ((font_px / 12.0) * (root_px / 16.0))
            .round()
            .clamp(1.0, 3.0);
        let line_step = (8.0 * scale + 4.0).max(10.0);
        let estimated = (h / line_step).ceil() as usize + 4;
        estimated
            .max(MIN_VIEWPORT_SLICE_LINES)
            .max(self.pane_visible_rows())
    }

    fn ensure_focused_cursor_visible(&mut self) {
        let pane_idx = pane_index(self.layout.focused);
        let visible_rows = self.pane_visible_rows();
        if let Some(tab) = self.active_tab() {
            let cursor_line = tab.cursors.primary().map_or(0, |s| s.head.line);
            let total_lines = tab.buffer.len_lines();
            keep_line_visible(
                &mut self.scroll_lines[pane_idx],
                cursor_line,
                visible_rows,
                total_lines,
            );
        }
    }

    fn build_pane_snapshot(&self, pane_id: PaneId) -> PaneRenderSnapshot {
        let pane = self.layout.pane(pane_id);
        let tab = pane.file_id.as_deref().and_then(|id| self.tab(id));
        let line_count = tab.map_or(0, |t| t.buffer.len_lines());
        let scroll_line = self.scroll_lines[pane_index(pane_id)].min(line_count.saturating_sub(1));
        let visible_lines = self.visible_line_count();
        let primary_head = tab
            .and_then(|t| t.cursors.primary())
            .map(|s| s.head)
            .unwrap_or_default();
        PaneRenderSnapshot {
            pane_id,
            file_id: pane.file_id.clone(),
            file_name: tab.map(|t| t.name.clone()),
            role: pane.role,
            wrap: pane.wrap,
            focused: self.layout.focused == pane_id,
            dirty: tab.is_some_and(|t| t.buffer.is_dirty()),
            line_count,
            cursor_count: tab.map_or(0, |t| t.cursors.len()),
            scroll_line,
            cursor_line: primary_head.line.min(line_count.saturating_sub(1)),
            cursor_col: primary_head.column,
            preview_text: tab.map(|t| slice_viewport_text(&t.buffer, scroll_line, visible_lines)),
        }
    }

    fn sync_config_layout(&mut self) {
        self.config.layout = self.layout.clone();
        self.config.sanitize();
        self.layout = self.config.layout.clone();
    }
}

fn pane_index(pane_id: PaneId) -> usize {
    match pane_id {
        PaneId::A => 0,
        PaneId::B => 1,
    }
}

fn cursor_position_for_char(buffer: &OxideBuffer, char_idx: usize) -> CursorPosition {
    let clamped = char_idx.min(buffer.len_chars());
    let line = buffer.char_to_line(clamped).unwrap_or(0);
    let line_start = buffer.line_to_char(line).unwrap_or(0);
    CursorPosition::new(line, clamped.saturating_sub(line_start), clamped)
}

fn is_line_break(ch: char) -> bool {
    matches!(
        ch,
        '\n' | '\r' | '\u{000B}' | '\u{000C}' | '\u{0085}' | '\u{2028}' | '\u{2029}'
    )
}

fn line_body_len(buffer: &OxideBuffer, line_idx: usize) -> usize {
    let Ok(line) = buffer.line(line_idx) else {
        return 0;
    };
    line.trim_end_matches(is_line_break).chars().count()
}

fn clamp_selections(buffer: &OxideBuffer, selections: &SelectionSet) -> SelectionSet {
    let total = buffer.len_chars();
    if selections.is_empty() {
        return SelectionSet::single(Selection::point(CursorPosition::default()));
    }
    let clamped = selections
        .selections()
        .iter()
        .map(|sel| {
            let anchor = cursor_position_for_char(buffer, sel.anchor.char_idx.min(total));
            let head = cursor_position_for_char(buffer, sel.head.char_idx.min(total));
            Selection::new(anchor, head)
        })
        .collect();
    SelectionSet::new(clamped)
}

fn keep_line_visible(
    scroll_line: &mut usize,
    cursor_line: usize,
    visible_rows: usize,
    total_lines: usize,
) {
    let rows = visible_rows.max(1);
    if cursor_line < *scroll_line {
        *scroll_line = cursor_line;
    } else if cursor_line >= scroll_line.saturating_add(rows) {
        *scroll_line = cursor_line + 1 - rows;
    }
    *scroll_line = (*scroll_line).min(total_lines.saturating_sub(1));
}

fn slice_viewport_text(buffer: &OxideBuffer, scroll_line: usize, visible_lines: usize) -> String {
    let total_lines = buffer.len_lines();
    if total_lines == 0 || scroll_line >= total_lines || visible_lines == 0 {
        return String::new();
    }
    let end_line = scroll_line.saturating_add(visible_lines).min(total_lines);
    let mut out = String::new();
    for idx in scroll_line..end_line {
        if let Ok(line) = buffer.line(idx) {
            let mut truncated = false;
            for (count, ch) in line.chars().enumerate() {
                if count >= MAX_PREVIEW_LINE_CHARS {
                    truncated = true;
                    break;
                }
                out.push(ch);
            }
            if truncated && !out.ends_with('\n') {
                out.push('\n');
            }
        }
    }
    out
}

fn infer_language_from_path(path: &Path) -> &'static str {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase());
    match ext.as_deref() {
        Some("rs") => "rust",
        Some("md" | "markdown") => "markdown",
        Some("json") => "json",
        Some("py" | "pyw") => "python",
        Some("go") => "go",
        Some("cpp" | "cc" | "cxx" | "c++" | "h" | "hpp" | "hh") => "cpp",
        Some("c") => "c",
        Some("java") => "java",
        Some("html" | "htm") => "html",
        Some("js" | "mjs" | "cjs" | "ts" | "tsx" | "jsx") => "typescript",
        Some("toml") => "toml",
        Some("yaml" | "yml") => "yaml",
        Some("css" | "scss") => "css",
        Some("sh" | "bash" | "zsh") => "bash",
        Some("sql") => "sql",
        Some("xml" | "svg") => "xml",
        Some("mmd" | "mermaid") => "mermaid",
        Some("excalidraw") => "excalidraw",
        _ => "plaintext",
    }
}

fn sibling_temp_path(target: &Path) -> PathBuf {
    let seq = ATOMIC_SAVE_SEQ.fetch_add(1, Ordering::Relaxed);
    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("buffer");
    let temp_name = format!(".{file_name}.{}.{seq}.tmp", process::id());
    match target.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent.join(temp_name),
        _ => PathBuf::from(temp_name),
    }
}

fn preview_extension(tab: &TabDocument) -> Option<String> {
    let from_path = tab
        .path
        .as_deref()
        .and_then(|p| p.extension())
        .and_then(|e| e.to_str());
    let from_name = Path::new(&tab.name).extension().and_then(|e| e.to_str());
    if let Some(ext) = from_path.or(from_name) {
        return Some(ext.to_ascii_lowercase());
    }
    match tab.language.to_ascii_lowercase().as_str() {
        "html" => Some("html".to_string()),
        "markdown" => Some("md".to_string()),
        "mermaid" => Some("mmd".to_string()),
        "excalidraw" => Some("excalidraw".to_string()),
        _ => None,
    }
}

fn safe_mermaid_fence(content: &str) -> String {
    let mut max_run = 0usize;
    let mut current = 0usize;
    for ch in content.chars() {
        if ch == '`' {
            current += 1;
            max_run = max_run.max(current);
        } else {
            current = 0;
        }
    }
    "`".repeat(max_run.max(2) + 1)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::WorkspaceFileMeta;

    #[test]
    fn test_dual_pane_split_swap_preview_wrap_and_tab_switching() {
        let mut shell = DesktopShell::new("win-main", DesktopConfig::default());
        shell.open_tab("t1", "README.md", "markdown", None, "# Title\nbody");
        shell.open_tab("t2", "lib.rs", "rust", None, "fn main() {}");

        assert!(!shell.layout().split);
        assert_eq!(shell.layout().pane_a.file_id.as_deref(), Some("t2"));

        // Split horizontal selects another available tab (t1) for pane B.
        shell.split_pane(SplitDirection::Horizontal);
        assert!(shell.layout().split);
        assert_eq!(shell.layout().focused, PaneId::B);
        assert_eq!(shell.layout().pane_a.file_id.as_deref(), Some("t2"));
        assert_eq!(shell.layout().pane_b.file_id.as_deref(), Some("t1"));

        // Switching to t2 while focused on B redirects focus to A (no duplicate editor pane).
        let redirected = shell.switch_tab("t2").unwrap();
        assert!(redirected);
        assert_eq!(shell.layout().focused, PaneId::A);

        // Swap panes & toggle wrap.
        shell.swap_panes();
        assert_eq!(shell.layout().pane_a.file_id.as_deref(), Some("t1"));
        assert_eq!(shell.layout().pane_b.file_id.as_deref(), Some("t2"));

        shell.toggle_wrap(Some(PaneId::A));
        assert!(shell.layout().pane_a.wrap);

        // Toggle preview on pane A, then open t1 as Editor in other pane (allowed because A is Preview).
        shell.focus_pane(PaneId::A);
        shell.toggle_preview(None);
        assert_eq!(shell.layout().pane_a.role, PaneRole::Preview);

        shell
            .open_in_other_pane("t1", SplitDirection::Vertical)
            .unwrap();
        assert_eq!(shell.layout().pane_a.file_id.as_deref(), Some("t1"));
        assert_eq!(shell.layout().pane_a.role, PaneRole::Preview);
        assert_eq!(shell.layout().pane_b.file_id.as_deref(), Some("t1"));
        assert_eq!(shell.layout().pane_b.role, PaneRole::Editor);
        assert_eq!(shell.layout().focused, PaneId::B);

        // Closing pane A promotes pane B to A.
        shell.close_pane(PaneId::A);
        assert!(!shell.layout().split);
        assert_eq!(shell.layout().pane_a.file_id.as_deref(), Some("t1"));
        assert_eq!(shell.layout().pane_a.role, PaneRole::Editor);
    }

    #[test]
    fn test_multi_cursor_edit_and_sync_adoption() {
        let mut shell = DesktopShell::new("win-1", DesktopConfig::default());
        shell.open_tab("doc", "notes.txt", "plaintext", None, "foo\nfoo\n");
        let cursors = SelectionSet::new(vec![
            Selection::new(CursorPosition::new(0, 0, 0), CursorPosition::new(0, 3, 3)),
            Selection::new(CursorPosition::new(1, 0, 4), CursorPosition::new(1, 3, 7)),
        ]);
        shell.set_active_cursors(cursors).unwrap();
        let updated = shell.edit_active("bar").unwrap();
        assert_eq!(updated.len(), 2);
        assert_eq!(shell.active_tab().unwrap().buffer.to_string(), "bar\nbar\n");
        assert!(shell.active_tab().unwrap().buffer.is_dirty());

        // Dirty buffer blocks remote adoption.
        let remote_msg = WorkspaceSyncMessage {
            window_id: "win-2".to_string(),
            revision: 5,
            config: DesktopConfig {
                revision: 5,
                files: vec![WorkspaceFileMeta {
                    id: "remote".to_string(),
                    name: "remote.txt".to_string(),
                    language: "plaintext".to_string(),
                    path: None,
                    saved_content_hash: None,
                }],
                ..Default::default()
            },
            timestamp_ms: 99,
        };
        assert!(matches!(
            shell.apply_sync(&remote_msg),
            WorkspaceSyncOutcome::ConflictDirtyPreserved { .. }
        ));

        // Once marked saved, higher-revision sync adopts cleanly.
        shell.active_tab_mut().unwrap().buffer.mark_saved();
        assert_eq!(
            shell.apply_sync(&remote_msg),
            WorkspaceSyncOutcome::Adopted { revision: 5 }
        );
        assert_eq!(shell.tabs().len(), 1);
        assert_eq!(shell.tabs()[0].id, "remote");
    }

    #[test]
    fn test_viewport_rem_diagnostics_and_headless_renderer() {
        let mut shell = DesktopShell::new("win-render", DesktopConfig::default());
        shell.open_tab("a", "app.rs", "rust", None, "let x = 1;");

        let mobile_vp = shell.set_viewport(600.0, 900.0, 16.0);
        assert!(mobile_vp.compact_ribbon);
        assert!(mobile_vp.is_mobile);
        assert!((mobile_vp.width_rem - 37.5).abs() < 1e-9);

        let all_states = [
            ("core-wasm", AssetDiagnosticState::Installed),
            ("fonts", AssetDiagnosticState::NotInstalled),
            ("mermaid", AssetDiagnosticState::Corrupted),
            ("katex", AssetDiagnosticState::Incompatible),
            ("excalidraw", AssetDiagnosticState::DownloadFailed),
            ("treesitter", AssetDiagnosticState::InitFailed),
        ];
        for (cat, state) in all_states {
            shell.set_asset_diagnostic(cat, state);
        }

        let mut renderer = HeadlessRenderer::new();
        let frame = shell.render_frame(&mut renderer);
        assert_eq!(renderer.frame_count(), 1);
        assert_eq!(renderer.last_frame(), Some(&frame));
        assert_eq!(frame.panes.len(), 1);
        assert_eq!(frame.panes[0].preview_text.as_deref(), Some("let x = 1;"));
        assert_eq!(frame.asset_diagnostics.len(), 6);
        assert_eq!(
            frame.asset_diagnostics.get("treesitter"),
            Some(&AssetDiagnosticState::InitFailed)
        );
    }

    #[test]
    fn test_active_and_tab_outline_treesitter_markdown_and_json() {
        use notepadxx_core::syntax::OutlineStatus;

        let mut shell = DesktopShell::new("win-outline", DesktopConfig::default());
        assert!(shell.active_outline().is_none());

        shell.open_tab(
            "rs",
            "lib.rs",
            "rust",
            None,
            "struct Engine {\n    id: u32,\n}\n\nimpl Engine {\n    fn run(&self) {}\n}\n",
        );
        let rs_outline = shell.active_outline().expect("rust outline");
        assert_eq!(rs_outline.status, OutlineStatus::Ready);
        assert_eq!(rs_outline.label, "Rust syntax · Tree-sitter AST");
        assert_eq!(rs_outline.nodes.len(), 2);
        assert_eq!(rs_outline.nodes[0].name, "Engine");
        assert_eq!(rs_outline.nodes[0].kind, "struct");
        assert_eq!(rs_outline.nodes[1].name, "impl Engine");
        assert_eq!(rs_outline.nodes[1].children[0].name, "run");

        shell.open_tab(
            "py",
            "worker.py",
            "python",
            None,
            "class Worker:\n    def execute(self):\n        pass\n",
        );
        let py_outline = shell.active_outline().expect("python outline");
        assert_eq!(py_outline.status, OutlineStatus::Ready);
        assert_eq!(py_outline.label, "Python syntax · Tree-sitter AST");
        assert_eq!(py_outline.nodes[0].name, "Worker");
        assert_eq!(py_outline.nodes[0].children[0].name, "execute");

        shell.open_tab(
            "md",
            "README.md",
            "markdown",
            None,
            "# Overview\n## Architecture\n",
        );
        let md_outline = shell.active_outline().expect("markdown outline");
        assert_eq!(md_outline.status, OutlineStatus::Ready);
        assert_eq!(md_outline.label, "Markdown headings · structural (not AST)");
        assert_eq!(md_outline.nodes.len(), 1);
        assert_eq!(md_outline.nodes[0].name, "Overview");
        assert_eq!(md_outline.nodes[0].children[0].name, "Architecture");

        shell.open_tab(
            "cfg",
            "settings.json",
            "json",
            None,
            "{\n  \"theme\": \"dark\",\n  \"nested\": { \"enabled\": true }\n}",
        );
        let json_outline = shell.active_outline().expect("json outline");
        assert_eq!(json_outline.status, OutlineStatus::Ready);
        assert_eq!(json_outline.label, "JSON structure · structural (not AST)");
        assert_eq!(json_outline.nodes.len(), 2);
        assert_eq!(json_outline.nodes[0].name, "theme");
        assert_eq!(json_outline.nodes[1].name, "nested");
        assert_eq!(json_outline.nodes[1].children[0].name, "enabled");

        // Inactive tab outline remains queryable via tab_outline, and missing tab returns None.
        let rs_by_id = shell.tab_outline("rs").expect("inactive rs outline");
        assert_eq!(rs_by_id, rs_outline);
        assert!(shell.tab_outline("missing").is_none());
    }

    #[test]
    fn test_viewport_only_slicing_10k_lines() {
        let mut content = String::with_capacity(10_000 * 24);
        for i in 0..10_000 {
            content.push_str(&format!("line-{i:05}\n"));
        }
        let mut shell = DesktopShell::new("win-slice", DesktopConfig::default());
        shell.open_tab("big", "big.txt", "plaintext", None, &content);
        shell.set_viewport(1280.0, 800.0, 16.0);

        let mut renderer = HeadlessRenderer::new();
        let frame = shell.render_frame(&mut renderer);
        let pane = &frame.panes[0];
        assert_eq!(pane.line_count, 10_001);
        assert_eq!(pane.scroll_line, 0);
        let preview = pane.preview_text.as_deref().expect("preview_text");
        let sliced_lines: Vec<&str> = preview.lines().collect();
        assert!(sliced_lines.len() >= 64 && sliced_lines.len() <= 128);
        assert_eq!(sliced_lines[0], "line-00000");
        assert!(!preview.contains("line-09999"));

        // Scroll near bottom and verify slice follows viewport.
        shell.scroll_focused_pane(9_950);
        let frame_bottom = shell.render_frame(&mut renderer);
        let pane_bottom = &frame_bottom.panes[0];
        assert_eq!(pane_bottom.scroll_line, 9_950);
        let preview_bottom = pane_bottom.preview_text.as_deref().unwrap();
        assert!(preview_bottom.contains("line-09950"));
        assert!(preview_bottom.contains("line-09999"));
        assert!(!preview_bottom.contains("line-00000"));
    }

    #[test]
    fn test_open_file_edit_and_atomic_save_round_trip() {
        let guard =
            crate::mmap::TempFileGuard::create_with_bytes("oxide-shell-io", b"fn hi() {}\n")
                .unwrap();
        let rs_path = guard.path().with_extension("rs");
        fs::write(&rs_path, b"fn hi() {}\n").unwrap();
        struct RemoveOnDrop(PathBuf);
        impl Drop for RemoveOnDrop {
            fn drop(&mut self) {
                let _ = fs::remove_file(&self.0);
            }
        }
        let _cleanup = RemoveOnDrop(rs_path.clone());

        let mut shell = DesktopShell::new("win-io", DesktopConfig::default());
        let scratch = shell.open_tab("scratch", "scratch.txt", "plaintext", None, "tmp");
        let scratch_id = scratch.id.clone();
        assert_eq!(scratch_id, "scratch");
        assert!(matches!(
            shell.save_active_tab(),
            Err(DesktopError::InvalidPath(_))
        ));

        let tab_id = shell.open_file(&rs_path).expect("open_file");
        assert_eq!(shell.tab(&tab_id).unwrap().language, "rust");
        assert!(!shell.tab(&tab_id).unwrap().buffer.is_dirty());
        let rev_before = shell.sync_engine().local_revision();

        shell.move_focused_cursor(CursorMove::LineEnd);
        shell.insert_text_at_focused_cursor(" // ok").unwrap();
        assert!(shell.tab(&tab_id).unwrap().buffer.is_dirty());

        let mut renderer = HeadlessRenderer::new();
        let dirty_frame = shell.render_frame(&mut renderer);
        assert!(dirty_frame
            .tab_entries
            .iter()
            .any(|(id, name, dirty)| id == &tab_id && name.ends_with(".rs") && *dirty));

        let saved_path = shell.save_active_tab().expect("save_active_tab");
        assert_eq!(saved_path, rs_path);
        assert!(!shell.tab(&tab_id).unwrap().buffer.is_dirty());
        assert_eq!(shell.sync_engine().local_revision(), rev_before + 1);
        assert_eq!(fs::read_to_string(&rs_path).unwrap(), "fn hi() {} // ok\n");
    }

    #[test]
    fn test_interactive_cursor_editing_undo_redo_scroll_tabs_and_panes() {
        let mut shell = DesktopShell::new("win-edit", DesktopConfig::default());
        let mut lines = String::new();
        for i in 0..80 {
            lines.push_str(&format!("row-{i:02}\n"));
        }
        shell.open_tab("t1", "one.rs", "rust", None, &lines);
        shell.open_tab("t2", "two.md", "markdown", None, "# Two\n");
        shell.split_pane(SplitDirection::Horizontal);
        shell.set_viewport(1280.0, 800.0, 16.0);

        // Toggle pane focus between B (t1) and A (t2), then switch back to B (t1).
        assert_eq!(shell.layout().focused, PaneId::B);
        assert_eq!(shell.active_tab().unwrap().id, "t1");
        shell.toggle_focused_pane();
        assert_eq!(shell.layout().focused, PaneId::A);
        assert_eq!(shell.active_tab().unwrap().id, "t2");
        shell.toggle_focused_pane();
        assert_eq!(shell.layout().focused, PaneId::B);
        assert_eq!(shell.active_tab().unwrap().id, "t1");

        // Cursor navigation and PageDown/PageUp.
        shell.move_focused_cursor(CursorMove::LineEnd);
        assert_eq!(
            shell
                .active_tab()
                .unwrap()
                .cursors
                .primary()
                .unwrap()
                .head
                .column,
            6
        );
        shell.move_focused_cursor(CursorMove::Left);
        assert_eq!(
            shell
                .active_tab()
                .unwrap()
                .cursors
                .primary()
                .unwrap()
                .head
                .column,
            5
        );
        shell.move_focused_cursor(CursorMove::LineStart);
        assert_eq!(
            shell
                .active_tab()
                .unwrap()
                .cursors
                .primary()
                .unwrap()
                .head
                .column,
            0
        );
        shell.move_focused_cursor(CursorMove::Down);
        assert_eq!(
            shell
                .active_tab()
                .unwrap()
                .cursors
                .primary()
                .unwrap()
                .head
                .line,
            1
        );
        shell.move_focused_cursor(CursorMove::Up);
        assert_eq!(
            shell
                .active_tab()
                .unwrap()
                .cursors
                .primary()
                .unwrap()
                .head
                .line,
            0
        );
        shell.move_focused_cursor(CursorMove::PageDown(60));
        assert_eq!(
            shell
                .active_tab()
                .unwrap()
                .cursors
                .primary()
                .unwrap()
                .head
                .line,
            60
        );

        let mut renderer = HeadlessRenderer::new();
        let scrolled_frame = shell.render_frame(&mut renderer);
        assert!(scrolled_frame.panes[1].scroll_line > 0);
        assert_eq!(scrolled_frame.panes[1].cursor_line, 60);

        shell.move_focused_cursor(CursorMove::PageUp(60));
        assert_eq!(
            shell
                .active_tab()
                .unwrap()
                .cursors
                .primary()
                .unwrap()
                .head
                .line,
            0
        );

        // Insert, backspace, delete, undo, redo.
        shell.insert_text_at_focused_cursor("abc").unwrap();
        assert!(shell
            .active_tab()
            .unwrap()
            .buffer
            .line(0)
            .unwrap()
            .starts_with("abcrow-00"));
        assert!(shell.backspace_at_focused_cursor().unwrap());
        assert!(shell
            .active_tab()
            .unwrap()
            .buffer
            .line(0)
            .unwrap()
            .starts_with("abrow-00"));
        shell.move_focused_cursor(CursorMove::LineStart);
        assert!(shell.delete_at_focused_cursor().unwrap());
        assert!(shell
            .active_tab()
            .unwrap()
            .buffer
            .line(0)
            .unwrap()
            .starts_with("brow-00"));

        assert!(shell.undo_focused_tab().unwrap());
        assert!(shell.undo_focused_tab().unwrap());
        assert!(shell.undo_focused_tab().unwrap());
        assert!(shell
            .active_tab()
            .unwrap()
            .buffer
            .line(0)
            .unwrap()
            .starts_with("row-00"));
        assert!(shell.redo_focused_tab().unwrap());
        assert!(shell
            .active_tab()
            .unwrap()
            .buffer
            .line(0)
            .unwrap()
            .starts_with("abcrow-00"));

        // Scroll clamping & tab cycling.
        shell.scroll_focused_pane(999_999);
        let frame_clamped = shell.render_frame(&mut renderer);
        assert_eq!(frame_clamped.panes[1].scroll_line, 80);
        shell.scroll_focused_pane(-999_999);
        let frame_top = shell.render_frame(&mut renderer);
        assert_eq!(frame_top.panes[1].scroll_line, 0);

        shell.cycle_active_tab(true);
        assert_eq!(shell.active_tab().unwrap().id, "t2");
        shell.cycle_active_tab(false);
        assert_eq!(shell.active_tab().unwrap().id, "t1");
    }

    #[test]
    fn test_tab_mut_and_save_tab_to_updates_metadata() {
        let dir = std::env::temp_dir().join(format!("notepadxx-shell-save-to-{}", process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        struct RemoveDir(PathBuf);
        impl Drop for RemoveDir {
            fn drop(&mut self) {
                let _ = fs::remove_dir_all(&self.0);
            }
        }
        let _cleanup = RemoveDir(dir.clone());

        let mut shell = DesktopShell::new("win-save-to", DesktopConfig::default());
        shell.open_tab("t1", "untitled.txt", "plaintext", None, "fn main() {}\n");
        shell
            .tab_mut("t1")
            .unwrap()
            .buffer
            .insert(0, "// hi\n")
            .unwrap();
        assert!(shell.tab("t1").unwrap().buffer.is_dirty());

        let target = dir.join("nested").join("main.rs");
        let saved = shell.save_tab_to("t1", Some(&target)).unwrap();
        assert_eq!(saved, target);
        let tab = shell.tab("t1").unwrap();
        assert_eq!(tab.name, "main.rs");
        assert_eq!(tab.language, "rust");
        assert_eq!(tab.path.as_deref(), Some(target.as_path()));
        assert!(!tab.buffer.is_dirty());
        assert_eq!(
            fs::read_to_string(&target).unwrap(),
            "// hi\nfn main() {}\n"
        );
    }

    #[test]
    fn test_rename_tab_updates_metadata_language_and_revision() {
        let mut shell = DesktopShell::new("win-rename", DesktopConfig::default());
        shell.open_tab("t1", "draft.txt", "plaintext", None, "fn main() {}\n");
        let rev_before = shell.config().revision;

        // Infer language from new extension while keeping tab.id immutable.
        let tab = shell.rename_tab("t1", "main.rs", None).unwrap();
        assert_eq!(tab.id, "t1");
        assert_eq!(tab.name, "main.rs");
        assert_eq!(tab.language, "rust");
        assert!(shell.config().revision > rev_before);

        let meta = shell.config().files.iter().find(|f| f.id == "t1").unwrap();
        assert_eq!(meta.name, "main.rs");
        assert_eq!(meta.language, "rust");

        // Explicit language overrides extension inference.
        let tab2 = shell
            .rename_tab("t1", "script.txt", Some("python"))
            .unwrap();
        assert_eq!(tab2.id, "t1");
        assert_eq!(tab2.name, "script.txt");
        assert_eq!(tab2.language, "python");

        // Invalid names and missing tab_id are rejected.
        assert!(matches!(
            shell.rename_tab("t1", "   ", None),
            Err(DesktopError::InvalidPath(_))
        ));
        assert!(matches!(
            shell.rename_tab("t1", "dir/file.rs", None),
            Err(DesktopError::InvalidPath(_))
        ));
        assert!(matches!(
            shell.rename_tab("t1", "bad\\name.rs", None),
            Err(DesktopError::InvalidPath(_))
        ));
        assert!(matches!(
            shell.rename_tab("t1", "a\0b.rs", None),
            Err(DesktopError::InvalidPath(_))
        ));
        assert!(matches!(
            shell.rename_tab("t1", "..", None),
            Err(DesktopError::InvalidPath(_))
        ));
        for bad in [
            ".",
            "foo.",
            "a\nb.rs",
            "a\x1b[31mb.rs",
            "bad:name.rs",
            "CON",
            "nul.txt",
            "com1",
            &"a".repeat(256),
        ] {
            assert!(
                matches!(
                    shell.rename_tab("t1", bad, None),
                    Err(DesktopError::InvalidPath(_))
                ),
                "expected InvalidPath for '{bad}'"
            );
        }
        // Valid hidden dotfiles remain allowed.
        assert!(shell.rename_tab("t1", ".gitignore", None).is_ok());
        assert!(matches!(
            shell.rename_tab("missing", "ok.rs", None),
            Err(DesktopError::TabNotFound(_))
        ));
    }
}
