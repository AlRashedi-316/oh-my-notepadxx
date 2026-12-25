use crate::config::DesktopConfig;
use crate::DesktopError;
use notepadxx_core::buffer::OxideBuffer;
use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

/// Multi-window workspace state synchronization payload.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WorkspaceSyncMessage {
    pub window_id: String,
    pub revision: u64,
    pub config: DesktopConfig,
    #[serde(default)]
    pub timestamp_ms: u64,
}

/// Outcome of applying an incoming `WorkspaceSyncMessage` against local buffers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum WorkspaceSyncOutcome {
    Adopted {
        revision: u64,
    },
    IgnoredStale {
        local_revision: u64,
        incoming_revision: u64,
    },
    ConflictDirtyPreserved {
        local_revision: u64,
        incoming_revision: u64,
        dirty_tab_ids: Vec<String>,
    },
}

/// Monotonic revision tracker and dirty-buffer guard for multi-window sync.
#[derive(Debug, Clone)]
pub struct WorkspaceSyncEngine {
    window_id: String,
    local_revision: u64,
}

impl WorkspaceSyncEngine {
    pub fn new(window_id: impl Into<String>, initial_revision: u64) -> Self {
        Self {
            window_id: window_id.into(),
            local_revision: initial_revision,
        }
    }

    pub fn window_id(&self) -> &str {
        &self.window_id
    }

    pub fn local_revision(&self) -> u64 {
        self.local_revision
    }

    /// Bumps the local monotonic revision and constructs an outgoing sync broadcast.
    pub fn next_outgoing(
        &mut self,
        mut config: DesktopConfig,
        timestamp_ms: u64,
    ) -> WorkspaceSyncMessage {
        self.local_revision += 1;
        config.revision = self.local_revision;
        config.sanitize();
        WorkspaceSyncMessage {
            window_id: self.window_id.clone(),
            revision: self.local_revision,
            config,
            timestamp_ms,
        }
    }

    /// Evaluates an incoming sync message against `local_revision` and dirty local buffers.
    pub fn apply_incoming<'a, I>(
        &mut self,
        msg: &WorkspaceSyncMessage,
        local_buffers: I,
    ) -> WorkspaceSyncOutcome
    where
        I: IntoIterator<Item = (&'a str, &'a OxideBuffer)>,
    {
        if msg.window_id == self.window_id || msg.revision <= self.local_revision {
            return WorkspaceSyncOutcome::IgnoredStale {
                local_revision: self.local_revision,
                incoming_revision: msg.revision,
            };
        }

        let dirty_tab_ids: Vec<String> = local_buffers
            .into_iter()
            .filter(|&(_, buf)| buf.is_dirty())
            .map(|(id, _)| id.to_string())
            .collect();

        if !dirty_tab_ids.is_empty() {
            // Preserve unsaved local buffers and keep the optimistic revision lock intact.
            return WorkspaceSyncOutcome::ConflictDirtyPreserved {
                local_revision: self.local_revision,
                incoming_revision: msg.revision,
                dirty_tab_ids,
            };
        }

        self.local_revision = msg.revision;
        WorkspaceSyncOutcome::Adopted {
            revision: msg.revision,
        }
    }
}

/// Thread-safe in-memory sync bus for multi-window coordination and testing.
#[derive(Debug, Clone, Default)]
pub struct SyncBus {
    messages: Arc<Mutex<Vec<WorkspaceSyncMessage>>>,
}

impl SyncBus {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn publish(&self, msg: WorkspaceSyncMessage) {
        if let Ok(mut guard) = self.messages.lock() {
            guard.push(msg);
        }
    }

    /// Returns all messages published at or after `cursor`, plus the new cursor.
    pub fn poll_since(&self, cursor: usize) -> (Vec<WorkspaceSyncMessage>, usize) {
        if let Ok(guard) = self.messages.lock() {
            let start = cursor.min(guard.len());
            let slice = guard[start..].to_vec();
            (slice, guard.len())
        } else {
            (Vec::new(), cursor)
        }
    }
}

/// Cross-platform append-only JSON-lines journal for multi-process workspace sync.
#[derive(Debug, Clone)]
pub struct FileJournalSync {
    path: PathBuf,
    read_offset: usize,
}

impl FileJournalSync {
    pub fn new(path: impl Into<PathBuf>) -> Self {
        Self {
            path: path.into(),
            read_offset: 0,
        }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn append(&self, msg: &WorkspaceSyncMessage) -> Result<(), DesktopError> {
        if let Some(parent) = self.path.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent)?;
            }
        }
        let mut opts = OpenOptions::new();
        opts.create(true).append(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut file = opts.open(&self.path)?;
        let line = serde_json::to_string(msg)?;
        writeln!(file, "{line}")?;
        file.flush()?;
        Ok(())
    }

    pub fn poll_new(&mut self) -> Result<Vec<WorkspaceSyncMessage>, DesktopError> {
        if !self.path.exists() {
            return Ok(Vec::new());
        }
        let file = OpenOptions::new().read(true).open(&self.path)?;
        let reader = BufReader::new(file);
        let mut entries = Vec::new();
        let mut seen = 0usize;
        for line in reader.lines() {
            let line = line?;
            if line.trim().is_empty() {
                continue;
            }
            if seen >= self.read_offset {
                entries.push(serde_json::from_str::<WorkspaceSyncMessage>(&line)?);
            }
            seen += 1;
        }
        self.read_offset = seen;
        Ok(entries)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::{DesktopConfig, WorkspaceFileMeta};
    use crate::mmap::TempFileGuard;

    fn sample_config(files: Vec<WorkspaceFileMeta>) -> DesktopConfig {
        DesktopConfig {
            files,
            ..Default::default()
        }
    }

    #[test]
    fn test_higher_revision_clean_adoption_including_empty_workspace() {
        let bus = SyncBus::new();
        let mut win_a = WorkspaceSyncEngine::new("win-a", 1);
        let mut win_b = WorkspaceSyncEngine::new("win-b", 1);

        let mut clean_buf = OxideBuffer::from_str("hello");
        clean_buf.mark_saved();

        // Window A broadcasts an empty workspace at revision 2.
        let msg = win_a.next_outgoing(sample_config(Vec::new()), 1000);
        assert_eq!(msg.revision, 2);
        bus.publish(msg);

        let (incoming, cursor) = bus.poll_since(0);
        assert_eq!(cursor, 1);
        let outcome = win_b.apply_incoming(&incoming[0], [("tab-1", &clean_buf)]);
        assert_eq!(outcome, WorkspaceSyncOutcome::Adopted { revision: 2 });
        assert_eq!(win_b.local_revision(), 2);
        assert!(incoming[0].config.files.is_empty());
    }

    #[test]
    fn test_dirty_buffer_conflict_preserves_local_state_and_lock() {
        let mut win_a = WorkspaceSyncEngine::new("win-a", 2);
        let mut win_b = WorkspaceSyncEngine::new("win-b", 2);

        let mut dirty_buf = OxideBuffer::from_str("saved");
        dirty_buf.mark_saved();
        dirty_buf.insert(5, " unsaved").unwrap();
        assert!(dirty_buf.is_dirty());

        let msg = win_a.next_outgoing(
            sample_config(vec![WorkspaceFileMeta {
                id: "tab-1".to_string(),
                name: "a.txt".to_string(),
                language: "plaintext".to_string(),
                path: None,
                saved_content_hash: None,
            }]),
            2000,
        );
        assert_eq!(msg.revision, 3);

        let outcome = win_b.apply_incoming(&msg, [("tab-1", &dirty_buf)]);
        assert_eq!(
            outcome,
            WorkspaceSyncOutcome::ConflictDirtyPreserved {
                local_revision: 2,
                incoming_revision: 3,
                dirty_tab_ids: vec!["tab-1".to_string()],
            }
        );
        // Optimistic lock revision must stay at 2 while local edits are unsaved.
        assert_eq!(win_b.local_revision(), 2);
    }

    #[test]
    fn test_stale_and_self_echo_messages_are_ignored() {
        let mut win_a = WorkspaceSyncEngine::new("win-a", 4);
        let clean_buf = OxideBuffer::new();

        let self_msg = WorkspaceSyncMessage {
            window_id: "win-a".to_string(),
            revision: 5,
            config: DesktopConfig::default(),
            timestamp_ms: 100,
        };
        assert_eq!(
            win_a.apply_incoming(&self_msg, [("tab-1", &clean_buf)]),
            WorkspaceSyncOutcome::IgnoredStale {
                local_revision: 4,
                incoming_revision: 5,
            }
        );

        let stale_msg = WorkspaceSyncMessage {
            window_id: "win-b".to_string(),
            revision: 4,
            config: DesktopConfig::default(),
            timestamp_ms: 101,
        };
        assert_eq!(
            win_a.apply_incoming(&stale_msg, [("tab-1", &clean_buf)]),
            WorkspaceSyncOutcome::IgnoredStale {
                local_revision: 4,
                incoming_revision: 4,
            }
        );
        assert_eq!(win_a.local_revision(), 4);
    }

    #[test]
    fn test_file_journal_sync_round_trip() {
        let journal_path = TempFileGuard::next_path("oxide-ipc-journal", "jsonl");
        let _cleanup = JournalCleanup(journal_path.clone());

        let mut writer_engine = WorkspaceSyncEngine::new("win-1", 0);
        let mut reader_journal = FileJournalSync::new(&journal_path);
        let writer_journal = FileJournalSync::new(&journal_path);

        let msg1 = writer_engine.next_outgoing(DesktopConfig::default(), 10);
        let msg2 = writer_engine.next_outgoing(DesktopConfig::default(), 20);
        writer_journal.append(&msg1).unwrap();
        writer_journal.append(&msg2).unwrap();

        let first_batch = reader_journal.poll_new().unwrap();
        assert_eq!(first_batch.len(), 2);
        assert_eq!(first_batch[0].revision, 1);
        assert_eq!(first_batch[1].revision, 2);

        let empty_batch = reader_journal.poll_new().unwrap();
        assert!(empty_batch.is_empty());
    }

    struct JournalCleanup(PathBuf);
    impl Drop for JournalCleanup {
        fn drop(&mut self) {
            let _ = fs::remove_file(&self.0);
        }
    }
}
