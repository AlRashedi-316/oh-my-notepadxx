use memmap2::Mmap;
#[cfg(unix)]
use memmap2::{Advice, UncheckedAdvice};
use notepadxx_core::buffer::{LineEnding, OxideBuffer};
use std::fs::{self, File, OpenOptions};
use std::io::{self, BufWriter, Write};
#[cfg(unix)]
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::process;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use std::{env, hint};

const FNV1A_OFFSET_BASIS: u32 = 0x811c_9dc5;
const FNV1A_PRIME: u32 = 0x0100_0193;
pub const MMAP_CHUNK_BYTES: usize = 512 * 1024;
#[cfg(unix)]
const ADVISE_RELEASE_STEP_BYTES: usize = 2 * 1024 * 1024;
/// Peak RSS budget (MB) for a 20,000-line document buffer.
pub const RSS_BUDGET_20K_MB: f64 = 15.0;
/// Peak RSS budget (MB) for >100 MB streaming/mmap file workloads.
pub const RSS_BUDGET_MB: f64 = 150.0;

static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileInspection {
    pub lines: usize,
    pub chars: usize,
    pub bytes: usize,
    pub line_ending: LineEnding,
    pub fnv1a_hash: String,
}

/// RAII temporary file guard that removes its path on drop.
pub struct TempFileGuard {
    path: PathBuf,
}

impl TempFileGuard {
    pub fn next_path(prefix: &str, ext: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        let seq = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let filename = format!("{prefix}-{}-{nanos}-{seq}.{ext}", process::id());
        env::temp_dir().join(filename)
    }

    fn open_unique_file(prefix: &str, ext: &str) -> io::Result<(PathBuf, File)> {
        const MAX_ATTEMPTS: usize = 64;
        for _ in 0..MAX_ATTEMPTS {
            let path = Self::next_path(prefix, ext);
            let mut opts = OpenOptions::new();
            opts.write(true).create_new(true);
            #[cfg(unix)]
            opts.mode(0o600);
            match opts.open(&path) {
                Ok(file) => return Ok((path, file)),
                Err(err) if err.kind() == io::ErrorKind::AlreadyExists => continue,
                Err(err) => return Err(err),
            }
        }
        Err(io::Error::new(
            io::ErrorKind::AlreadyExists,
            "failed to allocate a unique temporary file path",
        ))
    }

    pub fn create_with_bytes(prefix: &str, bytes: &[u8]) -> io::Result<Self> {
        let (path, mut file) = Self::open_unique_file(prefix, "txt")?;
        let guard = Self { path };
        file.write_all(bytes)?;
        file.flush()?;
        Ok(guard)
    }

    pub fn create_repeated_pattern(
        prefix: &str,
        pattern: &[u8],
        total_bytes: usize,
    ) -> io::Result<Self> {
        if pattern.is_empty() && total_bytes > 0 {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "pattern must not be empty when total_bytes > 0",
            ));
        }
        let (path, file) = Self::open_unique_file(prefix, "txt")?;
        let guard = Self { path };
        if total_bytes > 0 {
            let mut writer = BufWriter::with_capacity(256 * 1024, file);
            let mut remaining = total_bytes;
            while remaining >= pattern.len() {
                writer.write_all(pattern)?;
                remaining -= pattern.len();
            }
            if remaining > 0 {
                writer.write_all(&pattern[..remaining])?;
            }
            writer.flush()?;
        }
        Ok(guard)
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

#[cfg(target_os = "linux")]
pub fn parse_proc_status_kb(status: &str, key: &str) -> Option<usize> {
    for line in status.lines() {
        if let Some(rest) = line.strip_prefix(key) {
            return rest.split_whitespace().next()?.parse::<usize>().ok();
        }
    }
    None
}

#[cfg(target_os = "linux")]
fn linux_page_size_kb() -> usize {
    // SAFETY: `sysconf(_SC_PAGESIZE)` has no pointer arguments and is thread-safe.
    let bytes = unsafe { libc::sysconf(libc::_SC_PAGESIZE) };
    if bytes > 0 {
        (bytes as usize / 1024).max(1)
    } else {
        4
    }
}

#[cfg(target_os = "linux")]
fn read_proc_statm_rss_kb() -> Option<usize> {
    let statm = fs::read_to_string("/proc/self/statm").ok()?;
    let pages = statm.split_whitespace().nth(1)?.parse::<usize>().ok()?;
    pages.checked_mul(linux_page_size_kb())
}

pub fn get_memory_rss_kb() -> Option<usize> {
    #[cfg(target_os = "linux")]
    {
        if let Ok(status) = fs::read_to_string("/proc/self/status") {
            if let Some(kb) = parse_proc_status_kb(&status, "VmRSS:") {
                return Some(kb);
            }
        }
        read_proc_statm_rss_kb()
    }
    #[cfg(not(target_os = "linux"))]
    {
        None
    }
}

pub fn get_peak_rss_kb() -> Option<usize> {
    #[cfg(target_os = "linux")]
    {
        if let Ok(status) = fs::read_to_string("/proc/self/status") {
            if let Some(kb) = parse_proc_status_kb(&status, "VmHWM:") {
                return Some(kb);
            }
        }
        read_proc_statm_rss_kb()
    }
    #[cfg(not(target_os = "linux"))]
    {
        None
    }
}

pub fn format_line_ending(ending: LineEnding) -> &'static str {
    match ending {
        LineEnding::Lf => "LF",
        LineEnding::Crlf => "CRLF",
    }
}

pub fn format_mb(kb: usize) -> f64 {
    kb as f64 / 1024.0
}

pub fn throughput_mb_s(bytes: usize, elapsed: Duration) -> f64 {
    let secs = elapsed.as_secs_f64();
    if secs <= 0.0 {
        0.0
    } else {
        (bytes as f64 / (1024.0 * 1024.0)) / secs
    }
}

pub fn print_memory_stats(prefix: &str) {
    match (get_memory_rss_kb(), get_peak_rss_kb()) {
        (Some(rss), Some(hwm)) => println!(
            "{prefix}VmRSS: {:.2} MB ({} KB), Peak VmHWM: {:.2} MB ({} KB)",
            format_mb(rss),
            rss,
            format_mb(hwm),
            hwm
        ),
        (Some(rss), None) => println!("{prefix}VmRSS: {:.2} MB ({} KB)", format_mb(rss), rss),
        _ => println!("{prefix}RSS telemetry unavailable on this platform."),
    }
}

fn map_readonly_file(path: &Path) -> io::Result<Option<Mmap>> {
    let file = File::open(path)?;
    let file_len = file.metadata()?.len();
    if file_len == 0 {
        return Ok(None);
    }
    usize::try_from(file_len).map_err(|_| {
        io::Error::new(
            io::ErrorKind::InvalidData,
            "file exceeds addressable memory space",
        )
    })?;

    // SAFETY: Read-only mapping (`Mmap::map`) scoped exclusively to this single-pass
    // streaming pass; no external concurrent truncation or mutation is expected while mapped,
    // and the mapping is dropped before returning or performing any buffer edits.
    let mmap = unsafe { Mmap::map(&file)? };
    #[cfg(unix)]
    let _ = mmap.advise(Advice::Sequential);
    Ok(Some(mmap))
}

pub struct MmapUtf8Chunks<'a> {
    mmap: &'a Mmap,
    pos: usize,
    error: &'a mut Option<io::Error>,
}

impl<'a> MmapUtf8Chunks<'a> {
    pub fn new(mmap: &'a Mmap, error: &'a mut Option<io::Error>) -> Self {
        Self {
            mmap,
            pos: 0,
            error,
        }
    }

    fn fail_utf8(&mut self, err: std::str::Utf8Error) -> Option<&'a str> {
        *self.error = Some(io::Error::new(io::ErrorKind::InvalidData, err));
        self.pos = self.mmap.len();
        None
    }
}

impl<'a> Iterator for MmapUtf8Chunks<'a> {
    type Item = &'a str;

    fn next(&mut self) -> Option<Self::Item> {
        if self.error.is_some() || self.pos >= self.mmap.len() {
            return None;
        }

        let end = (self.pos + MMAP_CHUNK_BYTES).min(self.mmap.len());
        let slice = &self.mmap[self.pos..end];
        match std::str::from_utf8(slice) {
            Ok(valid) => {
                self.pos = end;
                Some(valid)
            }
            Err(err) => {
                let valid_up_to = err.valid_up_to();
                if err.error_len().is_none() && end < self.mmap.len() && valid_up_to > 0 {
                    match std::str::from_utf8(&slice[..valid_up_to]) {
                        Ok(valid) => {
                            self.pos += valid_up_to;
                            Some(valid)
                        }
                        Err(inner) => self.fail_utf8(inner),
                    }
                } else {
                    self.fail_utf8(err)
                }
            }
        }
    }
}

/// Private `io::Read` adapter over a read-only `Mmap` that copies bytes into the caller's
/// buffer before releasing consumed pages with `DontNeed` on Unix.
struct MmapChunkReader<'a> {
    mmap: &'a Mmap,
    pos: usize,
    #[cfg(unix)]
    advised_until: usize,
}

impl<'a> MmapChunkReader<'a> {
    fn new(mmap: &'a Mmap) -> Self {
        Self {
            mmap,
            pos: 0,
            #[cfg(unix)]
            advised_until: 0,
        }
    }
}

impl io::Read for MmapChunkReader<'_> {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        if self.pos >= self.mmap.len() || out.is_empty() {
            return Ok(0);
        }
        let available = self.mmap.len() - self.pos;
        let n = available.min(out.len());
        out[..n].copy_from_slice(&self.mmap[self.pos..self.pos + n]);
        self.pos += n;

        #[cfg(unix)]
        release_mmap_pages(self.mmap, self.pos, &mut self.advised_until);

        Ok(n)
    }
}

#[cfg(unix)]
fn release_mmap_pages(mmap: &Mmap, pos: usize, advised_until: &mut usize) {
    let completed_aligned = (pos / ADVISE_RELEASE_STEP_BYTES) * ADVISE_RELEASE_STEP_BYTES;
    if completed_aligned > *advised_until {
        let release_len = completed_aligned - *advised_until;
        // SAFETY: `[advised_until..completed_aligned]` is strictly before `pos`, no `&str` or
        // `&[u8]` borrow into that range remains alive, those pages are never read again, and
        // `mmap` is a read-only file mapping.
        let _ = unsafe {
            mmap.unchecked_advise_range(UncheckedAdvice::DontNeed, *advised_until, release_len)
        };
        *advised_until = completed_aligned;
    }
}

/// Streams UTF-8 chunks through a scoped closure so no `&str` borrow can outlive each step,
/// allowing safe `DontNeed` page release on Unix read-only file mappings.
fn for_each_utf8_chunk(mmap: &Mmap, mut on_chunk: impl FnMut(&str)) -> io::Result<()> {
    let mut pos = 0usize;
    #[cfg(unix)]
    let mut advised_until = 0usize;

    while pos < mmap.len() {
        let end = (pos + MMAP_CHUNK_BYTES).min(mmap.len());
        let slice = &mmap[pos..end];
        let chunk = match std::str::from_utf8(slice) {
            Ok(valid) => {
                pos = end;
                valid
            }
            Err(err) => {
                let valid_up_to = err.valid_up_to();
                if err.error_len().is_none() && end < mmap.len() && valid_up_to > 0 {
                    let valid = std::str::from_utf8(&slice[..valid_up_to])
                        .map_err(|inner| io::Error::new(io::ErrorKind::InvalidData, inner))?;
                    pos += valid_up_to;
                    valid
                } else {
                    return Err(io::Error::new(io::ErrorKind::InvalidData, err));
                }
            }
        };

        on_chunk(chunk);

        #[cfg(unix)]
        release_mmap_pages(mmap, pos, &mut advised_until);
    }

    Ok(())
}

pub struct StreamInspector {
    hash: u32,
    chars: usize,
    bytes: usize,
    line_breaks: usize,
    prev_cr: bool,
    has_crlf: bool,
}

impl Default for StreamInspector {
    fn default() -> Self {
        Self::new()
    }
}

impl StreamInspector {
    pub fn new() -> Self {
        Self {
            hash: FNV1A_OFFSET_BASIS,
            chars: 0,
            bytes: 0,
            line_breaks: 0,
            prev_cr: false,
            has_crlf: false,
        }
    }

    #[inline]
    fn record_line_break(&mut self, ch: char) {
        match ch {
            '\n' => {
                if self.prev_cr {
                    self.has_crlf = true;
                } else {
                    self.line_breaks += 1;
                }
                self.prev_cr = false;
            }
            '\r' | '\u{000B}' | '\u{000C}' | '\u{0085}' | '\u{2028}' | '\u{2029}' => {
                self.line_breaks += 1;
                self.prev_cr = ch == '\r';
            }
            _ => {
                self.prev_cr = false;
            }
        }
    }

    pub fn push_str(&mut self, chunk: &str) {
        self.bytes += chunk.len();
        if chunk.is_ascii() {
            self.chars += chunk.len();
            for &b in chunk.as_bytes() {
                self.hash ^= u32::from(b);
                self.hash = self.hash.wrapping_mul(FNV1A_PRIME);
                self.record_line_break(b as char);
            }
            return;
        }

        let mut utf16_buf = [0u16; 2];
        for ch in chunk.chars() {
            self.chars += 1;
            for unit in ch.encode_utf16(&mut utf16_buf).iter().copied() {
                self.hash ^= u32::from(unit);
                self.hash = self.hash.wrapping_mul(FNV1A_PRIME);
            }
            self.record_line_break(ch);
        }
    }

    pub fn finish(self) -> FileInspection {
        FileInspection {
            lines: self.line_breaks + 1,
            chars: self.chars,
            bytes: self.bytes,
            line_ending: if self.has_crlf {
                LineEnding::Crlf
            } else {
                LineEnding::Lf
            },
            fnv1a_hash: format!("{:08x}", self.hash),
        }
    }
}

pub fn load_file(path: &Path) -> io::Result<OxideBuffer> {
    let Some(mmap) = map_readonly_file(path)? else {
        return Ok(OxideBuffer::new());
    };

    let buffer = OxideBuffer::from_reader(MmapChunkReader::new(&mmap))?;
    drop(mmap);
    Ok(buffer)
}

pub fn inspect_file(path: &Path) -> io::Result<FileInspection> {
    let mut inspector = StreamInspector::new();
    let Some(mmap) = map_readonly_file(path)? else {
        return Ok(inspector.finish());
    };

    for_each_utf8_chunk(&mmap, |chunk| {
        inspector.push_str(chunk);
    })?;
    drop(mmap);
    Ok(inspector.finish())
}

pub fn cmd_load_file(path: &str) {
    println!(
        "\n[File Load] Loading '{}' via memmap2 into OxideBuffer...",
        path
    );
    let start = Instant::now();
    match load_file(Path::new(path)) {
        Ok(buffer) => {
            let elapsed = start.elapsed();
            let bytes = buffer.len_bytes();
            let hash = buffer.compute_hash();
            println!(
                "  Loaded in {:.2?} ({:.2} MB/s)",
                elapsed,
                throughput_mb_s(bytes, elapsed)
            );
            println!("  Lines:       {}", buffer.len_lines());
            println!("  Characters:  {}", buffer.len_chars());
            println!(
                "  Bytes:       {} ({:.2} MB)",
                bytes,
                bytes as f64 / (1024.0 * 1024.0)
            );
            println!(
                "  Line Ending: {}",
                format_line_ending(buffer.line_ending())
            );
            println!("  FNV-1a Hash: {}", hash);
            print_memory_stats("  ");
        }
        Err(err) => {
            eprintln!("Error loading file '{}': {}", path, err);
            process::exit(1);
        }
    }
}

pub fn cmd_inspect_file(path: &str) {
    println!(
        "\n[Inspect] Zero-copy streaming inspection of '{}' via memmap2...",
        path
    );
    let start = Instant::now();
    match inspect_file(Path::new(path)) {
        Ok(info) => {
            let elapsed = start.elapsed();
            println!(
                "  Inspected in {:.2?} ({:.2} MB/s)",
                elapsed,
                throughput_mb_s(info.bytes, elapsed)
            );
            println!("  Lines:       {}", info.lines);
            println!("  Characters:  {}", info.chars);
            println!(
                "  Bytes:       {} ({:.2} MB)",
                info.bytes,
                info.bytes as f64 / (1024.0 * 1024.0)
            );
            println!("  Line Ending: {}", format_line_ending(info.line_ending));
            println!("  FNV-1a Hash: {}", info.fnv1a_hash);
            print_memory_stats("  ");
        }
        Err(err) => {
            eprintln!("Error inspecting file '{}': {}", path, err);
            process::exit(1);
        }
    }
}

pub fn black_box_idle_buffer_rss() {
    let cold_start = Instant::now();
    let idle_buffer = hint::black_box(OxideBuffer::new());
    let cold_elapsed = cold_start.elapsed();
    println!(
        "[1/7] Cold empty OxideBuffer init (1 open buffer): {:.2?}",
        cold_elapsed
    );
    print_memory_stats("      Idle ");
    drop(idle_buffer);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_temp_file_guard_rejects_empty_pattern_and_sets_private_mode() {
        let err = TempFileGuard::create_repeated_pattern("oxide-empty-pat", b"", 16)
            .err()
            .expect("empty pattern with non-zero bytes must fail");
        assert_eq!(err.kind(), io::ErrorKind::InvalidInput);

        let empty_ok = TempFileGuard::create_repeated_pattern("oxide-zero-pat", b"", 0).unwrap();
        assert_eq!(fs::metadata(empty_ok.path()).unwrap().len(), 0);

        let bytes_guard = TempFileGuard::create_with_bytes("oxide-mode", b"secret").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(bytes_guard.path())
                .unwrap()
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(mode, 0o600);
        }
    }

    #[test]
    fn test_mmap_utf8_chunks_retained_slices_are_safe() {
        let pattern = b"0123456789abcdef_retained_chunk_test_\n";
        let guard =
            TempFileGuard::create_repeated_pattern("oxide-retain", pattern, 2_500_000).unwrap();
        let mmap = map_readonly_file(guard.path()).unwrap().unwrap();
        let mut err = None;
        {
            let retained: Vec<&str> = MmapUtf8Chunks::new(&mmap, &mut err).collect();
            assert!(retained.len() >= 4);
            let total_len: usize = retained.iter().map(|s| s.len()).sum();
            assert_eq!(total_len, 2_500_000);
            assert!(retained.iter().all(|s| s.contains("_retained_chunk_test_")));
        }
        assert!(err.is_none());
    }

    #[test]
    fn test_rss_budget_constants_and_linux_page_size() {
        assert_eq!(RSS_BUDGET_20K_MB, 15.0);
        assert_eq!(RSS_BUDGET_MB, 150.0);
        const { assert!(RSS_BUDGET_20K_MB < RSS_BUDGET_MB) };

        #[cfg(target_os = "linux")]
        {
            assert!(linux_page_size_kb() >= 4);
            assert!(read_proc_statm_rss_kb().is_some());
        }
    }
}
