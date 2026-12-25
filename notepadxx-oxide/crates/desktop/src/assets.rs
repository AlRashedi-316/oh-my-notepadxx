//! 6-state offline asset manager, integrity verifier, and local/loopback HTTP transport.

use crate::DesktopError;
use notepadxx_core::parity::{
    fnv1a, normalize_cache_key_pathname, prune_stale_cache_entries, resolve_asset_category,
    select_group_repair_urls, validate_cached_asset, AssetDiagnosticState, AssetManifest,
    ResolvedCategory,
};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fmt;
use std::fs::{self, OpenOptions};
use std::io::{ErrorKind, Read, Write};
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

const INDEX_FILE_NAME: &str = "cache_index.json";
const BLOBS_DIR_NAME: &str = "blobs";
const MAX_HTTP_RESPONSE_BYTES: usize = 16 * 1024 * 1024;
static ATOMIC_TMP_SEQ: AtomicU64 = AtomicU64::new(0);

/// HTTP response payload returned by an `HttpTransport`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HttpResponse {
    pub status: u16,
    pub content_type: Option<String>,
    pub body: Vec<u8>,
}

/// Transport-level failure modes for asset downloads and update checks.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TransportError {
    Offline,
    Aborted,
    Timeout,
    UnsupportedScheme(String),
    Network(String),
}

impl fmt::Display for TransportError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Offline => write!(f, "Offline"),
            Self::Aborted => write!(f, "Aborted"),
            Self::Timeout => write!(f, "Timeout"),
            Self::UnsupportedScheme(msg) => write!(f, "Unsupported scheme: {msg}"),
            Self::Network(msg) => write!(f, "Network error: {msg}"),
        }
    }
}

impl std::error::Error for TransportError {}

/// Abstract synchronous HTTP transport for asset caching and remote version checks.
pub trait HttpTransport: Send + Sync {
    fn is_online(&self) -> bool;
    fn get(
        &self,
        url: &str,
        timeout: Duration,
        cancel: Option<&AtomicBool>,
    ) -> Result<HttpResponse, TransportError>;
}

/// Pure-std transport supporting loopback `http://` endpoints and opt-in `file://` local paths.
#[derive(Debug, Clone)]
pub struct StdHttpTransport {
    online: Arc<AtomicBool>,
    allow_file_urls: bool,
}

impl Default for StdHttpTransport {
    fn default() -> Self {
        Self::new(true)
    }
}

impl StdHttpTransport {
    /// Creates a new transport with an initial online connectivity flag (`file://` disabled by default).
    pub fn new(online: bool) -> Self {
        Self {
            online: Arc::new(AtomicBool::new(online)),
            allow_file_urls: false,
        }
    }

    /// Explicitly enables or disables `file://` local filesystem reads.
    pub fn with_file_urls(mut self, allow: bool) -> Self {
        self.allow_file_urls = allow;
        self
    }

    /// Updates the online connectivity flag.
    pub fn set_online(&self, online: bool) {
        self.online.store(online, Ordering::SeqCst);
    }
}

impl HttpTransport for StdHttpTransport {
    fn is_online(&self) -> bool {
        self.online.load(Ordering::SeqCst)
    }

    fn get(
        &self,
        url: &str,
        timeout: Duration,
        cancel: Option<&AtomicBool>,
    ) -> Result<HttpResponse, TransportError> {
        if !self.is_online() {
            return Err(TransportError::Offline);
        }
        if is_cancelled(cancel) {
            return Err(TransportError::Aborted);
        }

        let trimmed = url.trim();
        let lower = trimmed.to_ascii_lowercase();
        if lower.starts_with("https://") {
            return Err(TransportError::UnsupportedScheme(
                "https requires TLS; StdHttpTransport supports loopback http:// and opt-in file://"
                    .to_string(),
            ));
        }
        if let Some(rest) = strip_prefix_ignore_case(trimmed, "file://") {
            if !self.allow_file_urls {
                return Err(TransportError::UnsupportedScheme(
                    "file:// URLs are disabled by default".to_string(),
                ));
            }
            return read_file_url(rest);
        }
        if let Some(rest) = strip_prefix_ignore_case(trimmed, "http://") {
            return fetch_loopback_http(rest, timeout, cancel);
        }

        Err(TransportError::UnsupportedScheme(trimmed.to_string()))
    }
}

fn is_cancelled(cancel: Option<&AtomicBool>) -> bool {
    cancel.is_some_and(|flag| flag.load(Ordering::SeqCst))
}

fn strip_prefix_ignore_case<'a>(input: &'a str, prefix: &str) -> Option<&'a str> {
    let head = input.get(..prefix.len())?;
    if head.eq_ignore_ascii_case(prefix) {
        Some(&input[prefix.len()..])
    } else {
        None
    }
}

fn infer_content_type(path: &Path) -> Option<String> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)?;
    let mime = match ext.as_str() {
        "json" => "application/json",
        "wasm" => "application/wasm",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "js" | "mjs" => "application/javascript",
        "css" => "text/css",
        "html" | "htm" => "text/html",
        _ => return None,
    };
    Some(mime.to_string())
}

fn read_file_url(raw_path: &str) -> Result<HttpResponse, TransportError> {
    let without_frag = raw_path.split('#').next().unwrap_or(raw_path);
    let clean_path = without_frag.split('?').next().unwrap_or(without_frag);
    if clean_path.is_empty() {
        return Err(TransportError::Network("Empty file:// path".to_string()));
    }
    let path = Path::new(clean_path);
    let metadata = fs::metadata(path).map_err(|err| TransportError::Network(err.to_string()))?;
    if !metadata.is_file() {
        return Err(TransportError::Network(
            "file:// target is not a regular file".to_string(),
        ));
    }
    if metadata.len() > MAX_HTTP_RESPONSE_BYTES as u64 {
        return Err(TransportError::Network(format!(
            "file:// target exceeds {MAX_HTTP_RESPONSE_BYTES} byte limit"
        )));
    }
    let file = fs::File::open(path).map_err(|err| TransportError::Network(err.to_string()))?;
    let mut body = Vec::new();
    file.take((MAX_HTTP_RESPONSE_BYTES + 1) as u64)
        .read_to_end(&mut body)
        .map_err(|err| TransportError::Network(err.to_string()))?;
    if body.len() > MAX_HTTP_RESPONSE_BYTES {
        return Err(TransportError::Network(format!(
            "file:// target exceeds {MAX_HTTP_RESPONSE_BYTES} byte limit"
        )));
    }
    Ok(HttpResponse {
        status: 200,
        content_type: infer_content_type(path),
        body,
    })
}

fn has_invalid_http_bytes(s: &str) -> bool {
    s.bytes()
        .any(|b| b < 0x20 || b == 0x7f || b.is_ascii_whitespace())
}

fn parse_http_authority_and_target(
    rest: &str,
) -> Result<(&str, &str, String, u16), TransportError> {
    let (authority, target) = match rest.find('/') {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => (rest, "/"),
    };
    if has_invalid_http_bytes(authority) || has_invalid_http_bytes(target) {
        return Err(TransportError::Network(
            "Invalid control or whitespace characters in HTTP URL".to_string(),
        ));
    }
    let clean_target = target.split('#').next().unwrap_or(target);
    if authority.is_empty() {
        return Err(TransportError::Network("Missing HTTP host".to_string()));
    }

    let (host, port) = if let Some(inner) = authority.strip_prefix('[') {
        let Some((h, after)) = inner.split_once(']') else {
            return Err(TransportError::Network(
                "Malformed IPv6 authority".to_string(),
            ));
        };
        let port = if let Some(p_str) = after.strip_prefix(':') {
            p_str
                .parse::<u16>()
                .map_err(|_| TransportError::Network("Invalid HTTP port".to_string()))?
        } else if after.is_empty() {
            80
        } else {
            return Err(TransportError::Network(
                "Malformed IPv6 authority".to_string(),
            ));
        };
        (h, port)
    } else if let Some((h, p_str)) = authority.rsplit_once(':') {
        let port = p_str
            .parse::<u16>()
            .map_err(|_| TransportError::Network("Invalid HTTP port".to_string()))?;
        (h, port)
    } else {
        (authority, 80)
    };

    let is_loopback =
        host == "127.0.0.1" || host.eq_ignore_ascii_case("localhost") || host == "::1";
    if !is_loopback {
        return Err(TransportError::UnsupportedScheme(format!(
            "Non-loopback HTTP host '{host}' is blocked"
        )));
    }

    let target_str = if clean_target.is_empty() {
        "/".to_string()
    } else {
        clean_target.to_string()
    };
    Ok((authority, host, target_str, port))
}

fn fetch_loopback_http(
    rest: &str,
    timeout: Duration,
    cancel: Option<&AtomicBool>,
) -> Result<HttpResponse, TransportError> {
    let (authority, host, target, port) = parse_http_authority_and_target(rest)?;
    let effective_timeout = if timeout.is_zero() {
        Duration::from_secs(5)
    } else {
        timeout
    };
    let deadline = Instant::now() + effective_timeout;

    let addrs = resolve_loopback_addrs(host, port)?;
    let mut stream = connect_loopback_addrs(&addrs, deadline, cancel)?;

    let req = format!(
        "GET {target} HTTP/1.1\r\nHost: {authority}\r\nConnection: close\r\nCache-Control: no-cache, no-store\r\n\r\n"
    );
    stream
        .set_write_timeout(Some(effective_timeout))
        .map_err(|err| TransportError::Network(err.to_string()))?;
    stream
        .write_all(req.as_bytes())
        .map_err(|err| map_io_transport_err(err, cancel))?;

    let raw = read_http_stream(&mut stream, deadline, cancel)?;
    parse_http_response(&raw)
}

fn connect_loopback_addrs(
    addrs: &[SocketAddr],
    deadline: Instant,
    cancel: Option<&AtomicBool>,
) -> Result<TcpStream, TransportError> {
    let mut last_err = None;
    let total = addrs.len();
    for (idx, addr) in addrs.iter().enumerate() {
        if is_cancelled(cancel) {
            return Err(TransportError::Aborted);
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(TransportError::Timeout);
        }
        let remaining_addrs = total - idx;
        // Bound per-address connect wait when fallback addresses remain so
        // platforms with slow loopback SYN retries (e.g. Windows) cannot burn
        // the entire deadline on the first closed address.
        let attempt_timeout = if remaining_addrs > 1 {
            (remaining / remaining_addrs as u32)
                .min(Duration::from_millis(400))
                .max(Duration::from_millis(1))
        } else {
            remaining
        };
        match TcpStream::connect_timeout(addr, attempt_timeout) {
            Ok(connected) => return Ok(connected),
            Err(err) => last_err = Some(err),
        }
    }
    match last_err {
        Some(err) => Err(map_io_transport_err(err, cancel)),
        None => Err(TransportError::Network(
            "Failed to resolve loopback address".to_string(),
        )),
    }
}

fn resolve_loopback_addrs(host: &str, port: u16) -> Result<Vec<SocketAddr>, TransportError> {
    if host == "127.0.0.1" {
        return Ok(vec![SocketAddr::from(([127, 0, 0, 1], port))]);
    }
    if host == "::1" {
        return Ok(vec![SocketAddr::from(([0, 0, 0, 0, 0, 0, 0, 1], port))]);
    }
    let addrs: Vec<SocketAddr> = (host, port)
        .to_socket_addrs()
        .map_err(|err| TransportError::Network(err.to_string()))?
        .filter(|addr| addr.ip().is_loopback())
        .collect();
    if addrs.is_empty() {
        return Err(TransportError::Network(
            "Failed to resolve loopback address".to_string(),
        ));
    }
    Ok(addrs)
}

fn map_io_transport_err(err: std::io::Error, cancel: Option<&AtomicBool>) -> TransportError {
    if is_cancelled(cancel) {
        return TransportError::Aborted;
    }
    match err.kind() {
        ErrorKind::TimedOut | ErrorKind::WouldBlock => TransportError::Timeout,
        _ => TransportError::Network(err.to_string()),
    }
}

fn read_http_stream(
    stream: &mut TcpStream,
    deadline: Instant,
    cancel: Option<&AtomicBool>,
) -> Result<Vec<u8>, TransportError> {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];

    loop {
        if is_cancelled(cancel) {
            return Err(TransportError::Aborted);
        }
        let now = Instant::now();
        if now >= deadline {
            return Err(TransportError::Timeout);
        }
        let remaining = deadline.saturating_duration_since(now);
        let slice = remaining.min(Duration::from_millis(50));
        stream
            .set_read_timeout(Some(slice))
            .map_err(|err| TransportError::Network(err.to_string()))?;

        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                if buf.len().saturating_add(n) > MAX_HTTP_RESPONSE_BYTES {
                    return Err(TransportError::Network(format!(
                        "HTTP response exceeds {MAX_HTTP_RESPONSE_BYTES} byte limit"
                    )));
                }
                buf.extend_from_slice(&chunk[..n]);
            }
            Err(err) if matches!(err.kind(), ErrorKind::TimedOut | ErrorKind::WouldBlock) => {
                if is_cancelled(cancel) {
                    return Err(TransportError::Aborted);
                }
                if Instant::now() >= deadline {
                    return Err(TransportError::Timeout);
                }
            }
            Err(err) => return Err(map_io_transport_err(err, cancel)),
        }
    }

    Ok(buf)
}

fn parse_http_response(raw: &[u8]) -> Result<HttpResponse, TransportError> {
    let (header_bytes, body_bytes) = split_header_body(raw)
        .ok_or_else(|| TransportError::Network("Malformed HTTP response headers".to_string()))?;
    let header_text = String::from_utf8_lossy(header_bytes);
    let mut lines = header_text.lines();
    let status_line = lines
        .next()
        .ok_or_else(|| TransportError::Network("Missing HTTP status line".to_string()))?;

    let status = status_line
        .split_whitespace()
        .nth(1)
        .and_then(|code| code.parse::<u16>().ok())
        .ok_or_else(|| {
            TransportError::Network(format!("Invalid HTTP status line: {status_line}"))
        })?;

    let mut content_type = None;
    let mut content_length = None;
    let mut chunked = false;

    for line in lines {
        let Some((name, val)) = line.split_once(':') else {
            continue;
        };
        let key = name.trim().to_ascii_lowercase();
        let value = val.trim();
        match key.as_str() {
            "content-type" => content_type = Some(value.to_string()),
            "content-length" => content_length = value.parse::<usize>().ok(),
            "transfer-encoding" if value.to_ascii_lowercase().contains("chunked") => {
                chunked = true;
            }
            _ => {}
        }
    }

    let body = if chunked {
        decode_chunked_body(body_bytes)?
    } else if let Some(len) = content_length {
        if len > MAX_HTTP_RESPONSE_BYTES {
            return Err(TransportError::Network(format!(
                "HTTP Content-Length exceeds {MAX_HTTP_RESPONSE_BYTES} byte limit"
            )));
        }
        if body_bytes.len() < len {
            return Err(TransportError::Network(
                "Truncated HTTP body (shorter than Content-Length)".to_string(),
            ));
        }
        body_bytes[..len].to_vec()
    } else {
        if body_bytes.len() > MAX_HTTP_RESPONSE_BYTES {
            return Err(TransportError::Network(format!(
                "HTTP body exceeds {MAX_HTTP_RESPONSE_BYTES} byte limit"
            )));
        }
        body_bytes.to_vec()
    };

    Ok(HttpResponse {
        status,
        content_type,
        body,
    })
}

fn split_header_body(raw: &[u8]) -> Option<(&[u8], &[u8])> {
    if let Some(pos) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
        return Some((&raw[..pos], &raw[pos + 4..]));
    }
    if let Some(pos) = raw.windows(2).position(|w| w == b"\n\n") {
        return Some((&raw[..pos], &raw[pos + 2..]));
    }
    None
}

fn decode_chunked_body(mut data: &[u8]) -> Result<Vec<u8>, TransportError> {
    let mut out = Vec::new();
    loop {
        let line_end = data
            .windows(2)
            .position(|w| w == b"\r\n")
            .ok_or_else(|| TransportError::Network("Malformed chunked encoding".to_string()))?;
        let size_line = std::str::from_utf8(&data[..line_end])
            .map_err(|_| TransportError::Network("Non-UTF8 chunk size".to_string()))?;
        let hex_part = size_line.split(';').next().unwrap_or("").trim();
        let size = usize::from_str_radix(hex_part, 16)
            .map_err(|_| TransportError::Network("Invalid chunk size".to_string()))?;
        data = &data[line_end + 2..];
        if size == 0 {
            if !(data.starts_with(b"\r\n") || data.windows(4).any(|w| w == b"\r\n\r\n")) {
                return Err(TransportError::Network(
                    "Truncated final chunk terminator".to_string(),
                ));
            }
            break;
        }
        let next_total = out
            .len()
            .checked_add(size)
            .filter(|&total| total <= MAX_HTTP_RESPONSE_BYTES)
            .ok_or_else(|| {
                TransportError::Network(format!(
                    "Chunked body exceeds {MAX_HTTP_RESPONSE_BYTES} byte limit"
                ))
            })?;
        let _ = next_total;
        let needed = size
            .checked_add(2)
            .ok_or_else(|| TransportError::Network("Chunk size overflow".to_string()))?;
        if data.len() < needed {
            return Err(TransportError::Network(
                "Truncated chunked payload".to_string(),
            ));
        }
        if &data[size..needed] != b"\r\n" {
            return Err(TransportError::Network(
                "Malformed chunked framing (missing CRLF)".to_string(),
            ));
        }
        out.extend_from_slice(&data[..size]);
        data = &data[needed..];
    }
    Ok(out)
}

/// Metadata persisted in `cache_index.json` for a cached offline asset.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CachedEntryMeta {
    pub url: String,
    pub pathname: String,
    pub file_name: String,
    pub status: u16,
    pub content_type: Option<String>,
    pub size_bytes: usize,
    pub version: Option<String>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct PersistedCacheIndex {
    entries: HashMap<String, CachedEntryMeta>,
}

/// Disk-backed 6-state offline asset cache and diagnostic manager.
#[derive(Debug)]
pub struct OfflineAssetManager {
    cache_dir: PathBuf,
    manifest: Option<AssetManifest>,
    cached_index: HashMap<String, CachedEntryMeta>,
    init_failed_categories: HashSet<String>,
    download_failed_categories: HashSet<String>,
}

impl OfflineAssetManager {
    /// Initializes an offline asset manager backed by `cache_dir`, loading any existing index.
    pub fn new(cache_dir: impl Into<PathBuf>) -> Result<Self, DesktopError> {
        let cache_dir = cache_dir.into();
        fs::create_dir_all(cache_dir.join(BLOBS_DIR_NAME))?;

        let index_path = cache_dir.join(INDEX_FILE_NAME);
        let cached_index = if index_path.exists() {
            let raw = fs::read_to_string(&index_path)?;
            let parsed: PersistedCacheIndex = serde_json::from_str(&raw)?;
            parsed
                .entries
                .into_iter()
                .filter(|(_, meta)| is_valid_blob_file_name(&meta.file_name))
                .collect()
        } else {
            HashMap::new()
        };

        Ok(Self {
            cache_dir,
            manifest: None,
            cached_index,
            init_failed_categories: HashSet::new(),
            download_failed_categories: HashSet::new(),
        })
    }

    pub fn cache_dir(&self) -> &Path {
        &self.cache_dir
    }

    pub fn set_manifest(&mut self, manifest: Option<AssetManifest>) {
        self.manifest = manifest;
    }

    pub fn manifest(&self) -> Option<&AssetManifest> {
        self.manifest.as_ref()
    }

    pub fn cached_urls(&self) -> Vec<String> {
        let mut urls: Vec<String> = self
            .cached_index
            .values()
            .map(|entry| entry.url.clone())
            .collect();
        urls.sort();
        urls
    }

    /// Writes an unvalidated cache entry to disk (useful for simulating corrupted cache states).
    pub fn insert_cached_entry_raw(
        &mut self,
        url: &str,
        status: u16,
        content_type: Option<&str>,
        body: &[u8],
        version: Option<&str>,
    ) -> Result<(), DesktopError> {
        let pathname = normalize_cache_key_pathname(url);
        if pathname.is_empty() {
            return Err(DesktopError::InvalidPath(format!(
                "Invalid asset cache URL: {url}"
            )));
        }
        let file_name = blob_file_name(&pathname);
        let blob_path = self.cache_dir.join(BLOBS_DIR_NAME).join(&file_name);
        write_bytes_atomic(&blob_path, body)?;
        self.cached_index.insert(
            pathname.clone(),
            CachedEntryMeta {
                url: url.to_string(),
                pathname,
                file_name,
                status,
                content_type: content_type.map(ToString::to_string),
                size_bytes: body.len(),
                version: version.map(ToString::to_string),
            },
        );
        self.save_index_atomic()
    }

    /// Evaluates the 6-state diagnostic readiness for `category_id`.
    pub fn inspect_category(
        &self,
        category_id: &str,
        fallback_urls: &[String],
        expected_version: Option<&str>,
    ) -> AssetDiagnosticState {
        if self.init_failed_categories.contains(category_id) {
            return AssetDiagnosticState::InitFailed;
        }

        if let (Some(expected), Some(manifest)) = (expected_version, self.manifest.as_ref()) {
            if !manifest.version.is_empty() && manifest.version != expected {
                return AssetDiagnosticState::Incompatible;
            }
        }

        let resolved = resolve_asset_category(category_id, self.manifest.as_ref(), fallback_urls);
        if resolved.urls.is_empty() {
            if self.download_failed_categories.contains(category_id) {
                return AssetDiagnosticState::DownloadFailed;
            }
            return AssetDiagnosticState::NotInstalled;
        }

        let mut missing_count = 0usize;
        let mut saw_corrupted = false;
        let mut saw_incompatible = false;

        for url in &resolved.urls {
            let pathname = normalize_cache_key_pathname(url);
            let Some(meta) = self.cached_index.get(&pathname) else {
                missing_count += 1;
                continue;
            };
            if !is_valid_blob_file_name(&meta.file_name) {
                saw_corrupted = true;
                continue;
            }
            let blob_path = self.cache_dir.join(BLOBS_DIR_NAME).join(&meta.file_name);
            let Ok(bytes) = fs::read(&blob_path) else {
                saw_corrupted = true;
                continue;
            };
            if bytes.len() != meta.size_bytes {
                saw_corrupted = true;
                continue;
            }

            if let Err(err_state) = validate_cached_asset(
                url,
                meta.status,
                meta.content_type.as_deref(),
                &bytes,
                expected_version,
            ) {
                match err_state {
                    AssetDiagnosticState::Incompatible => saw_incompatible = true,
                    _ => saw_corrupted = true,
                }
            }
        }

        if saw_incompatible {
            AssetDiagnosticState::Incompatible
        } else if saw_corrupted {
            AssetDiagnosticState::Corrupted
        } else if self.download_failed_categories.contains(category_id) {
            AssetDiagnosticState::DownloadFailed
        } else if missing_count > 0 {
            AssetDiagnosticState::NotInstalled
        } else {
            AssetDiagnosticState::Installed
        }
    }

    /// Downloads, validates, and atomically installs all assets for `category_id`.
    pub fn install_category(
        &mut self,
        category_id: &str,
        base_url: &str,
        fallback_urls: &[String],
        expected_version: Option<&str>,
        transport: &dyn HttpTransport,
        timeout: Duration,
    ) -> AssetDiagnosticState {
        let resolved = resolve_asset_category(category_id, self.manifest.as_ref(), fallback_urls);
        self.install_resolved(
            category_id,
            base_url,
            &resolved,
            expected_version,
            transport,
            timeout,
        )
    }

    /// Repairs `category_id` without disturbing healthy sibling caches.
    #[allow(clippy::too_many_arguments)]
    pub fn repair_group(
        &mut self,
        category_id: &str,
        base_url: &str,
        group_urls: &[String],
        auxiliary_urls: &[String],
        expected_version: Option<&str>,
        transport: &dyn HttpTransport,
        timeout: Duration,
    ) -> AssetDiagnosticState {
        let mut repair_targets: Vec<String> = Vec::new();
        for url in select_group_repair_urls(group_urls, auxiliary_urls) {
            self.remove_cached_url(&url);
            repair_targets.push(url);
        }
        for url in group_urls {
            self.remove_cached_url(url);
        }
        let _ = self.save_index_atomic();

        self.init_failed_categories.remove(category_id);
        self.download_failed_categories.remove(category_id);

        let resolved = if !group_urls.is_empty() {
            ResolvedCategory {
                urls: group_urls.to_vec(),
                authoritative: false,
            }
        } else {
            resolve_asset_category(category_id, self.manifest.as_ref(), &repair_targets)
        };

        self.install_resolved(
            category_id,
            base_url,
            &resolved,
            expected_version,
            transport,
            timeout,
        )
    }

    /// Marks `category_id` as having failed runtime initialization (`InitFailed`).
    pub fn record_init_failure(&mut self, category_id: &str) {
        self.init_failed_categories.insert(category_id.to_string());
    }

    /// Clears any poisoned `InitFailed` state before invoking `init_fn`, re-marking only on error.
    pub fn retry_init<F, T, E>(&mut self, category_id: &str, init_fn: F) -> Result<T, E>
    where
        F: FnOnce() -> Result<T, E>,
    {
        self.init_failed_categories.remove(category_id);
        match init_fn() {
            Ok(value) => Ok(value),
            Err(err) => {
                self.init_failed_categories.insert(category_id.to_string());
                Err(err)
            }
        }
    }

    fn install_resolved(
        &mut self,
        category_id: &str,
        base_url: &str,
        resolved: &ResolvedCategory,
        expected_version: Option<&str>,
        transport: &dyn HttpTransport,
        timeout: Duration,
    ) -> AssetDiagnosticState {
        if let (Some(expected), Some(manifest)) = (expected_version, self.manifest.as_ref()) {
            if !manifest.version.is_empty() && manifest.version != expected {
                return AssetDiagnosticState::Incompatible;
            }
        }

        if resolved.urls.is_empty() {
            self.download_failed_categories
                .insert(category_id.to_string());
            return AssetDiagnosticState::DownloadFailed;
        }

        let mut staged: Vec<(CachedEntryMeta, PathBuf)> = Vec::with_capacity(resolved.urls.len());

        for asset_url in &resolved.urls {
            let Ok(full_url) = join_asset_url(base_url, asset_url) else {
                cleanup_staged(&staged);
                self.download_failed_categories
                    .insert(category_id.to_string());
                return AssetDiagnosticState::DownloadFailed;
            };
            let resp = match transport.get(&full_url, timeout, None) {
                Ok(r) => r,
                Err(_) => {
                    cleanup_staged(&staged);
                    self.download_failed_categories
                        .insert(category_id.to_string());
                    return AssetDiagnosticState::DownloadFailed;
                }
            };

            if let Err(err_state) = validate_cached_asset(
                asset_url,
                resp.status,
                resp.content_type.as_deref(),
                &resp.body,
                expected_version,
            ) {
                cleanup_staged(&staged);
                return err_state;
            }

            let pathname = normalize_cache_key_pathname(asset_url);
            let file_name = blob_file_name(&pathname);
            let stage_path =
                sibling_temp_path(&self.cache_dir.join(BLOBS_DIR_NAME).join(&file_name));
            if write_bytes_atomic(&stage_path, &resp.body).is_err() {
                cleanup_staged(&staged);
                self.download_failed_categories
                    .insert(category_id.to_string());
                return AssetDiagnosticState::DownloadFailed;
            }

            staged.push((
                CachedEntryMeta {
                    url: asset_url.clone(),
                    pathname,
                    file_name,
                    status: resp.status,
                    content_type: resp.content_type,
                    size_bytes: resp.body.len(),
                    version: expected_version.map(ToString::to_string),
                },
                stage_path,
            ));
        }

        struct CommittedRename {
            pathname: String,
            final_path: PathBuf,
            backup_path: Option<PathBuf>,
            previous_meta: Option<CachedEntryMeta>,
        }
        let mut committed: Vec<CommittedRename> = Vec::with_capacity(staged.len());
        let mut staged_iter = staged.into_iter();

        while let Some((meta, stage_path)) = staged_iter.next() {
            let final_path = self.cache_dir.join(BLOBS_DIR_NAME).join(&meta.file_name);
            let backup_path = if final_path.is_file() {
                let bak = sibling_temp_path(&final_path);
                if fs::rename(&final_path, &bak).is_ok() {
                    Some(bak)
                } else {
                    None
                }
            } else {
                None
            };

            if fs::rename(&stage_path, &final_path).is_err() {
                let _ = fs::remove_file(&stage_path);
                for (_, remaining_stage) in staged_iter {
                    let _ = fs::remove_file(remaining_stage);
                }
                if let Some(bak) = backup_path {
                    let _ = fs::rename(&bak, &final_path);
                }
                for entry in committed.into_iter().rev() {
                    let _ = fs::remove_file(&entry.final_path);
                    if let Some(bak) = entry.backup_path {
                        let _ = fs::rename(&bak, &entry.final_path);
                    }
                    match entry.previous_meta {
                        Some(prev) => {
                            self.cached_index.insert(entry.pathname, prev);
                        }
                        None => {
                            self.cached_index.remove(&entry.pathname);
                        }
                    }
                }
                self.download_failed_categories
                    .insert(category_id.to_string());
                return AssetDiagnosticState::DownloadFailed;
            }

            let pathname = meta.pathname.clone();
            let previous_meta = self.cached_index.insert(pathname.clone(), meta);
            committed.push(CommittedRename {
                pathname,
                final_path,
                backup_path,
                previous_meta,
            });
        }

        let cached_urls: Vec<String> = self
            .cached_index
            .values()
            .map(|entry| entry.url.clone())
            .collect();
        let stale = prune_stale_cache_entries(&cached_urls, resolved);
        let mut pruned_entries: Vec<(String, CachedEntryMeta)> = Vec::with_capacity(stale.len());
        for stale_url in &stale {
            let pathname = normalize_cache_key_pathname(stale_url);
            if let Some(removed) = self.cached_index.remove(&pathname) {
                pruned_entries.push((pathname, removed));
            }
        }

        if self.save_index_atomic().is_err() {
            for (pathname, prev) in pruned_entries.into_iter().rev() {
                self.cached_index.insert(pathname, prev);
            }
            for entry in committed.into_iter().rev() {
                let _ = fs::remove_file(&entry.final_path);
                if let Some(bak) = entry.backup_path {
                    let _ = fs::rename(&bak, &entry.final_path);
                }
                match entry.previous_meta {
                    Some(prev) => {
                        self.cached_index.insert(entry.pathname, prev);
                    }
                    None => {
                        self.cached_index.remove(&entry.pathname);
                    }
                }
            }
            self.download_failed_categories
                .insert(category_id.to_string());
            return AssetDiagnosticState::DownloadFailed;
        }

        for entry in &committed {
            if let Some(bak) = &entry.backup_path {
                let _ = fs::remove_file(bak);
            }
        }
        for (_, removed) in pruned_entries {
            if is_valid_blob_file_name(&removed.file_name)
                && !self
                    .cached_index
                    .values()
                    .any(|meta| meta.file_name == removed.file_name)
            {
                let blob_path = self.cache_dir.join(BLOBS_DIR_NAME).join(removed.file_name);
                let _ = fs::remove_file(blob_path);
            }
        }

        self.download_failed_categories.remove(category_id);
        self.init_failed_categories.remove(category_id);

        AssetDiagnosticState::Installed
    }

    fn remove_cached_url(&mut self, url: &str) {
        let pathname = normalize_cache_key_pathname(url);
        if let Some(removed) = self.cached_index.remove(&pathname) {
            if is_valid_blob_file_name(&removed.file_name) {
                let blob_path = self.cache_dir.join(BLOBS_DIR_NAME).join(removed.file_name);
                let _ = fs::remove_file(blob_path);
            }
        }
    }

    fn save_index_atomic(&self) -> Result<(), DesktopError> {
        let index_path = self.cache_dir.join(INDEX_FILE_NAME);
        let payload = PersistedCacheIndex {
            entries: self.cached_index.clone(),
        };
        let encoded = serde_json::to_vec_pretty(&payload)?;
        write_bytes_atomic(&index_path, &encoded)?;
        Ok(())
    }
}

fn is_valid_blob_file_name(name: &str) -> bool {
    if name.is_empty()
        || name.contains('/')
        || name.contains('\\')
        || name.contains('\0')
        || name == "."
        || name == ".."
    {
        return false;
    }
    let mut components = Path::new(name).components();
    matches!(components.next(), Some(std::path::Component::Normal(_)))
        && components.next().is_none()
}

fn cleanup_staged(staged: &[(CachedEntryMeta, PathBuf)]) {
    for (_, path) in staged {
        let _ = fs::remove_file(path);
    }
}

fn has_path_traversal(path_with_query: &str) -> bool {
    let path_only = path_with_query
        .split(['?', '#'])
        .next()
        .unwrap_or(path_with_query);
    if path_only.contains('\\') {
        return true;
    }
    for seg in path_only.split('/') {
        let lower = seg.to_ascii_lowercase();
        if seg == ".." || lower.contains("%2e%2e") || lower == ".%2e" || lower == "%2e." {
            return true;
        }
    }
    let lower_path = path_only.to_ascii_lowercase();
    lower_path.contains("%2f..") || lower_path.contains("%5c")
}

fn split_scheme_and_rest(url: &str) -> Option<(&str, &str)> {
    let idx = url.find("://")?;
    let scheme = &url[..idx];
    if scheme.is_empty()
        || !scheme
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'-' | b'.'))
    {
        return None;
    }
    Some((scheme, &url[idx + 3..]))
}

fn join_asset_url(base_url: &str, asset_url: &str) -> Result<String, TransportError> {
    let clean_base_raw = base_url.trim();
    let trimmed = asset_url.trim();
    if clean_base_raw.is_empty()
        || trimmed.is_empty()
        || has_invalid_http_bytes(clean_base_raw)
        || has_invalid_http_bytes(trimmed)
        || trimmed.contains('\\')
    {
        return Err(TransportError::Network(
            "Invalid base or asset URL".to_string(),
        ));
    }

    let (base_scheme, base_rest) = split_scheme_and_rest(clean_base_raw)
        .ok_or_else(|| TransportError::UnsupportedScheme(clean_base_raw.to_string()))?;
    let is_base_http =
        base_scheme.eq_ignore_ascii_case("http") || base_scheme.eq_ignore_ascii_case("https");
    let is_base_file = base_scheme.eq_ignore_ascii_case("file");
    if !is_base_http && !is_base_file {
        return Err(TransportError::UnsupportedScheme(base_scheme.to_string()));
    }

    // Protocol-relative URLs (//host/path) must never escape base_url origin.
    if trimmed.starts_with("//") {
        return Err(TransportError::UnsupportedScheme(
            "Protocol-relative asset URL is blocked".to_string(),
        ));
    }

    if let Some((asset_scheme, asset_rest)) = split_scheme_and_rest(trimmed) {
        if asset_scheme.eq_ignore_ascii_case("file") {
            if !is_base_file {
                return Err(TransportError::UnsupportedScheme(
                    "file:// override from non-file base_url is blocked".to_string(),
                ));
            }
            if has_path_traversal(asset_rest) {
                return Err(TransportError::Network(
                    "Path traversal in asset URL".to_string(),
                ));
            }
            let base_dir = base_rest.trim_end_matches('/');
            let asset_clean = asset_rest.split(['?', '#']).next().unwrap_or(asset_rest);
            if asset_clean == base_dir
                || asset_clean
                    .strip_prefix(base_dir)
                    .is_some_and(|suffix| suffix.starts_with('/'))
            {
                return Ok(trimmed.to_string());
            }
            return Err(TransportError::UnsupportedScheme(
                "file:// asset URL outside base_url".to_string(),
            ));
        }

        if !asset_scheme.eq_ignore_ascii_case(base_scheme) {
            return Err(TransportError::UnsupportedScheme(
                "Asset URL scheme differs from base_url".to_string(),
            ));
        }
        let base_authority = base_rest.split(['/', '?', '#']).next().unwrap_or("");
        let (asset_authority, asset_path) = match asset_rest.find('/') {
            Some(idx) => (&asset_rest[..idx], &asset_rest[idx..]),
            None => (asset_rest, "/"),
        };
        if base_authority.is_empty() || !asset_authority.eq_ignore_ascii_case(base_authority) {
            return Err(TransportError::UnsupportedScheme(
                "Asset URL authority differs from base_url".to_string(),
            ));
        }
        if has_path_traversal(asset_path) {
            return Err(TransportError::Network(
                "Path traversal in asset URL".to_string(),
            ));
        }
        return Ok(trimmed.to_string());
    }

    // Reject scheme-prefixed URIs without `://` (e.g. `javascript:`, `data:`, `blob:`).
    let first_seg = trimmed.split(['/', '?', '#']).next().unwrap_or("");
    if first_seg.contains(':') {
        return Err(TransportError::UnsupportedScheme(
            "Unsupported scheme in asset URL".to_string(),
        ));
    }

    if has_path_traversal(trimmed) {
        return Err(TransportError::Network(
            "Path traversal in asset URL".to_string(),
        ));
    }

    let clean_base = clean_base_raw.trim_end_matches('/');
    let clean_rel = trimmed.trim_start_matches('/');
    Ok(format!("{clean_base}/{clean_rel}"))
}

fn blob_file_name(pathname: &str) -> String {
    let digest = fnv1a(pathname);
    let tail: String = pathname
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect();
    let suffix = if tail.len() > 48 {
        &tail[tail.len() - 48..]
    } else {
        tail.as_str()
    };
    format!("{digest}_{suffix}.blob")
}

fn sibling_temp_path(target: &Path) -> PathBuf {
    let seq = ATOMIC_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("asset.tmp");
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
        let mut open_opts = OpenOptions::new();
        open_opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            open_opts.mode(0o600);
        }
        let mut file = open_opts.open(&tmp_path)?;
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
    use std::collections::BTreeMap;
    use std::io::BufRead;
    use std::net::TcpListener;
    use std::thread;

    struct TempDirGuard(PathBuf);

    impl TempDirGuard {
        fn new(prefix: &str) -> Self {
            let path = TempFileGuard::next_path(prefix, "dir");
            fs::create_dir_all(&path).expect("create temp dir");
            Self(path)
        }
    }

    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    struct MockTransport {
        online: bool,
        responses: HashMap<String, Result<HttpResponse, TransportError>>,
    }

    impl HttpTransport for MockTransport {
        fn is_online(&self) -> bool {
            self.online
        }

        fn get(
            &self,
            url: &str,
            _timeout: Duration,
            _cancel: Option<&AtomicBool>,
        ) -> Result<HttpResponse, TransportError> {
            if !self.online {
                return Err(TransportError::Offline);
            }
            self.responses
                .get(url)
                .cloned()
                .unwrap_or_else(|| Err(TransportError::Network(format!("Unmocked URL: {url}"))))
        }
    }

    fn s(val: &str) -> String {
        val.to_string()
    }

    #[test]
    fn test_std_http_transport_loopback_file_and_errors() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
        let port = listener.local_addr().unwrap().port();

        let server = thread::spawn(move || {
            for _ in 0..2 {
                let (mut stream, _) = listener.accept().expect("accept");
                let mut reader = std::io::BufReader::new(&stream);
                let mut request_line = String::new();
                reader.read_line(&mut request_line).unwrap();
                let mut line = String::new();
                loop {
                    line.clear();
                    if reader.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                        break;
                    }
                }
                if request_line.contains("/chunked") {
                    let body = "5\r\nhello\r\n6\r\n world\r\n0\r\n\r\n";
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nTransfer-Encoding: chunked\r\n\r\n{body}"
                    );
                    stream.write_all(resp.as_bytes()).unwrap();
                } else {
                    let payload = br#"{"ok":true}"#;
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n",
                        payload.len()
                    );
                    stream.write_all(resp.as_bytes()).unwrap();
                    stream.write_all(payload).unwrap();
                }
                stream.flush().unwrap();
                let _ = stream.shutdown(std::net::Shutdown::Write);
            }
        });

        let transport = StdHttpTransport::default();
        let json_url = format!("http://127.0.0.1:{port}/manifest.json");
        let res = transport
            .get(&json_url, Duration::from_secs(2), None)
            .expect("loopback json");
        assert_eq!(res.status, 200);
        assert_eq!(res.content_type.as_deref(), Some("application/json"));
        assert_eq!(res.body, br#"{"ok":true}"#);

        let chunked_url = format!("http://localhost:{port}/chunked");
        let chunked_res = transport
            .get(&chunked_url, Duration::from_secs(2), None)
            .expect("loopback chunked");
        assert_eq!(chunked_res.body, b"hello world");

        server.join().unwrap();

        // file:// rejected by default, allowed with explicit opt-in
        let file_guard = TempFileGuard::create_with_bytes("asset-file", b"\0asm\x01\x00\x00\x00")
            .expect("temp file");
        let file_url = format!("file://{}", file_guard.path().display());
        assert!(matches!(
            transport.get(&file_url, Duration::from_secs(1), None),
            Err(TransportError::UnsupportedScheme(_))
        ));
        let file_transport = StdHttpTransport::default().with_file_urls(true);
        let file_res = file_transport
            .get(&file_url, Duration::from_secs(1), None)
            .expect("opt-in file:// read");
        assert_eq!(file_res.status, 200);
        assert_eq!(file_res.body, b"\0asm\x01\x00\x00\x00");

        // https:// rejected as UnsupportedScheme
        assert!(matches!(
            transport.get("https://example.com/a.js", Duration::from_secs(1), None),
            Err(TransportError::UnsupportedScheme(_))
        ));

        // Non-loopback http:// rejected
        assert!(matches!(
            transport.get("http://example.com/a.js", Duration::from_secs(1), None),
            Err(TransportError::UnsupportedScheme(_))
        ));

        // Cancelled & offline paths
        let cancel = AtomicBool::new(true);
        assert_eq!(
            transport.get(&json_url, Duration::from_secs(1), Some(&cancel)),
            Err(TransportError::Aborted)
        );
        transport.set_online(false);
        assert_eq!(
            transport.get(&json_url, Duration::from_secs(1), None),
            Err(TransportError::Offline)
        );

        // Fallback across multiple resolved loopback addresses (e.g. ::1 refused -> 127.0.0.1 ok)
        let closed = TcpListener::bind("127.0.0.1:0").expect("bind ephemeral");
        let closed_addr = closed.local_addr().unwrap();
        drop(closed);
        let live = TcpListener::bind("127.0.0.1:0").expect("bind live");
        let live_addr = live.local_addr().unwrap();
        let accept_thread = thread::spawn(move || live.accept().is_ok());
        let stream = connect_loopback_addrs(
            &[closed_addr, live_addr],
            Instant::now() + Duration::from_secs(2),
            None,
        )
        .expect("fallback to second loopback address");
        drop(stream);
        assert!(accept_thread.join().unwrap());
    }

    #[test]
    fn test_six_state_asset_lifecycle_scenarios_a_through_f() {
        let dir = TempDirGuard::new("oxide-assets");
        let mut mgr = OfflineAssetManager::new(&dir.0).expect("manager init");
        let base_url = "http://127.0.0.1:8080";
        let fallback = vec![s("/assets/mermaid.js"), s("/assets/core.wasm")];

        // Scenario B: NotInstalled initially
        assert_eq!(
            mgr.inspect_category("diagram-engines", &fallback, Some("1.3.1")),
            AssetDiagnosticState::NotInstalled
        );

        // Scenario E: DownloadFailed on partial failure (rollback leaves cache clean)
        let mut partial_responses = HashMap::new();
        partial_responses.insert(
            s("http://127.0.0.1:8080/assets/mermaid.js"),
            Ok(HttpResponse {
                status: 200,
                content_type: Some(s("application/javascript")),
                body: b"export const mermaid = 1;".to_vec(),
            }),
        );
        partial_responses.insert(
            s("http://127.0.0.1:8080/assets/core.wasm"),
            Err(TransportError::Timeout),
        );
        let partial_transport = MockTransport {
            online: true,
            responses: partial_responses,
        };
        assert_eq!(
            mgr.install_category(
                "diagram-engines",
                base_url,
                &fallback,
                Some("1.3.1"),
                &partial_transport,
                Duration::from_secs(1)
            ),
            AssetDiagnosticState::DownloadFailed
        );
        assert!(mgr.cached_urls().is_empty());
        assert_eq!(
            mgr.inspect_category("diagram-engines", &fallback, Some("1.3.1")),
            AssetDiagnosticState::DownloadFailed
        );

        // Scenario A: Installed after healthy download + persisted across reopen
        let mut ok_responses = HashMap::new();
        ok_responses.insert(
            s("http://127.0.0.1:8080/assets/mermaid.js"),
            Ok(HttpResponse {
                status: 200,
                content_type: Some(s("application/javascript")),
                body: b"export const mermaid = 1;".to_vec(),
            }),
        );
        ok_responses.insert(
            s("http://127.0.0.1:8080/assets/core.wasm"),
            Ok(HttpResponse {
                status: 200,
                content_type: Some(s("application/wasm")),
                body: b"\0asm\x01\x00\x00\x00".to_vec(),
            }),
        );
        ok_responses.insert(
            s("http://127.0.0.1:8080/assets/syntax-rust.js"),
            Ok(HttpResponse {
                status: 200,
                content_type: Some(s("application/javascript")),
                body: b"export const rust = 1;".to_vec(),
            }),
        );
        let ok_transport = MockTransport {
            online: true,
            responses: ok_responses,
        };

        assert_eq!(
            mgr.install_category(
                "diagram-engines",
                base_url,
                &fallback,
                Some("1.3.1"),
                &ok_transport,
                Duration::from_secs(1)
            ),
            AssetDiagnosticState::Installed
        );
        assert_eq!(
            mgr.install_category(
                "code-langs",
                base_url,
                &[s("/assets/syntax-rust.js")],
                Some("1.3.1"),
                &ok_transport,
                Duration::from_secs(1)
            ),
            AssetDiagnosticState::Installed
        );

        let reopened = OfflineAssetManager::new(&dir.0).expect("reopen index");
        assert_eq!(
            reopened.inspect_category("diagram-engines", &fallback, Some("1.3.1")),
            AssetDiagnosticState::Installed
        );

        // Scenario C: Corrupted cache entry (HTML SPA fallback) + targeted repair preserves siblings
        mgr.insert_cached_entry_raw(
            "/assets/mermaid.js",
            200,
            Some("text/html"),
            b"<!doctype html><html>SPA</html>",
            None,
        )
        .unwrap();
        assert_eq!(
            mgr.inspect_category("diagram-engines", &fallback, Some("1.3.1")),
            AssetDiagnosticState::Corrupted
        );

        assert_eq!(
            mgr.repair_group(
                "diagram-engines",
                base_url,
                &fallback,
                &[
                    s("/assets/mermaid.js?__WB_REVISION__=stale"),
                    s("/assets/syntax-rust.js")
                ],
                Some("1.3.1"),
                &ok_transport,
                Duration::from_secs(1)
            ),
            AssetDiagnosticState::Installed
        );
        assert_eq!(
            mgr.inspect_category("code-langs", &[s("/assets/syntax-rust.js")], Some("1.3.1")),
            AssetDiagnosticState::Installed
        );

        // Scenario D: Incompatible manifest version
        let mut cats = BTreeMap::new();
        cats.insert(s("diagram-engines"), fallback.clone());
        mgr.set_manifest(Some(AssetManifest {
            version: s("1.2.0"),
            assets: vec![],
            categories: Some(cats),
        }));
        assert_eq!(
            mgr.inspect_category("diagram-engines", &fallback, Some("1.3.1")),
            AssetDiagnosticState::Incompatible
        );
        mgr.set_manifest(None);

        // Scenario F: InitFailed + retry_init clears poisoned state before retry
        mgr.record_init_failure("diagram-engines");
        assert_eq!(
            mgr.inspect_category("diagram-engines", &fallback, Some("1.3.1")),
            AssetDiagnosticState::InitFailed
        );
        let err: Result<(), &str> = mgr.retry_init("diagram-engines", || Err("boom"));
        assert!(err.is_err());
        assert_eq!(
            mgr.inspect_category("diagram-engines", &fallback, Some("1.3.1")),
            AssetDiagnosticState::InitFailed
        );
        let ok: Result<u32, &str> = mgr.retry_init("diagram-engines", || Ok(42));
        assert_eq!(ok, Ok(42));
        assert_eq!(
            mgr.inspect_category("diagram-engines", &fallback, Some("1.3.1")),
            AssetDiagnosticState::Installed
        );
    }

    #[test]
    fn test_authoritative_manifest_prunes_only_stale_assets() {
        let dir = TempDirGuard::new("oxide-prune");
        let mut mgr = OfflineAssetManager::new(&dir.0).expect("manager init");
        mgr.insert_cached_entry_raw(
            "/assets/old-chunk.js",
            200,
            Some("application/javascript"),
            b"old",
            None,
        )
        .unwrap();
        mgr.insert_cached_entry_raw(
            "/fonts/keep.woff2",
            200,
            Some("font/woff2"),
            b"wOF2font",
            None,
        )
        .unwrap();

        let mut cats = BTreeMap::new();
        cats.insert(s("code-langs"), vec![s("/assets/new-chunk.js")]);
        mgr.set_manifest(Some(AssetManifest {
            version: s("1.3.1"),
            assets: vec![],
            categories: Some(cats),
        }));

        let mut responses = HashMap::new();
        responses.insert(
            s("http://127.0.0.1:8080/assets/new-chunk.js"),
            Ok(HttpResponse {
                status: 200,
                content_type: Some(s("application/javascript")),
                body: b"export const fresh = 1;".to_vec(),
            }),
        );
        let transport = MockTransport {
            online: true,
            responses,
        };

        assert_eq!(
            mgr.install_category(
                "code-langs",
                "http://127.0.0.1:8080",
                &[],
                Some("1.3.1"),
                &transport,
                Duration::from_secs(1)
            ),
            AssetDiagnosticState::Installed
        );

        let urls = mgr.cached_urls();
        assert!(urls.contains(&s("/assets/new-chunk.js")));
        assert!(urls.contains(&s("/fonts/keep.woff2")));
        assert!(!urls.contains(&s("/assets/old-chunk.js")));
    }

    #[test]
    fn test_cache_index_rejects_invalid_file_name_entries() {
        let dir = TempDirGuard::new("oxide-invalid-filename");
        let manager_init = OfflineAssetManager::new(&dir.0).expect("manager init");
        drop(manager_init);

        let outside_secret = dir.0.join("evil");
        fs::write(&outside_secret, b"export const pwned = 1;").expect("write outside file");

        let mut entries = HashMap::new();
        entries.insert(
            s("/assets/evil.js"),
            CachedEntryMeta {
                url: s("/assets/evil.js"),
                pathname: s("/assets/evil.js"),
                file_name: s("../evil"),
                status: 200,
                content_type: Some(s("application/javascript")),
                size_bytes: 23,
                version: Some(s("1.3.1")),
            },
        );
        entries.insert(
            s("/assets/good.js"),
            CachedEntryMeta {
                url: s("/assets/good.js"),
                pathname: s("/assets/good.js"),
                file_name: blob_file_name("/assets/good.js"),
                status: 200,
                content_type: Some(s("application/javascript")),
                size_bytes: 22,
                version: Some(s("1.3.1")),
            },
        );
        let good_blob = dir
            .0
            .join(BLOBS_DIR_NAME)
            .join(blob_file_name("/assets/good.js"));
        fs::write(&good_blob, b"export const good = 1;").expect("write good blob");

        let index_bytes = serde_json::to_vec_pretty(&PersistedCacheIndex { entries }).unwrap();
        fs::write(dir.0.join(INDEX_FILE_NAME), index_bytes).expect("write index");

        let mut mgr = OfflineAssetManager::new(&dir.0).expect("reload manager");
        assert_eq!(mgr.cached_urls(), vec![s("/assets/good.js")]);
        assert_eq!(
            mgr.inspect_category("diagram-engines", &[s("/assets/evil.js")], Some("1.3.1")),
            AssetDiagnosticState::NotInstalled
        );
        assert_eq!(
            mgr.inspect_category("code-langs", &[s("/assets/good.js")], Some("1.3.1")),
            AssetDiagnosticState::Installed
        );
        // Removing an invalid entry or uncached URL must never delete outside blobs/.
        mgr.remove_cached_url("/assets/evil.js");
        assert!(outside_secret.exists());
    }

    #[test]
    fn test_install_resolved_rolls_back_on_mid_batch_rename_failure() {
        let dir = TempDirGuard::new("oxide-rename-rollback");
        let mut mgr = OfflineAssetManager::new(&dir.0).expect("manager init");

        let first_url = s("/assets/first.js");
        let second_url = s("/assets/second.js");
        let third_url = s("/assets/third.js");
        let urls = vec![first_url.clone(), second_url.clone(), third_url.clone()];

        // Block fs::rename on the second blob target by placing a non-empty directory there.
        let blocking_dir = dir
            .0
            .join(BLOBS_DIR_NAME)
            .join(blob_file_name(&normalize_cache_key_pathname(&second_url)));
        fs::create_dir_all(&blocking_dir).expect("create blocking dir");
        fs::write(blocking_dir.join("keep"), b"busy").expect("populate blocking dir");

        let mut responses = HashMap::new();
        for u in &urls {
            responses.insert(
                format!("http://127.0.0.1:8080{u}"),
                Ok(HttpResponse {
                    status: 200,
                    content_type: Some(s("application/javascript")),
                    body: b"export const ok = 1;".to_vec(),
                }),
            );
        }
        let transport = MockTransport {
            online: true,
            responses,
        };

        assert_eq!(
            mgr.install_category(
                "code-langs",
                "http://127.0.0.1:8080",
                &urls,
                Some("1.3.1"),
                &transport,
                Duration::from_secs(1),
            ),
            AssetDiagnosticState::DownloadFailed
        );

        assert!(mgr.cached_urls().is_empty());
        let blobs_entries: Vec<String> = fs::read_dir(dir.0.join(BLOBS_DIR_NAME))
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        // Only the pre-existing blocking directory should remain; no committed blobs or temp files.
        assert_eq!(
            blobs_entries,
            vec![blob_file_name(&normalize_cache_key_pathname(&second_url))]
        );
    }

    #[test]
    fn test_crlf_http_request_smuggling_rejected() {
        let payloads = [
            "127.0.0.1:8080/ok\r\nHost: evil.com",
            "127.0.0.1:8080\r\n/ok",
            "127.0.0.1:8080/a b",
            "127.0.0.1:8080/a\tb",
            "127.0.0.1:8080/a\x00b",
            "127.0.0.1:8080/a\x7fb",
            "localhost\t/ok",
        ];
        for rest in payloads {
            assert!(
                parse_http_authority_and_target(rest).is_err(),
                "expected smuggling payload to fail: {rest:?}"
            );
        }
    }

    #[test]
    fn test_chunked_decoder_overflow_framing_and_size_cap() {
        // Integer overflow on size + 2.
        assert!(decode_chunked_body(b"ffffffffffffffff\r\nabcd\r\n0\r\n\r\n").is_err());
        // Missing CRLF after chunk payload.
        assert!(decode_chunked_body(b"5\r\nhelloXX0\r\n\r\n").is_err());
        // Truncated final chunk terminator.
        assert!(decode_chunked_body(b"5\r\nhello\r\n0\r\n").is_err());

        // Total decoded size exceeding MAX_HTTP_RESPONSE_BYTES.
        let half = MAX_HTTP_RESPONSE_BYTES / 2 + 1;
        let mut oversized = Vec::new();
        for _ in 0..2 {
            oversized.extend_from_slice(format!("{half:x}\r\n").as_bytes());
            oversized.extend(std::iter::repeat_n(b'a', half));
            oversized.extend_from_slice(b"\r\n");
        }
        oversized.extend_from_slice(b"0\r\n\r\n");
        assert!(decode_chunked_body(&oversized).is_err());
    }

    #[test]
    fn test_read_file_url_and_http_stream_caps() {
        let dir = TempDirGuard::new("oxide-file-cap");
        // Directory is not a regular file.
        assert!(read_file_url(&dir.0.to_string_lossy()).is_err());

        #[cfg(unix)]
        {
            assert!(read_file_url("/dev/zero").is_err());
        }

        // Sparse file exceeding MAX_HTTP_RESPONSE_BYTES is rejected.
        let oversized_path = dir.0.join("too-big.bin");
        let f = fs::File::create(&oversized_path).unwrap();
        f.set_len((MAX_HTTP_RESPONSE_BYTES + 1) as u64).unwrap();
        drop(f);
        assert!(read_file_url(&oversized_path.to_string_lossy()).is_err());

        // Loopback HTTP response exceeding MAX_HTTP_RESPONSE_BYTES is rejected.
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
        let port = listener.local_addr().unwrap().port();
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut reader = std::io::BufReader::new(&stream);
            let mut line = String::new();
            loop {
                line.clear();
                if reader.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                    break;
                }
            }
            let total_len = MAX_HTTP_RESPONSE_BYTES + 1024;
            let header = format!("HTTP/1.1 200 OK\r\nContent-Length: {total_len}\r\n\r\n");
            let _ = stream.write_all(header.as_bytes());
            let buf = vec![b'x'; 65_536];
            let mut sent = 0;
            while sent < total_len {
                if stream.write_all(&buf).is_err() {
                    break;
                }
                sent += buf.len();
            }
        });

        let transport = StdHttpTransport::default();
        let res = transport.get(
            &format!("http://127.0.0.1:{port}/huge.bin"),
            Duration::from_secs(5),
            None,
        );
        assert!(res.is_err());
        server.join().unwrap();
    }

    #[test]
    fn test_join_asset_url_enforces_origin_and_blocks_traversal() {
        assert_eq!(
            join_asset_url("http://127.0.0.1:8080", "/assets/mermaid.js").unwrap(),
            "http://127.0.0.1:8080/assets/mermaid.js"
        );
        assert_eq!(
            join_asset_url(
                "http://127.0.0.1:8080",
                "http://127.0.0.1:8080/assets/mermaid.js"
            )
            .unwrap(),
            "http://127.0.0.1:8080/assets/mermaid.js"
        );

        for bad in [
            "file:///etc/passwd",
            "http://evil.com/assets/x.js",
            "http://127.0.0.1:9999/assets/x.js",
            "https://127.0.0.1:8080/assets/x.js",
            "//evil.com/assets/x.js",
            "../secret.js",
            "/assets/../../etc/passwd",
            "/assets/%2e%2e/secret.js",
            "/assets\\..\\secret.js",
            "javascript:alert(1)",
        ] {
            assert!(
                join_asset_url("http://127.0.0.1:8080", bad).is_err(),
                "expected origin/traversal rejection for {bad}"
            );
        }

        // Manifest entry attempting file:// override fails install_category.
        let dir = TempDirGuard::new("oxide-origin-ssrf");
        let mut mgr = OfflineAssetManager::new(&dir.0).expect("manager init");
        let mut cats = BTreeMap::new();
        cats.insert(s("code-langs"), vec![s("file:///etc/passwd")]);
        mgr.set_manifest(Some(AssetManifest {
            version: s("1.3.1"),
            assets: vec![],
            categories: Some(cats),
        }));
        let transport = MockTransport {
            online: true,
            responses: HashMap::new(),
        };
        assert_eq!(
            mgr.install_category(
                "code-langs",
                "http://127.0.0.1:8080",
                &[],
                Some("1.3.1"),
                &transport,
                Duration::from_secs(1),
            ),
            AssetDiagnosticState::DownloadFailed
        );
    }

    #[test]
    fn test_install_resolved_preserves_backups_and_stale_blobs_on_index_write_failure() {
        let dir = TempDirGuard::new("oxide-index-write-fail");
        let mut mgr = OfflineAssetManager::new(&dir.0).expect("manager init");
        mgr.insert_cached_entry_raw(
            "/assets/old.js",
            200,
            Some("application/javascript"),
            b"export const old = 1;",
            Some("1.3.1"),
        )
        .unwrap();
        mgr.insert_cached_entry_raw(
            "/assets/keep.js",
            200,
            Some("application/javascript"),
            b"export const keep = 1;",
            Some("1.3.1"),
        )
        .unwrap();

        // Replace cache_index.json with a non-empty directory so save_index_atomic fails.
        let index_path = dir.0.join(INDEX_FILE_NAME);
        fs::remove_file(&index_path).unwrap();
        fs::create_dir_all(&index_path).unwrap();
        fs::write(index_path.join("lock"), b"busy").unwrap();

        let mut cats = BTreeMap::new();
        cats.insert(
            s("code-langs"),
            vec![s("/assets/keep.js"), s("/assets/new.js")],
        );
        mgr.set_manifest(Some(AssetManifest {
            version: s("1.3.1"),
            assets: vec![],
            categories: Some(cats),
        }));

        let mut responses = HashMap::new();
        responses.insert(
            s("http://127.0.0.1:8080/assets/keep.js"),
            Ok(HttpResponse {
                status: 200,
                content_type: Some(s("application/javascript")),
                body: b"export const keep = 2;".to_vec(),
            }),
        );
        responses.insert(
            s("http://127.0.0.1:8080/assets/new.js"),
            Ok(HttpResponse {
                status: 200,
                content_type: Some(s("application/javascript")),
                body: b"export const fresh = 1;".to_vec(),
            }),
        );
        let transport = MockTransport {
            online: true,
            responses,
        };

        assert_eq!(
            mgr.install_category(
                "code-langs",
                "http://127.0.0.1:8080",
                &[],
                Some("1.3.1"),
                &transport,
                Duration::from_secs(1),
            ),
            AssetDiagnosticState::DownloadFailed
        );

        let old_blob = dir
            .0
            .join(BLOBS_DIR_NAME)
            .join(blob_file_name("/assets/old.js"));
        let keep_blob = dir
            .0
            .join(BLOBS_DIR_NAME)
            .join(blob_file_name("/assets/keep.js"));
        let new_blob = dir
            .0
            .join(BLOBS_DIR_NAME)
            .join(blob_file_name("/assets/new.js"));

        assert_eq!(fs::read(&old_blob).unwrap(), b"export const old = 1;");
        assert_eq!(fs::read(&keep_blob).unwrap(), b"export const keep = 1;");
        assert!(!new_blob.exists());
        let urls = mgr.cached_urls();
        assert!(urls.contains(&s("/assets/old.js")));
        assert!(urls.contains(&s("/assets/keep.js")));
        assert!(!urls.contains(&s("/assets/new.js")));
    }

    #[cfg(unix)]
    #[test]
    fn test_write_bytes_atomic_sets_0600_permissions() {
        use std::os::unix::fs::PermissionsExt;

        let dir = TempDirGuard::new("oxide-perms");
        let target = dir.0.join("secret.json");
        write_bytes_atomic(&target, br#"{"ok":true}"#).unwrap();
        let mode = fs::metadata(&target).unwrap().permissions().mode() & 0o777;
        assert_eq!(
            mode & 0o077,
            0,
            "expected no group/other permissions, got {mode:o}"
        );
        assert_ne!(mode & 0o600, 0);
    }
}
