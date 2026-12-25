//! Opt-in `127.0.0.1` loopback WebSocket bridge for live browser whiteboard tools.
//!
//! Pure Rust `std` implementation (with existing workspace `serde` / `serde_json` / `thiserror`):
//! - Strictly binds `127.0.0.1:<port>` (explicitly rejecting non-loopback addresses).
//! - Generates a 256-bit (32-byte hex) CSPRNG pairing token using OS entropy.
//! - Enforces a strict `Origin` allowlist (HTTP 403 on mismatch or absence).
//! - Enforces constant-time pairing token verification via `?token=`, `Authorization: Bearer`,
//!   or `X-MCP-Token` (HTTP 401 on missing or invalid token).
//! - Implements RFC 6455 handshake (`Sec-WebSocket-Accept` via SHA-1 + Base64), masked/unmasked
//!   text framing, and JSON-RPC 2.0 dispatch for the 8 live whiteboard tools.

use crate::protocol::{
    parse_jsonrpc_frame, JsonRpcResponse, INTERNAL_ERROR, INVALID_PARAMS, METHOD_NOT_FOUND,
};
use crate::security::DEFAULT_MAX_MESSAGE_BYTES;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{IpAddr, Ipv4Addr, Shutdown, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use thiserror::Error;

/// Default local loopback port for the opt-in browser whiteboard bridge.
pub const DEFAULT_BRIDGE_PORT: u16 = 31600;

/// Maximum accepted HTTP upgrade header block size (16 KiB).
pub const MAX_HTTP_HEADER_BYTES: usize = 16 * 1024;

/// Default maximum WebSocket message payload size (16 MiB).
pub const DEFAULT_MAX_WS_FRAME_BYTES: usize = DEFAULT_MAX_MESSAGE_BYTES;

/// Default socket read/write timeout for handshake and RPC calls.
pub const DEFAULT_BRIDGE_IO_TIMEOUT: Duration = Duration::from_secs(10);

/// Maximum total wall-clock duration permitted for a single HTTP/1.1 WebSocket upgrade handshake.
pub const DEFAULT_HANDSHAKE_DEADLINE: Duration = Duration::from_secs(5);

/// Per-read socket poll slice during the upgrade handshake so deadlines & shutdown apply promptly.
const HANDSHAKE_READ_SLICE: Duration = Duration::from_millis(250);

/// Maximum concurrent in-flight WebSocket upgrade handshakes accepted by [`BridgeHandle`].
const MAX_CONCURRENT_UPGRADES: usize = 8;

/// Maximum concurrent authenticated WebSocket clients connected to [`BridgeHandle`].
pub const MAX_BRIDGE_CLIENTS: usize = 8;

/// Short write timeout applied to server->client pushes so a stuck client never stalls `stdio`.
pub const BRIDGE_PUSH_WRITE_TIMEOUT: Duration = Duration::from_secs(2);

/// Shorter write timeout used when rejecting excess upgrade connections with HTTP 503.
const BRIDGE_REJECT_WRITE_TIMEOUT: Duration = Duration::from_millis(250);

/// RFC 6455 Section 1.3 magic GUID concatenated with `Sec-WebSocket-Key`.
pub const WEBSOCKET_GUID: &str = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

/// Strict default `Origin` allowlist for local dev servers and production NotepadXX origins.
pub const DEFAULT_ALLOWED_ORIGINS: &[&str] = &[
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
    "https://ohnotepadxx.alrashedi.cc",
    "https://ohnotepad.alrashedi.cc",
];

/// The 8 live browser whiteboard tools exposed across the loopback bridge.
pub const WHITEBOARD_BRIDGE_TOOLS: [&str; 8] = [
    "read_whiteboard",
    "insert_whiteboard_stencil",
    "mutate_whiteboard_elements",
    "control_whiteboard_viewport",
    "export_whiteboard",
    "render_diagram",
    "browse_whiteboard_marketplace",
    "install_whiteboard_library",
];

#[derive(Error, Debug)]
pub enum BridgeError {
    #[error("Bridge bind address must be strictly 127.0.0.1, got: {0}")]
    NonLoopbackAddress(String),

    #[error("Invalid bridge configuration: {0}")]
    InvalidConfig(String),

    #[error("OS CSPRNG entropy unavailable: {0}")]
    EntropyUnavailable(String),

    #[error("Forbidden WebSocket origin: {0}")]
    InvalidOrigin(String),

    #[error("Unauthorized bridge connection: {0}")]
    Unauthorized(String),

    #[error("Bad WebSocket upgrade handshake: {0}")]
    BadHandshake(String),

    #[error("WebSocket frame exceeded maximum size ({len} > {max} bytes)")]
    FrameTooLarge { len: usize, max: usize },

    #[error("WebSocket protocol violation: {0}")]
    Protocol(String),

    #[error("WebSocket connection closed (code: {0:?})")]
    Closed(Option<u16>),

    #[error("JSON-RPC error {code}: {message}")]
    Rpc { code: i64, message: String },

    #[error("I/O error: {0}")]
    Io(#[from] io::Error),
}

/// Configuration for [`LoopbackBridge`].
#[derive(Debug, Clone)]
pub struct BridgeConfig {
    pub bind_addr: SocketAddr,
    pub pairing_token: String,
    pub allowed_origins: Vec<String>,
    pub max_frame_bytes: usize,
    pub io_timeout: Option<Duration>,
}

impl BridgeConfig {
    /// Creates a new loopback bridge configuration bound strictly to `127.0.0.1:<port>`
    /// with a freshly generated 256-bit OS CSPRNG pairing token and default origin allowlist.
    pub fn new(port: u16) -> Result<Self, BridgeError> {
        let token = generate_pairing_token()?;
        Self::with_token(loopback_addr(port), token)
    }

    /// Creates a loopback bridge configuration on `127.0.0.1:<port>` with a validated
    /// 64-character ASCII hex pairing token normalized to lowercase.
    pub fn with_static_token(port: u16, raw_token: &str) -> Result<Self, BridgeError> {
        let normalized = validate_static_pairing_token(raw_token)?;
        Self::with_token(loopback_addr(port), normalized)
    }

    /// Creates a configuration from an explicit bind address and pairing token.
    /// Rejects any non-`127.0.0.1` address and empty tokens.
    pub fn with_token(bind_addr: SocketAddr, pairing_token: String) -> Result<Self, BridgeError> {
        let bind_addr = validate_loopback_addr(bind_addr)?;
        if pairing_token.is_empty() {
            return Err(BridgeError::InvalidConfig(
                "pairing_token must not be empty".to_string(),
            ));
        }
        Ok(Self {
            bind_addr,
            pairing_token,
            allowed_origins: DEFAULT_ALLOWED_ORIGINS
                .iter()
                .map(|s| (*s).to_string())
                .collect(),
            max_frame_bytes: DEFAULT_MAX_WS_FRAME_BYTES,
            io_timeout: Some(DEFAULT_BRIDGE_IO_TIMEOUT),
        })
    }

    /// Replaces the allowed `Origin` list after validating none are empty.
    pub fn with_allowed_origins<I, S>(mut self, origins: I) -> Result<Self, BridgeError>
    where
        I: IntoIterator<Item = S>,
        S: Into<String>,
    {
        let list: Vec<String> = origins.into_iter().map(Into::into).collect();
        if list.is_empty() || list.iter().any(|o| o.trim().is_empty()) {
            return Err(BridgeError::InvalidConfig(
                "allowed_origins must be non-empty and contain no blank entries".to_string(),
            ));
        }
        self.allowed_origins = list;
        Ok(self)
    }
}

/// Constructs a `SocketAddr` pinned to `127.0.0.1:<port>`.
pub fn loopback_addr(port: u16) -> SocketAddr {
    SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port)
}

/// Validates that `addr` uses strictly `127.0.0.1` (rejecting `0.0.0.0`, `::`, `::1`, LAN IPs, etc.).
pub fn validate_loopback_addr(addr: SocketAddr) -> Result<SocketAddr, BridgeError> {
    match addr.ip() {
        IpAddr::V4(ip) if ip == Ipv4Addr::LOCALHOST => Ok(addr),
        other => Err(BridgeError::NonLoopbackAddress(format!(
            "{other} (only 127.0.0.1 is permitted)"
        ))),
    }
}

/// Parses a `SocketAddr` literal (without DNS resolution) and enforces `127.0.0.1:<port>`.
pub fn parse_loopback_addr(raw: &str) -> Result<SocketAddr, BridgeError> {
    let parsed: SocketAddr = raw.trim().parse().map_err(|_| {
        BridgeError::NonLoopbackAddress(format!("invalid or non-IPv4 literal address '{raw}'"))
    })?;
    validate_loopback_addr(parsed)
}

/// Validates that a static pairing token is exactly 64 ASCII hex characters (256-bit)
/// and returns it normalized to lowercase.
pub fn validate_static_pairing_token(raw: &str) -> Result<String, BridgeError> {
    if raw.len() != 64 || !raw.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(BridgeError::InvalidConfig(
            "pairing token must be exactly 64 ASCII hex characters".to_string(),
        ));
    }
    Ok(raw.to_ascii_lowercase())
}

/// Generates a 256-bit (32-byte) CSPRNG pairing token encoded as 64 lowercase hex chars.
pub fn generate_pairing_token() -> Result<String, BridgeError> {
    let mut bytes = [0u8; 32];
    fill_os_random(&mut bytes)?;
    let mut hex = String::with_capacity(64);
    for byte in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{byte:02x}");
    }
    Ok(hex)
}

#[cfg(unix)]
fn fill_os_random(buf: &mut [u8]) -> Result<(), BridgeError> {
    let mut file = std::fs::File::open("/dev/urandom").map_err(|err| {
        BridgeError::EntropyUnavailable(format!("failed to open /dev/urandom: {err}"))
    })?;
    file.read_exact(buf).map_err(|err| {
        BridgeError::EntropyUnavailable(format!("failed to read /dev/urandom: {err}"))
    })?;
    Ok(())
}

#[cfg(windows)]
fn fill_os_random(buf: &mut [u8]) -> Result<(), BridgeError> {
    const BCRYPT_USE_SYSTEM_PREFERRED_RNG: u32 = 0x0000_0002;

    #[link(name = "bcrypt")]
    extern "system" {
        fn BCryptGenRandom(
            h_algorithm: *mut std::ffi::c_void,
            pb_buffer: *mut u8,
            cb_buffer: u32,
            dw_flags: u32,
        ) -> i32;
    }

    let len = u32::try_from(buf.len()).map_err(|_| {
        BridgeError::EntropyUnavailable("requested random buffer exceeds u32::MAX".to_string())
    })?;
    // SAFETY: `buf.as_mut_ptr()` points to `len` writable bytes, and `h_algorithm` must be null
    // when `BCRYPT_USE_SYSTEM_PREFERRED_RNG` is specified.
    let status = unsafe {
        BCryptGenRandom(
            std::ptr::null_mut(),
            buf.as_mut_ptr(),
            len,
            BCRYPT_USE_SYSTEM_PREFERRED_RNG,
        )
    };
    if status < 0 {
        return Err(BridgeError::EntropyUnavailable(format!(
            "BCryptGenRandom failed with NTSTATUS {status:#x}"
        )));
    }
    Ok(())
}

#[cfg(not(any(unix, windows)))]
fn fill_os_random(_buf: &mut [u8]) -> Result<(), BridgeError> {
    Err(BridgeError::EntropyUnavailable(
        "no OS CSPRNG backend implemented for this target platform".to_string(),
    ))
}

/// Constant-time byte-slice comparison using `std::hint::black_box` to avoid early-exit leaks.
pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    let max_len = a.len().max(b.len());
    let mut diff = a.len() ^ b.len();
    for i in 0..max_len {
        let lhs = a.get(i).copied().unwrap_or(0);
        let rhs = b.get(i).copied().unwrap_or(0);
        diff |= usize::from(lhs ^ rhs);
    }
    std::hint::black_box(diff) == 0
}

/// Constant-time pairing token comparison (rejects empty tokens).
pub fn verify_pairing_token(expected: &str, candidate: &str) -> bool {
    if expected.is_empty() || candidate.is_empty() {
        return false;
    }
    constant_time_eq(expected.as_bytes(), candidate.as_bytes())
}

/// Validates an HTTP `Origin` header against the configured allowlist.
pub fn is_allowed_origin(origin: &str, allowlist: &[String]) -> bool {
    let trimmed = origin.trim();
    if trimmed.is_empty() || trimmed.bytes().any(|b| b.is_ascii_control() || b == b' ') {
        return false;
    }
    allowlist
        .iter()
        .any(|allowed| trimmed.eq_ignore_ascii_case(allowed.as_str()))
}

/// Pure-Rust SHA-1 digest (RFC 3174 / FIPS 180-4) used exclusively for RFC 6455 `Sec-WebSocket-Accept`.
pub fn sha1_digest(input: &[u8]) -> [u8; 20] {
    let mut h0: u32 = 0x6745_2301;
    let mut h1: u32 = 0xEFCD_AB89;
    let mut h2: u32 = 0x98BA_DCFE;
    let mut h3: u32 = 0x1032_5476;
    let mut h4: u32 = 0xC3D2_E1F0;

    let bit_len = (input.len() as u64).wrapping_mul(8);
    let mut padded = Vec::with_capacity(input.len() + 72);
    padded.extend_from_slice(input);
    padded.push(0x80);
    while padded.len() % 64 != 56 {
        padded.push(0);
    }
    padded.extend_from_slice(&bit_len.to_be_bytes());

    let (chunks, _) = padded.as_chunks::<64>();
    for chunk in chunks {
        let mut w = [0u32; 80];
        for (i, word_bytes) in chunk.as_chunks::<4>().0.iter().enumerate() {
            w[i] = u32::from_be_bytes(*word_bytes);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }

        let mut a = h0;
        let mut b = h1;
        let mut c = h2;
        let mut d = h3;
        let mut e = h4;

        for (i, &wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | ((!b) & d), 0x5A82_7999),
                20..=39 => (b ^ c ^ d, 0x6ED9_EBA1),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1B_BCDC),
                _ => (b ^ c ^ d, 0xCA62_C1D6),
            };
            let temp = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(wi);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = temp;
        }

        h0 = h0.wrapping_add(a);
        h1 = h1.wrapping_add(b);
        h2 = h2.wrapping_add(c);
        h3 = h3.wrapping_add(d);
        h4 = h4.wrapping_add(e);
    }

    let mut out = [0u8; 20];
    out[0..4].copy_from_slice(&h0.to_be_bytes());
    out[4..8].copy_from_slice(&h1.to_be_bytes());
    out[8..12].copy_from_slice(&h2.to_be_bytes());
    out[12..16].copy_from_slice(&h3.to_be_bytes());
    out[16..20].copy_from_slice(&h4.to_be_bytes());
    out
}

/// Pure-Rust standard Base64 encoder (RFC 4648).
pub fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = u32::from(chunk[0]);
        let b1 = u32::from(*chunk.get(1).unwrap_or(&0));
        let b2 = u32::from(*chunk.get(2).unwrap_or(&0));
        let triple = (b0 << 16) | (b1 << 8) | b2;

        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

/// Pure-Rust standard Base64 decoder (RFC 4648), used to validate 16-byte `Sec-WebSocket-Key`.
pub fn base64_decode(input: &str) -> Result<Vec<u8>, BridgeError> {
    let trimmed = input.trim();
    if trimmed.is_empty() || !trimmed.len().is_multiple_of(4) {
        return Err(BridgeError::BadHandshake(
            "invalid Base64 length in Sec-WebSocket-Key".to_string(),
        ));
    }

    let bytes = trimmed.as_bytes();
    let mut out = Vec::with_capacity((bytes.len() / 4) * 3);
    let num_chunks = bytes.len() / 4;

    for (idx, chunk) in bytes.as_chunks::<4>().0.iter().enumerate() {
        let is_last = idx + 1 == num_chunks;
        let v0 = decode_b64_char(chunk[0])?;
        let v1 = decode_b64_char(chunk[1])?;
        let pad2 = chunk[2] == b'=';
        let pad3 = chunk[3] == b'=';

        if (pad2 && !pad3) || ((pad2 || pad3) && !is_last) {
            return Err(BridgeError::BadHandshake(
                "malformed Base64 padding".to_string(),
            ));
        }

        let v2 = if pad2 { 0 } else { decode_b64_char(chunk[2])? };
        let v3 = if pad3 { 0 } else { decode_b64_char(chunk[3])? };
        let triple =
            (u32::from(v0) << 18) | (u32::from(v1) << 12) | (u32::from(v2) << 6) | u32::from(v3);

        out.push(((triple >> 16) & 0xFF) as u8);
        if !pad2 {
            out.push(((triple >> 8) & 0xFF) as u8);
        }
        if !pad3 {
            out.push((triple & 0xFF) as u8);
        }
    }

    Ok(out)
}

fn decode_b64_char(c: u8) -> Result<u8, BridgeError> {
    match c {
        b'A'..=b'Z' => Ok(c - b'A'),
        b'a'..=b'z' => Ok(c - b'a' + 26),
        b'0'..=b'9' => Ok(c - b'0' + 52),
        b'+' => Ok(62),
        b'/' => Ok(63),
        _ => Err(BridgeError::BadHandshake(
            "invalid Base64 character".to_string(),
        )),
    }
}

/// Computes RFC 6455 `Sec-WebSocket-Accept` from a client's `Sec-WebSocket-Key`.
pub fn compute_websocket_accept(sec_websocket_key: &str) -> String {
    let mut combined = String::with_capacity(sec_websocket_key.trim().len() + WEBSOCKET_GUID.len());
    combined.push_str(sec_websocket_key.trim());
    combined.push_str(WEBSOCKET_GUID);
    let digest = sha1_digest(combined.as_bytes());
    base64_encode(&digest)
}

/// WebSocket frame opcodes defined in RFC 6455 Section 5.2.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum WsOpcode {
    Continuation = 0x0,
    Text = 0x1,
    Binary = 0x2,
    Close = 0x8,
    Ping = 0x9,
    Pong = 0xA,
}

impl WsOpcode {
    fn from_u8(raw: u8) -> Result<Self, BridgeError> {
        match raw {
            0x0 => Ok(Self::Continuation),
            0x1 => Ok(Self::Text),
            0x2 => Ok(Self::Binary),
            0x8 => Ok(Self::Close),
            0x9 => Ok(Self::Ping),
            0xA => Ok(Self::Pong),
            other => Err(BridgeError::Protocol(format!(
                "unsupported WebSocket opcode 0x{other:02x}"
            ))),
        }
    }

    fn is_control(self) -> bool {
        matches!(self, Self::Close | Self::Ping | Self::Pong)
    }
}

/// Decoded RFC 6455 WebSocket frame.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WsFrame {
    pub fin: bool,
    pub opcode: WsOpcode,
    pub masked: bool,
    pub payload: Vec<u8>,
}

/// Reads a single RFC 6455 WebSocket frame (supporting both masked and unmasked frames),
/// bounded by `max_payload_bytes`.
pub fn read_ws_frame<R: Read>(
    reader: &mut R,
    max_payload_bytes: usize,
) -> Result<WsFrame, BridgeError> {
    let mut hdr = [0u8; 2];
    reader.read_exact(&mut hdr)?;

    let fin = (hdr[0] & 0x80) != 0;
    let rsv = hdr[0] & 0x70;
    if rsv != 0 {
        return Err(BridgeError::Protocol(format!(
            "non-zero WebSocket RSV bits: 0x{rsv:02x}"
        )));
    }
    let opcode = WsOpcode::from_u8(hdr[0] & 0x0F)?;
    let masked = (hdr[1] & 0x80) != 0;
    let len_code = hdr[1] & 0x7F;

    if opcode.is_control() && !fin {
        return Err(BridgeError::Protocol(
            "control frame must not be fragmented".to_string(),
        ));
    }

    let payload_len: usize = match len_code {
        0..=125 => usize::from(len_code),
        126 => {
            if opcode.is_control() {
                return Err(BridgeError::Protocol(
                    "control frame payload exceeds 125 bytes".to_string(),
                ));
            }
            let mut ext = [0u8; 2];
            reader.read_exact(&mut ext)?;
            usize::from(u16::from_be_bytes(ext))
        }
        127 => {
            if opcode.is_control() {
                return Err(BridgeError::Protocol(
                    "control frame payload exceeds 125 bytes".to_string(),
                ));
            }
            let mut ext = [0u8; 8];
            reader.read_exact(&mut ext)?;
            let len64 = u64::from_be_bytes(ext);
            if (len64 >> 63) != 0 {
                return Err(BridgeError::Protocol(
                    "64-bit WebSocket payload length has MSB set".to_string(),
                ));
            }
            usize::try_from(len64).map_err(|_| BridgeError::FrameTooLarge {
                len: usize::MAX,
                max: max_payload_bytes,
            })?
        }
        _ => unreachable!("7-bit length masked to 0..=127"),
    };

    if payload_len > max_payload_bytes {
        return Err(BridgeError::FrameTooLarge {
            len: payload_len,
            max: max_payload_bytes,
        });
    }

    let mask_key = if masked {
        let mut key = [0u8; 4];
        reader.read_exact(&mut key)?;
        Some(key)
    } else {
        None
    };

    let mut payload = vec![0u8; payload_len];
    reader.read_exact(&mut payload)?;
    if let Some(key) = mask_key {
        apply_ws_mask(&mut payload, key);
    }

    Ok(WsFrame {
        fin,
        opcode,
        masked,
        payload,
    })
}

/// Writes a single RFC 6455 WebSocket frame (`FIN = 1`).
/// Pass `mask = None` for server-to-client frames or `mask = Some(key)` for client-masked frames.
pub fn write_ws_frame<W: Write>(
    writer: &mut W,
    opcode: WsOpcode,
    payload: &[u8],
    mask: Option<[u8; 4]>,
) -> Result<(), BridgeError> {
    if opcode.is_control() && payload.len() > 125 {
        return Err(BridgeError::Protocol(
            "control frame payload cannot exceed 125 bytes".to_string(),
        ));
    }

    let first_byte = 0x80 | (opcode as u8);
    let mask_bit = if mask.is_some() { 0x80 } else { 0x00 };

    if payload.len() <= 125 {
        writer.write_all(&[first_byte, mask_bit | (payload.len() as u8)])?;
    } else if let Ok(len16) = u16::try_from(payload.len()) {
        writer.write_all(&[first_byte, mask_bit | 126])?;
        writer.write_all(&len16.to_be_bytes())?;
    } else {
        let len64 = payload.len() as u64;
        writer.write_all(&[first_byte, mask_bit | 127])?;
        writer.write_all(&len64.to_be_bytes())?;
    }

    if let Some(key) = mask {
        writer.write_all(&key)?;
        let mut masked_payload = payload.to_vec();
        apply_ws_mask(&mut masked_payload, key);
        writer.write_all(&masked_payload)?;
    } else {
        writer.write_all(payload)?;
    }
    writer.flush()?;
    Ok(())
}

fn apply_ws_mask(payload: &mut [u8], key: [u8; 4]) {
    for (idx, byte) in payload.iter_mut().enumerate() {
        *byte ^= key[idx % 4];
    }
}

/// Authenticated WebSocket stream wrapper supporting text messages, Ping/Pong, and Close.
pub struct WsConnection<S: Read + Write> {
    stream: S,
    max_frame_bytes: usize,
    require_client_mask: bool,
    closed: bool,
}

impl<S: Read + Write> WsConnection<S> {
    /// Wraps an already-upgraded stream. Server connections set `require_client_mask = true`
    /// per RFC 6455 Section 5.1; tests/clients may configure as needed.
    pub fn new(stream: S, max_frame_bytes: usize, require_client_mask: bool) -> Self {
        Self {
            stream,
            max_frame_bytes,
            require_client_mask,
            closed: false,
        }
    }

    pub fn into_inner(self) -> S {
        self.stream
    }

    pub fn stream_mut(&mut self) -> &mut S {
        &mut self.stream
    }

    pub fn is_closed(&self) -> bool {
        self.closed
    }

    /// Reads the next complete UTF-8 text message, transparently handling fragmentation and Ping/Pong.
    pub fn read_text_message(&mut self) -> Result<String, BridgeError> {
        let mut assembled: Vec<u8> = Vec::new();
        let mut in_text_fragment = false;

        loop {
            let frame = read_ws_frame(&mut self.stream, self.max_frame_bytes)?;
            if self.require_client_mask && !frame.masked {
                return Err(BridgeError::Protocol(
                    "client WebSocket frames must be masked per RFC 6455".to_string(),
                ));
            }

            match frame.opcode {
                WsOpcode::Ping => {
                    let reply_mask = if self.require_client_mask {
                        None
                    } else {
                        Some([0x12, 0x34, 0x56, 0x78])
                    };
                    write_ws_frame(&mut self.stream, WsOpcode::Pong, &frame.payload, reply_mask)?;
                }
                WsOpcode::Pong => {}
                WsOpcode::Close => {
                    let code = if frame.payload.len() >= 2 {
                        Some(u16::from_be_bytes([frame.payload[0], frame.payload[1]]))
                    } else {
                        None
                    };
                    if !self.closed {
                        self.closed = true;
                        let reply_mask = if self.require_client_mask {
                            None
                        } else {
                            Some([0x12, 0x34, 0x56, 0x78])
                        };
                        let close_payload =
                            code.map(|c| c.to_be_bytes().to_vec()).unwrap_or_default();
                        let _ = write_ws_frame(
                            &mut self.stream,
                            WsOpcode::Close,
                            &close_payload,
                            reply_mask,
                        );
                    }
                    return Err(BridgeError::Closed(code));
                }
                WsOpcode::Binary => {
                    return Err(BridgeError::Protocol(
                        "binary WebSocket frames are not supported for JSON-RPC".to_string(),
                    ));
                }
                WsOpcode::Text => {
                    if in_text_fragment {
                        return Err(BridgeError::Protocol(
                            "unexpected new Text frame before fragmented message completed"
                                .to_string(),
                        ));
                    }
                    if frame.fin {
                        return String::from_utf8(frame.payload).map_err(|err| {
                            BridgeError::Protocol(format!("invalid UTF-8 text frame: {err}"))
                        });
                    }
                    in_text_fragment = true;
                    assembled = frame.payload;
                }
                WsOpcode::Continuation => {
                    if !in_text_fragment {
                        return Err(BridgeError::Protocol(
                            "unexpected Continuation frame without initial Text frame".to_string(),
                        ));
                    }
                    let sum = assembled.len().saturating_add(frame.payload.len());
                    if sum > self.max_frame_bytes {
                        return Err(BridgeError::FrameTooLarge {
                            len: sum,
                            max: self.max_frame_bytes,
                        });
                    }
                    assembled.extend_from_slice(&frame.payload);
                    if frame.fin {
                        return String::from_utf8(assembled).map_err(|err| {
                            BridgeError::Protocol(format!(
                                "invalid UTF-8 in fragmented text message: {err}"
                            ))
                        });
                    }
                }
            }
        }
    }

    /// Sends an unmasked server-to-client UTF-8 text frame.
    pub fn send_text(&mut self, text: &str) -> Result<(), BridgeError> {
        write_ws_frame(&mut self.stream, WsOpcode::Text, text.as_bytes(), None)
    }

    /// Sends a client-masked UTF-8 text frame with the given 4-byte masking key.
    pub fn send_masked_text(&mut self, text: &str, mask: [u8; 4]) -> Result<(), BridgeError> {
        write_ws_frame(
            &mut self.stream,
            WsOpcode::Text,
            text.as_bytes(),
            Some(mask),
        )
    }

    /// Serializes `value` as compact JSON and sends it as a WebSocket text frame.
    pub fn send_json<T: Serialize>(&mut self, value: &T) -> Result<(), BridgeError> {
        let json_text = serde_json::to_string(value)
            .map_err(|err| BridgeError::Protocol(format!("JSON serialization error: {err}")))?;
        self.send_text(&json_text)
    }

    /// Sends a WebSocket Close frame cleanly.
    pub fn close(&mut self, code: u16, reason: &str) -> Result<(), BridgeError> {
        if self.closed {
            return Ok(());
        }
        self.closed = true;
        let mut payload = Vec::with_capacity(2 + reason.len().min(123));
        payload.extend_from_slice(&code.to_be_bytes());
        let max_reason = 123;
        let mut end = reason.len().min(max_reason);
        while end > 0 && !reason.is_char_boundary(end) {
            end -= 1;
        }
        payload.extend_from_slice(&reason.as_bytes()[..end]);
        write_ws_frame(&mut self.stream, WsOpcode::Close, &payload, None)
    }
}

/// Performs the server-side HTTP/1.1 WebSocket upgrade handshake with strict Origin and Token checks.
pub fn accept_websocket_upgrade<S: Read + Write>(
    stream: S,
    config: &BridgeConfig,
) -> Result<WsConnection<S>, BridgeError> {
    accept_websocket_upgrade_with_deadline(stream, config, DEFAULT_HANDSHAKE_DEADLINE)
}

/// Performs the server-side HTTP/1.1 WebSocket upgrade handshake enforcing a total wall-clock
/// `handshake_deadline` against Slowloris trickle connections.
pub fn accept_websocket_upgrade_with_deadline<S: Read + Write>(
    mut stream: S,
    config: &BridgeConfig,
    handshake_deadline: Duration,
) -> Result<WsConnection<S>, BridgeError> {
    let request = match read_http_upgrade_request_with_deadline(
        &mut stream,
        MAX_HTTP_HEADER_BYTES,
        handshake_deadline,
    ) {
        Ok(req) => req,
        Err(err) => {
            let (status, reason) = if matches!(&err, BridgeError::BadHandshake(m) if m.contains("timed out"))
            {
                (408, "Request Timeout")
            } else {
                (400, "Bad Request")
            };
            let _ = write_http_error(&mut stream, status, reason, &err.to_string());
            return Err(err);
        }
    };

    // 1. Strict Origin allowlist check -> HTTP 403 on missing/invalid/duplicate Origin.
    if request.duplicate_origin {
        let _ = write_http_error(&mut stream, 403, "Forbidden", "Duplicate Origin header");
        return Err(BridgeError::InvalidOrigin(
            "duplicate Origin header".to_string(),
        ));
    }
    let Some(origin) = request.header("origin") else {
        let _ = write_http_error(&mut stream, 403, "Forbidden", "Missing Origin header");
        return Err(BridgeError::InvalidOrigin(
            "missing Origin header".to_string(),
        ));
    };
    if !is_allowed_origin(origin, &config.allowed_origins) {
        let _ = write_http_error(
            &mut stream,
            403,
            "Forbidden",
            "Origin not on loopback bridge allowlist",
        );
        return Err(BridgeError::InvalidOrigin(origin.to_string()));
    }

    if request.duplicate_host {
        let _ = write_http_error(&mut stream, 403, "Forbidden", "Duplicate Host header");
        return Err(BridgeError::BadHandshake(
            "duplicate Host header".to_string(),
        ));
    }

    if request.duplicate_auth {
        let _ = write_http_unauthorized(&mut stream, "Duplicate authentication header");
        return Err(BridgeError::Unauthorized(
            "duplicate authentication header".to_string(),
        ));
    }

    // 2. Constant-time token check (?token=..., Authorization: Bearer ..., or X-MCP-Token) -> HTTP 401.
    if let Err(err) = authenticate_request(&request, &config.pairing_token) {
        let _ = write_http_unauthorized(&mut stream, &err.to_string());
        return Err(err);
    }

    // 3. Method, path, framing/smuggling headers, Host, and RFC 6455 Upgrade headers.
    if let Some(reason) = request.smuggling_error.as_deref() {
        let _ = write_http_error(&mut stream, 400, "Bad Request", reason);
        return Err(BridgeError::BadHandshake(reason.to_string()));
    }
    if request.method != "GET" {
        let _ = write_http_error(
            &mut stream,
            405,
            "Method Not Allowed",
            "Only GET is supported for WebSocket upgrade",
        );
        return Err(BridgeError::BadHandshake(format!(
            "unsupported method '{}'",
            request.method
        )));
    }

    if request.path != "/ws" && request.path != "/" {
        let _ = write_http_error(&mut stream, 404, "Not Found", "Unknown bridge endpoint");
        return Err(BridgeError::BadHandshake(format!(
            "unknown endpoint '{}'",
            request.path
        )));
    }

    let Some(host) = request.header("host") else {
        let _ = write_http_error(&mut stream, 400, "Bad Request", "Missing Host header");
        return Err(BridgeError::BadHandshake("missing Host header".to_string()));
    };
    if !is_allowed_loopback_host(host) {
        let _ = write_http_error(
            &mut stream,
            403,
            "Forbidden",
            "Host header must target 127.0.0.1 or localhost",
        );
        return Err(BridgeError::BadHandshake(format!(
            "invalid Host header '{host}'"
        )));
    }

    let upgrade = request.header("upgrade").unwrap_or("");
    if !upgrade.eq_ignore_ascii_case("websocket") {
        let _ = write_http_error(
            &mut stream,
            400,
            "Bad Request",
            "Missing or invalid Upgrade: websocket header",
        );
        return Err(BridgeError::BadHandshake(
            "missing Upgrade: websocket".to_string(),
        ));
    }

    let connection = request.header("connection").unwrap_or("");
    let has_upgrade_token = connection
        .split(',')
        .any(|tok| tok.trim().eq_ignore_ascii_case("upgrade"));
    if !has_upgrade_token {
        let _ = write_http_error(
            &mut stream,
            400,
            "Bad Request",
            "Missing Connection: Upgrade header",
        );
        return Err(BridgeError::BadHandshake(
            "missing Connection: Upgrade".to_string(),
        ));
    }

    let version = request.header("sec-websocket-version").unwrap_or("");
    if version.trim() != "13" {
        let _ = stream.write_all(
            b"HTTP/1.1 426 Upgrade Required\r\nSec-WebSocket-Version: 13\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
        );
        let _ = stream.flush();
        return Err(BridgeError::BadHandshake(format!(
            "unsupported Sec-WebSocket-Version '{version}'"
        )));
    }

    let Some(ws_key) = request.header("sec-websocket-key") else {
        let _ = write_http_error(
            &mut stream,
            400,
            "Bad Request",
            "Missing Sec-WebSocket-Key header",
        );
        return Err(BridgeError::BadHandshake(
            "missing Sec-WebSocket-Key".to_string(),
        ));
    };
    let decoded_key = match base64_decode(ws_key) {
        Ok(k) if k.len() == 16 => k,
        Ok(k) => {
            let _ = write_http_error(
                &mut stream,
                400,
                "Bad Request",
                "Sec-WebSocket-Key must decode to 16 bytes",
            );
            return Err(BridgeError::BadHandshake(format!(
                "Sec-WebSocket-Key decoded to {} bytes instead of 16",
                k.len()
            )));
        }
        Err(err) => {
            let _ = write_http_error(&mut stream, 400, "Bad Request", &err.to_string());
            return Err(err);
        }
    };
    let _ = decoded_key;

    let accept = compute_websocket_accept(ws_key);
    let response = format!(
        "HTTP/1.1 101 Switching Protocols\r\n\
         Upgrade: websocket\r\n\
         Connection: Upgrade\r\n\
         Sec-WebSocket-Accept: {accept}\r\n\
         Cache-Control: no-store\r\n\r\n"
    );
    stream.write_all(response.as_bytes())?;
    stream.flush()?;

    Ok(WsConnection::new(stream, config.max_frame_bytes, true))
}

struct HttpUpgradeRequest {
    method: String,
    path: String,
    query: Option<String>,
    headers: HashMap<String, String>,
    duplicate_origin: bool,
    duplicate_host: bool,
    duplicate_auth: bool,
    smuggling_error: Option<String>,
}

impl HttpUpgradeRequest {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .get(&name.to_ascii_lowercase())
            .map(String::as_str)
    }
}

fn read_http_upgrade_request_with_deadline<R: Read>(
    reader: &mut R,
    max_bytes: usize,
    deadline: Duration,
) -> Result<HttpUpgradeRequest, BridgeError> {
    let start = Instant::now();
    let mut raw = Vec::new();
    let mut byte = [0u8; 1];

    loop {
        if start.elapsed() >= deadline {
            return Err(BridgeError::BadHandshake(
                "HTTP upgrade handshake timed out".to_string(),
            ));
        }
        match reader.read(&mut byte) {
            Ok(0) => {
                return Err(BridgeError::BadHandshake(
                    "unexpected EOF reading HTTP upgrade request".to_string(),
                ));
            }
            Ok(_) => {
                raw.push(byte[0]);
                if raw.len() > max_bytes {
                    return Err(BridgeError::BadHandshake(format!(
                        "HTTP upgrade header exceeded {max_bytes} bytes"
                    )));
                }
                if raw.ends_with(b"\r\n\r\n") || raw.ends_with(b"\n\n") {
                    break;
                }
            }
            Err(err)
                if matches!(
                    err.kind(),
                    io::ErrorKind::WouldBlock
                        | io::ErrorKind::TimedOut
                        | io::ErrorKind::Interrupted
                ) =>
            {
                if start.elapsed() >= deadline {
                    return Err(BridgeError::BadHandshake(
                        "HTTP upgrade handshake timed out".to_string(),
                    ));
                }
                continue;
            }
            Err(err) => return Err(BridgeError::Io(err)),
        }
    }

    let text = std::str::from_utf8(&raw).map_err(|_| {
        BridgeError::BadHandshake("HTTP upgrade header must be valid UTF-8".to_string())
    })?;
    let mut lines = text.lines();
    let request_line = lines
        .next()
        .ok_or_else(|| BridgeError::BadHandshake("missing HTTP request line".to_string()))?;

    let mut parts = request_line.split_whitespace();
    let method = parts
        .next()
        .ok_or_else(|| BridgeError::BadHandshake("missing HTTP method".to_string()))?
        .to_string();
    let target = parts
        .next()
        .ok_or_else(|| BridgeError::BadHandshake("missing HTTP request target".to_string()))?;
    let version = parts
        .next()
        .ok_or_else(|| BridgeError::BadHandshake("missing HTTP version".to_string()))?;
    if parts.next().is_some() {
        return Err(BridgeError::BadHandshake(
            "malformed HTTP request line".to_string(),
        ));
    }
    if version != "HTTP/1.1" {
        return Err(BridgeError::BadHandshake(format!(
            "HTTP/1.1 required, got '{version}'"
        )));
    }

    let (path, query) = match target.split_once('?') {
        Some((p, q)) => (p.to_string(), Some(q.to_string())),
        None => (target.to_string(), None),
    };

    let mut headers = HashMap::new();
    let mut duplicate_origin = false;
    let mut duplicate_host = false;
    let mut duplicate_auth = false;
    let mut smuggling_error: Option<String> = None;
    for line in lines {
        let trimmed = line.trim_end_matches('\r');
        if trimmed.is_empty() {
            break;
        }
        let Some((name, value)) = trimmed.split_once(':') else {
            return Err(BridgeError::BadHandshake(format!(
                "malformed HTTP header line '{trimmed}'"
            )));
        };
        if name.is_empty() || name.bytes().any(|b| !b.is_ascii_graphic() || b == b':') {
            return Err(BridgeError::BadHandshake(
                "invalid HTTP header field name".to_string(),
            ));
        }
        let key = name.to_ascii_lowercase();
        if value.bytes().any(|b| (b < 0x20 && b != b'\t') || b == 0x7f) {
            return Err(BridgeError::BadHandshake(
                "invalid control character in HTTP header value".to_string(),
            ));
        }
        let val = value.trim().to_string();
        let already_present = headers.contains_key(&key);
        match key.as_str() {
            "origin" if already_present => duplicate_origin = true,
            "host" if already_present => duplicate_host = true,
            "authorization" | "x-mcp-token" if already_present => duplicate_auth = true,
            "upgrade"
            | "connection"
            | "sec-websocket-key"
            | "sec-websocket-version"
            | "content-length"
            | "transfer-encoding"
                if already_present =>
            {
                if smuggling_error.is_none() {
                    smuggling_error = Some(format!("Duplicate {name} header"));
                }
            }
            "transfer-encoding" => {
                if smuggling_error.is_none() {
                    smuggling_error = Some(
                        "Transfer-Encoding is not allowed on WebSocket GET upgrade".to_string(),
                    );
                }
            }
            "content-length" => {
                let valid_zero = val.parse::<u64>().is_ok_and(|n| n == 0);
                if !valid_zero && smuggling_error.is_none() {
                    smuggling_error = Some(
                        "Non-zero Content-Length is not allowed on WebSocket GET upgrade"
                            .to_string(),
                    );
                }
            }
            _ => {}
        }
        headers.insert(key, val);
    }

    Ok(HttpUpgradeRequest {
        method,
        path,
        query,
        headers,
        duplicate_origin,
        duplicate_host,
        duplicate_auth,
        smuggling_error,
    })
}

fn authenticate_request(
    request: &HttpUpgradeRequest,
    expected_token: &str,
) -> Result<(), BridgeError> {
    let mut candidates: Vec<String> = Vec::new();

    if let Some(query) = request.query.as_deref() {
        if let Some(tok) = extract_query_token(query)? {
            candidates.push(tok);
        }
    }

    if let Some(auth) = request.header("authorization") {
        let Some(tok) = parse_bearer_header(auth) else {
            return Err(BridgeError::Unauthorized(
                "Authorization header must use Bearer scheme".to_string(),
            ));
        };
        candidates.push(tok.to_string());
    }

    if let Some(mcp_tok) = request.header("x-mcp-token") {
        candidates.push(mcp_tok.trim().to_string());
    }

    if candidates.is_empty() {
        return Err(BridgeError::Unauthorized(
            "missing pairing token (?token=, Authorization: Bearer, or X-MCP-Token)".to_string(),
        ));
    }

    for candidate in &candidates {
        if !verify_pairing_token(expected_token, candidate) {
            return Err(BridgeError::Unauthorized(
                "invalid pairing token".to_string(),
            ));
        }
    }

    Ok(())
}

fn extract_query_token(query: &str) -> Result<Option<String>, BridgeError> {
    let mut found: Option<String> = None;
    for pair in query.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (raw_key, raw_val) = pair.split_once('=').unwrap_or((pair, ""));
        if raw_key == "token" {
            let decoded = percent_decode(raw_val).map_err(|err| {
                BridgeError::Unauthorized(format!("malformed token query parameter: {err}"))
            })?;
            if found.is_some() {
                return Err(BridgeError::Unauthorized(
                    "duplicate token query parameter".to_string(),
                ));
            }
            found = Some(decoded);
        }
    }
    Ok(found)
}

fn parse_bearer_header(header: &str) -> Option<&str> {
    let trimmed = header.trim();
    if trimmed.len() < 7 {
        return None;
    }
    let (scheme, rest) = trimmed.split_at(6);
    if !scheme.eq_ignore_ascii_case("bearer") {
        return None;
    }
    if !rest.starts_with(' ') {
        return None;
    }
    let token = rest.trim();
    if token.is_empty() {
        None
    } else {
        Some(token)
    }
}

fn percent_decode(raw: &str) -> Result<String, &'static str> {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return Err("truncated percent escape");
            }
            let hi = hex_nibble(bytes[i + 1]).ok_or("invalid hex in percent escape")?;
            let lo = hex_nibble(bytes[i + 2]).ok_or("invalid hex in percent escape")?;
            out.push((hi << 4) | lo);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| "non-UTF-8 percent escape")
}

fn hex_nibble(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn is_allowed_loopback_host(host_header: &str) -> bool {
    let trimmed = host_header.trim();
    let host_only = match trimmed.rsplit_once(':') {
        Some((h, port)) => {
            if port.is_empty()
                || !port.bytes().all(|b| b.is_ascii_digit())
                || !port.parse::<u16>().is_ok_and(|p| p > 0)
            {
                return false;
            }
            h
        }
        None => trimmed,
    };
    host_only == "127.0.0.1" || host_only.eq_ignore_ascii_case("localhost")
}

fn write_http_error<W: Write>(
    writer: &mut W,
    status: u16,
    reason: &str,
    body: &str,
) -> io::Result<()> {
    let resp = format!(
        "HTTP/1.1 {status} {reason}\r\n\
         Content-Type: text/plain; charset=utf-8\r\n\
         Content-Length: {}\r\n\
         Connection: close\r\n\
         Cache-Control: no-store\r\n\r\n\
         {body}",
        body.len()
    );
    writer.write_all(resp.as_bytes())?;
    writer.flush()
}

fn write_http_unauthorized<W: Write>(writer: &mut W, body: &str) -> io::Result<()> {
    let resp = format!(
        "HTTP/1.1 401 Unauthorized\r\n\
         WWW-Authenticate: Bearer realm=\"notepadxx-mcp\"\r\n\
         Content-Type: text/plain; charset=utf-8\r\n\
         Content-Length: {}\r\n\
         Connection: close\r\n\
         Cache-Control: no-store\r\n\r\n\
         {body}",
        body.len()
    );
    writer.write_all(resp.as_bytes())?;
    writer.flush()
}

/// Returns `true` if `method` is one of the 8 live whiteboard bridge tools.
pub fn is_whiteboard_bridge_tool(method: &str) -> bool {
    WHITEBOARD_BRIDGE_TOOLS.contains(&method)
}

/// Returns MCP tool descriptors (`name`, `description`, `inputSchema`) for all 8 live whiteboard tools.
pub fn whiteboard_tool_definitions() -> Vec<Value> {
    vec![
        json!({
            "name": "read_whiteboard",
            "description": "Read the live browser Excalidraw whiteboard scene elements, selection, viewport, and appState summary.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "includeFiles": { "type": "boolean" },
                    "includeAppState": { "type": "boolean" },
                    "selectedOnly": { "type": "boolean" }
                }
            }
        }),
        json!({
            "name": "insert_whiteboard_stencil",
            "description": "Insert a curated stencil or library item into the live whiteboard at optional coordinates.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "stencilId": { "type": "string" },
                    "x": { "type": "number" },
                    "y": { "type": "number" },
                    "scale": { "type": "number" },
                    "groupIds": { "type": "array", "items": { "type": "string" } },
                    "label": { "type": "string" }
                },
                "required": ["stencilId"]
            }
        }),
        json!({
            "name": "mutate_whiteboard_elements",
            "description": "Atomically create, update, delete, or group elements on the live whiteboard.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "operations": { "type": "array", "items": { "type": "object" } },
                    "expectedVersion": { "type": "number" },
                    "replace": { "type": "boolean" }
                },
                "required": ["operations"]
            }
        }),
        json!({
            "name": "control_whiteboard_viewport",
            "description": "Control the live whiteboard viewport (pan, zoom, or scroll-to-content).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "action": { "type": "string", "enum": ["pan", "zoom", "scroll_to_content", "scrollToContent", "reset"] },
                    "zoom": { "type": "number" },
                    "scrollX": { "type": "number" },
                    "scrollY": { "type": "number" },
                    "scrollToContent": { "type": "boolean" },
                    "elementIds": { "type": "array", "items": { "type": "string" } }
                }
            }
        }),
        json!({
            "name": "export_whiteboard",
            "description": "Export the live whiteboard scene as PNG, SVG, JSON, or .excalidraw.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "format": { "type": "string", "enum": ["png", "svg", "json", "excalidraw"] },
                    "scale": { "type": "number" },
                    "exportBackground": { "type": "boolean" },
                    "embedScene": { "type": "boolean" },
                    "withBackground": { "type": "boolean" },
                    "darkMode": { "type": "boolean" },
                    "selectedOnly": { "type": "boolean" }
                },
                "required": ["format"]
            }
        }),
        json!({
            "name": "render_diagram",
            "description": "Perform bi-directional Mermaid and Excalidraw diagram conversion on the live whiteboard.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "direction": { "type": "string", "enum": ["mermaid_to_excalidraw", "excalidraw_to_mermaid"] },
                    "source": { "type": "string" },
                    "mermaid": { "type": "string" },
                    "elements": { "type": "array", "items": { "type": "object" } },
                    "useCurrentScene": { "type": "boolean" },
                    "insertIntoScene": { "type": "boolean" },
                    "applyToCanvas": { "type": "boolean" },
                    "fontSize": { "type": "number" }
                }
            }
        }),
        json!({
            "name": "browse_whiteboard_marketplace",
            "description": "Browse Oh My NotepadXX's local stencil library (curated starters + installed packs) and the official Excalidraw marketplace catalog to check which stencils/libraries are ready locally (`ready: true`) vs available to install (`ready: false`).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string" },
                    "category": { "type": "string" },
                    "source": { "type": "string", "enum": ["all", "local", "marketplace"], "default": "all" },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 50, "default": 20 }
                }
            }
        }),
        json!({
            "name": "install_whiteboard_library",
            "description": "Install an official Excalidraw marketplace `.excalidrawlib` pack into Oh My NotepadXX's local IndexedDB stencil library and refresh the live whiteboard so its stencils can be inserted via `insert_whiteboard_stencil`.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "libraryUrl": {
                        "type": "string",
                        "description": "Official Excalidraw library URL: `https://libraries.excalidraw.com/libraries/...` or `https://raw.githubusercontent.com/excalidraw/excalidraw-libraries/...`."
                    },
                    "category": { "type": "string" }
                },
                "required": ["libraryUrl"]
            }
        }),
    ]
}

/// Error returned by a [`WhiteboardBridgeHandler`] implementation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BridgeToolError {
    pub code: i64,
    pub message: String,
}

impl BridgeToolError {
    pub fn invalid_params(message: impl Into<String>) -> Self {
        Self {
            code: INVALID_PARAMS,
            message: message.into(),
        }
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self {
            code: INTERNAL_ERROR,
            message: message.into(),
        }
    }
}

/// Handler interface for dispatching inbound JSON-RPC whiteboard requests.
pub trait WhiteboardBridgeHandler {
    fn handle_whiteboard_tool(
        &mut self,
        method: &str,
        params: Value,
    ) -> Result<Value, BridgeToolError>;
}

/// Dispatches a raw JSON-RPC 2.0 text frame against a [`WhiteboardBridgeHandler`],
/// enforcing the 8-method whiteboard bridge contract.
///
/// Returns `None` for notifications (`id == None`).
pub fn dispatch_jsonrpc_message(
    raw_text: &str,
    handler: &mut dyn WhiteboardBridgeHandler,
) -> Option<String> {
    let req = match parse_jsonrpc_frame(raw_text.as_bytes()) {
        Ok(r) => r,
        Err(err_resp) => {
            return serde_json::to_string(&*err_resp).ok();
        }
    };

    let id = req.id?;

    if !is_whiteboard_bridge_tool(&req.method) {
        let resp = JsonRpcResponse::error(
            id,
            METHOD_NOT_FOUND,
            format!("Method not found on whiteboard bridge: '{}'", req.method),
        );
        return serde_json::to_string(&resp).ok();
    }

    let params = match req.params {
        None => Value::Object(serde_json::Map::new()),
        Some(Value::Object(map)) => Value::Object(map),
        Some(_) => {
            let resp =
                JsonRpcResponse::error(id, INVALID_PARAMS, "Invalid params: expected JSON object");
            return serde_json::to_string(&resp).ok();
        }
    };

    let resp = match handler.handle_whiteboard_tool(&req.method, params) {
        Ok(result) => JsonRpcResponse::success(id, result),
        Err(err) => JsonRpcResponse::error(id, err.code, err.message),
    };
    serde_json::to_string(&resp).ok()
}

/// Authenticated JSON-RPC session over an upgraded WebSocket connection.
pub struct BridgeSession<S: Read + Write> {
    conn: WsConnection<S>,
    next_id: u64,
}

impl<S: Read + Write> BridgeSession<S> {
    pub fn new(conn: WsConnection<S>) -> Self {
        Self { conn, next_id: 1 }
    }

    pub fn connection(&self) -> &WsConnection<S> {
        &self.conn
    }

    pub fn connection_mut(&mut self) -> &mut WsConnection<S> {
        &mut self.conn
    }

    /// Sends a JSON-RPC 2.0 request for one of the 8 live whiteboard tools to the connected peer
    /// and awaits the matching response envelope.
    pub fn call_whiteboard_tool(
        &mut self,
        method: &str,
        params: Value,
    ) -> Result<Value, BridgeError> {
        if !is_whiteboard_bridge_tool(method) {
            return Err(BridgeError::Rpc {
                code: METHOD_NOT_FOUND,
                message: format!("unsupported whiteboard bridge tool '{method}'"),
            });
        }
        if !params.is_object() {
            return Err(BridgeError::Rpc {
                code: INVALID_PARAMS,
                message: "whiteboard bridge tool params must be a JSON object".to_string(),
            });
        }

        let req_id = self.next_id;
        self.next_id += 1;

        let envelope = json!({
            "jsonrpc": "2.0",
            "id": req_id,
            "method": method,
            "params": params,
        });
        self.conn.send_json(&envelope)?;

        loop {
            let raw = self.conn.read_text_message()?;
            let parsed: Value = serde_json::from_str(&raw).map_err(|err| {
                BridgeError::Protocol(format!("invalid JSON-RPC response from peer: {err}"))
            })?;
            let Some(obj) = parsed.as_object() else {
                continue;
            };
            let Some(resp_id) = obj.get("id").and_then(Value::as_u64) else {
                continue;
            };
            if resp_id != req_id {
                continue;
            }
            if let Some(err_obj) = obj.get("error").and_then(Value::as_object) {
                let code = err_obj
                    .get("code")
                    .and_then(Value::as_i64)
                    .unwrap_or(INTERNAL_ERROR);
                let message = err_obj
                    .get("message")
                    .and_then(Value::as_str)
                    .unwrap_or("Unknown remote whiteboard bridge error")
                    .to_string();
                return Err(BridgeError::Rpc { code, message });
            }
            return Ok(obj.get("result").cloned().unwrap_or(Value::Null));
        }
    }

    /// Reads and dispatches a single inbound JSON-RPC message on the session.
    /// Returns `Ok(false)` when the peer closes the WebSocket cleanly.
    pub fn serve_one(
        &mut self,
        handler: &mut dyn WhiteboardBridgeHandler,
    ) -> Result<bool, BridgeError> {
        let raw = match self.conn.read_text_message() {
            Ok(msg) => msg,
            Err(BridgeError::Closed(_)) => return Ok(false),
            Err(err) => return Err(err),
        };
        if let Some(reply) = dispatch_jsonrpc_message(&raw, handler) {
            self.conn.send_text(&reply)?;
        }
        Ok(true)
    }

    /// Serves inbound JSON-RPC messages until the peer closes the connection.
    pub fn serve_until_closed(
        &mut self,
        handler: &mut dyn WhiteboardBridgeHandler,
    ) -> Result<(), BridgeError> {
        while self.serve_one(handler)? {}
        Ok(())
    }
}

/// Opt-in `127.0.0.1` loopback WebSocket bridge listener.
pub struct LoopbackBridge {
    listener: TcpListener,
    local_addr: SocketAddr,
    config: BridgeConfig,
}

impl LoopbackBridge {
    /// Binds a TCP listener strictly to `127.0.0.1:<port>`.
    pub fn bind(config: BridgeConfig) -> Result<Self, BridgeError> {
        let addr = validate_loopback_addr(config.bind_addr)?;
        let listener = TcpListener::bind(addr)?;
        let local_addr = validate_loopback_addr(listener.local_addr()?)?;
        Ok(Self {
            listener,
            local_addr,
            config,
        })
    }

    pub fn local_addr(&self) -> SocketAddr {
        self.local_addr
    }

    pub fn port(&self) -> u16 {
        self.local_addr.port()
    }

    pub fn pairing_token(&self) -> &str {
        &self.config.pairing_token
    }

    pub fn config(&self) -> &BridgeConfig {
        &self.config
    }

    /// Returns the loopback WebSocket endpoint URL (`ws://127.0.0.1:<port>/ws`).
    pub fn ws_url(&self) -> String {
        format!("ws://{}/ws", self.local_addr)
    }

    /// Accepts one TCP client, validates Origin + constant-time token + RFC 6455 upgrade,
    /// and returns an authenticated [`BridgeSession`].
    pub fn accept_session(&self) -> Result<BridgeSession<TcpStream>, BridgeError> {
        let (stream, _peer) = self.listener.accept()?;
        stream.set_read_timeout(self.config.io_timeout)?;
        stream.set_write_timeout(self.config.io_timeout)?;
        let conn = accept_websocket_upgrade(stream, &self.config)?;
        Ok(BridgeSession::new(conn))
    }
}

/// Snapshot of an open MCP tab included in `workspace/sync` payloads.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceTabSnapshot {
    pub mcp_tab_id: String,
    pub name: String,
    pub language: String,
    pub content: String,
    pub path: Option<String>,
    pub relative_path: Option<String>,
    pub dirty: bool,
    pub revision: u64,
}

/// Full MCP workspace snapshot shared with connected browser clients over `workspace/sync`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSnapshot {
    pub seq: u64,
    pub reason: String,
    pub tool: Option<String>,
    pub action: Option<String>,
    pub summary: Option<String>,
    pub timestamp_ms: u64,
    pub active_tab_id: Option<String>,
    pub closed_tab_ids: Vec<String>,
    pub tabs: Vec<WorkspaceTabSnapshot>,
}

impl Default for WorkspaceSnapshot {
    fn default() -> Self {
        Self {
            seq: 0,
            reason: "connect".to_string(),
            tool: None,
            action: None,
            summary: None,
            timestamp_ms: current_timestamp_ms(),
            active_tab_id: None,
            closed_tab_ids: Vec::new(),
            tabs: Vec::new(),
        }
    }
}

fn current_timestamp_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

type PendingRpcs = Arc<Mutex<HashMap<u64, mpsc::Sender<Result<Value, BridgeError>>>>>;

struct BridgeClient {
    client_id: u64,
    writer: Arc<Mutex<TcpStream>>,
    pending_rpcs: PendingRpcs,
    max_frame_bytes: usize,
}

struct BridgeShared {
    clients: Mutex<BTreeMap<u64, Arc<BridgeClient>>>,
    next_client_id: AtomicU64,
    next_rpc_id: AtomicU64,
    snapshot: Mutex<WorkspaceSnapshot>,
}

impl BridgeShared {
    fn new() -> Self {
        Self {
            clients: Mutex::new(BTreeMap::new()),
            next_client_id: AtomicU64::new(0),
            next_rpc_id: AtomicU64::new(0),
            snapshot: Mutex::new(WorkspaceSnapshot::default()),
        }
    }
}

fn reject_upgrade_503(mut stream: TcpStream, message: &str, write_timeout: Duration) {
    let _ = stream.set_write_timeout(Some(write_timeout));
    let _ = write_http_error(&mut stream, 503, "Service Unavailable", message);
    // Flush the 503 with a graceful FIN and briefly drain unread request bytes
    // so Windows Winsock does not emit a TCP RST (10054) on close.
    let _ = stream.shutdown(Shutdown::Write);
    let _ = stream.set_read_timeout(Some(Duration::from_millis(100)));
    let mut drain = [0u8; 1024];
    let mut drained = 0usize;
    while drained < MAX_HTTP_HEADER_BYTES {
        match stream.read(&mut drain) {
            Ok(0) | Err(_) => break,
            Ok(n) => drained += n,
        }
    }
}

/// Thread-safe handle to a running opt-in `127.0.0.1` loopback whiteboard & workspace bridge.
pub struct BridgeHandle {
    local_addr: SocketAddr,
    pairing_token: String,
    io_timeout: Option<Duration>,
    shared: Arc<BridgeShared>,
    shutdown: Arc<AtomicBool>,
    accept_thread: Option<JoinHandle<()>>,
    reader_threads: Arc<Mutex<Vec<JoinHandle<()>>>>,
}

impl BridgeHandle {
    /// Binds `127.0.0.1:<port>` with a fresh 256-bit pairing token and starts the background
    /// WebSocket accept loop.
    pub fn start(port: u16) -> Result<Self, BridgeError> {
        let config = BridgeConfig::new(port)?;
        Self::start_with_config(config)
    }

    /// Binds with an explicit [`BridgeConfig`] and starts the background WebSocket accept loop.
    pub fn start_with_config(config: BridgeConfig) -> Result<Self, BridgeError> {
        let io_timeout = config.io_timeout;
        let bridge = LoopbackBridge::bind(config)?;
        let local_addr = bridge.local_addr();
        let pairing_token = bridge.pairing_token().to_string();
        let shared = Arc::new(BridgeShared::new());
        let shutdown = Arc::new(AtomicBool::new(false));
        let reader_threads: Arc<Mutex<Vec<JoinHandle<()>>>> = Arc::new(Mutex::new(Vec::new()));

        let shared_ref = Arc::clone(&shared);
        let shutdown_flag = Arc::clone(&shutdown);
        let reader_threads_ref = Arc::clone(&reader_threads);
        let inflight_upgrades = Arc::new(AtomicUsize::new(0));
        let accept_thread = thread::Builder::new()
            .name("mcp-bridge-accept".to_string())
            .spawn(move || loop {
                if shutdown_flag.load(Ordering::Acquire) {
                    break;
                }
                match bridge.listener.accept() {
                    Ok((stream, _peer)) => {
                        if shutdown_flag.load(Ordering::Acquire) {
                            break;
                        }
                        if inflight_upgrades.load(Ordering::Acquire) >= MAX_CONCURRENT_UPGRADES {
                            reject_upgrade_503(
                                stream,
                                "Too many concurrent bridge upgrades",
                                BRIDGE_REJECT_WRITE_TIMEOUT,
                            );
                            continue;
                        }

                        inflight_upgrades.fetch_add(1, Ordering::AcqRel);
                        let inflight_guard = Arc::clone(&inflight_upgrades);
                        let shared_worker = Arc::clone(&shared_ref);
                        let cfg = bridge.config.clone();
                        let shutdown_worker = Arc::clone(&shutdown_flag);
                        let readers_worker = Arc::clone(&reader_threads_ref);
                        let spawn_res = thread::Builder::new()
                            .name("mcp-bridge-upgrade".to_string())
                            .spawn(move || {
                                struct UpgradeSlotGuard(Arc<AtomicUsize>);
                                impl Drop for UpgradeSlotGuard {
                                    fn drop(&mut self) {
                                        self.0.fetch_sub(1, Ordering::AcqRel);
                                    }
                                }
                                let _slot = UpgradeSlotGuard(inflight_guard);
                                if shutdown_worker.load(Ordering::Acquire) {
                                    return;
                                }

                                let at_capacity = {
                                    let guard = shared_worker
                                        .clients
                                        .lock()
                                        .unwrap_or_else(|e| e.into_inner());
                                    guard.len() >= MAX_BRIDGE_CLIENTS
                                };
                                if at_capacity {
                                    reject_upgrade_503(
                                        stream,
                                        "Maximum number of bridge clients connected",
                                        BRIDGE_PUSH_WRITE_TIMEOUT,
                                    );
                                    return;
                                }

                                let handshake_slice = cfg
                                    .io_timeout
                                    .map_or(HANDSHAKE_READ_SLICE, |t| t.min(HANDSHAKE_READ_SLICE));
                                let _ = stream.set_read_timeout(Some(handshake_slice));
                                let _ = stream.set_write_timeout(cfg.io_timeout);
                                match accept_websocket_upgrade_with_deadline(
                                    stream,
                                    &cfg,
                                    DEFAULT_HANDSHAKE_DEADLINE,
                                ) {
                                    Ok(conn) => {
                                        register_upgraded_client(
                                            conn,
                                            shared_worker,
                                            shutdown_worker,
                                            readers_worker,
                                        );
                                    }
                                    Err(err) => {
                                        eprintln!("MCP loopback bridge rejected connection: {err}");
                                    }
                                }
                            });
                        if spawn_res.is_err() {
                            inflight_upgrades.fetch_sub(1, Ordering::AcqRel);
                        }
                    }
                    Err(err) => {
                        if shutdown_flag.load(Ordering::Acquire) {
                            break;
                        }
                        eprintln!("MCP loopback bridge accept error: {err}");
                        thread::sleep(Duration::from_millis(50));
                    }
                }
            })?;

        Ok(Self {
            local_addr,
            pairing_token,
            io_timeout,
            shared,
            shutdown,
            accept_thread: Some(accept_thread),
            reader_threads,
        })
    }

    pub fn local_addr(&self) -> SocketAddr {
        self.local_addr
    }

    pub fn port(&self) -> u16 {
        self.local_addr.port()
    }

    pub fn ws_url(&self) -> String {
        format!("ws://{}/ws", self.local_addr)
    }

    pub fn pairing_token(&self) -> &str {
        &self.pairing_token
    }

    pub fn is_client_connected(&self) -> bool {
        let guard = self
            .shared
            .clients
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        !guard.is_empty()
    }

    pub fn connected_client_count(&self) -> usize {
        let guard = self
            .shared
            .clients
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        guard.len()
    }

    pub fn latest_snapshot(&self) -> WorkspaceSnapshot {
        self.shared
            .snapshot
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    /// Updates the initial workspace snapshot without broadcasting (used when attaching the bridge).
    pub fn seed_snapshot(&self, active_tab_id: Option<String>, tabs: Vec<WorkspaceTabSnapshot>) {
        let mut snap = self
            .shared
            .snapshot
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if !tabs.is_empty() && snap.seq == 0 {
            snap.seq = 1;
        }
        snap.active_tab_id = active_tab_id;
        snap.tabs = tabs;
        snap.timestamp_ms = current_timestamp_ms();
    }

    /// Updates the shared `WorkspaceSnapshot` with a monotonic `seq` and broadcasts a
    /// `workspace/sync` JSON-RPC 2.0 notification (`reason: "tool_mutation"`) to all
    /// connected clients without holding the client map lock across TCP writes.
    pub fn publish_workspace_mutation(
        &self,
        tool: &str,
        action: Option<&str>,
        summary: Option<&str>,
        active_tab_id: Option<String>,
        closed_tab_ids: Vec<String>,
        tabs: Vec<WorkspaceTabSnapshot>,
    ) -> WorkspaceSnapshot {
        let published = {
            let mut snap = self
                .shared
                .snapshot
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            snap.seq += 1;
            snap.reason = "tool_mutation".to_string();
            snap.tool = Some(tool.to_string());
            snap.action = action.map(str::to_string);
            snap.summary = summary.map(str::to_string);
            snap.timestamp_ms = current_timestamp_ms();
            snap.active_tab_id = active_tab_id;
            snap.closed_tab_ids = closed_tab_ids;
            snap.tabs = tabs;
            snap.clone()
        };

        let notif = json!({
            "jsonrpc": "2.0",
            "method": "workspace/sync",
            "params": &published,
        });
        if let Ok(text) = serde_json::to_string(&notif) {
            let clients: Vec<Arc<BridgeClient>> = {
                let guard = self
                    .shared
                    .clients
                    .lock()
                    .unwrap_or_else(|e| e.into_inner());
                guard.values().cloned().collect()
            };
            for client in clients {
                let write_res = {
                    let mut writer = client.writer.lock().unwrap_or_else(|e| e.into_inner());
                    let _ = writer.set_write_timeout(Some(BRIDGE_PUSH_WRITE_TIMEOUT));
                    write_ws_frame(&mut *writer, WsOpcode::Text, text.as_bytes(), None)
                };
                if write_res.is_err() {
                    disconnect_client(&self.shared, &client);
                }
            }
        }

        published
    }

    /// Dispatches a live whiteboard tool call to the most recently connected browser client.
    pub fn call_tool(&self, method: &str, params: Value) -> Result<Value, String> {
        if !is_whiteboard_bridge_tool(method) {
            return Err(format!("Unsupported whiteboard bridge tool '{method}'"));
        }
        if !params.is_object() {
            return Err("Whiteboard bridge tool params must be a JSON object".to_string());
        }

        let client = {
            let guard = self
                .shared
                .clients
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            guard.values().next_back().cloned()
        };
        let Some(client) = client else {
            return Err(format!(
                "No NotepadXX browser client is currently connected to the loopback bridge at {}. Open NotepadXX in your browser and connect with the pairing token printed to stderr (or restart with --bridge-port {DEFAULT_BRIDGE_PORT}).",
                self.ws_url()
            ));
        };

        let req_id = self.shared.next_rpc_id.fetch_add(1, Ordering::AcqRel) + 1;
        let (tx, rx) = mpsc::channel();
        {
            let mut pending = client
                .pending_rpcs
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            pending.insert(req_id, tx);
        }

        let envelope = json!({
            "jsonrpc": "2.0",
            "id": req_id,
            "method": method,
            "params": params,
        });
        let json_text = serde_json::to_string(&envelope)
            .map_err(|err| format!("Bridge serialization error: {err}"))?;

        let write_res = {
            let mut writer = client.writer.lock().unwrap_or_else(|e| e.into_inner());
            let _ = writer.set_write_timeout(Some(BRIDGE_PUSH_WRITE_TIMEOUT));
            write_ws_frame(&mut *writer, WsOpcode::Text, json_text.as_bytes(), None)
        };
        if let Err(err) = write_res {
            {
                let mut pending = client
                    .pending_rpcs
                    .lock()
                    .unwrap_or_else(|e| e.into_inner());
                pending.remove(&req_id);
            }
            disconnect_client(&self.shared, &client);
            return Err(format!(
                "Browser whiteboard bridge connection closed ({err}). Reconnect your NotepadXX browser session to {}.",
                self.ws_url()
            ));
        }

        let timeout = self.io_timeout.unwrap_or(DEFAULT_BRIDGE_IO_TIMEOUT);
        match rx.recv_timeout(timeout) {
            Ok(Ok(result)) => Ok(result),
            Ok(Err(BridgeError::Rpc { code, message })) => {
                Err(format!("Browser whiteboard error ({code}): {message}"))
            }
            Ok(Err(err @ (BridgeError::Closed(_) | BridgeError::Io(_)))) => Err(format!(
                "Browser whiteboard bridge connection closed ({err}). Reconnect your NotepadXX browser session to {}.",
                self.ws_url()
            )),
            Ok(Err(err)) => Err(format!("Bridge communication failed: {err}")),
            Err(mpsc::RecvTimeoutError::Timeout) => {
                let mut pending = client
                    .pending_rpcs
                    .lock()
                    .unwrap_or_else(|e| e.into_inner());
                pending.remove(&req_id);
                Err(format!(
                    "Timed out waiting for browser whiteboard response to '{method}' after {}ms",
                    timeout.as_millis()
                ))
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => Err(format!(
                "Browser whiteboard bridge connection closed. Reconnect your NotepadXX browser session to {}.",
                self.ws_url()
            )),
        }
    }
}

fn register_upgraded_client(
    conn: WsConnection<TcpStream>,
    shared: Arc<BridgeShared>,
    shutdown: Arc<AtomicBool>,
    reader_threads: Arc<Mutex<Vec<JoinHandle<()>>>>,
) {
    let max_frame_bytes = conn.max_frame_bytes;
    let stream = conn.into_inner();
    if let Err(err) = stream.set_write_timeout(Some(BRIDGE_PUSH_WRITE_TIMEOUT)) {
        eprintln!("MCP loopback bridge failed setting write timeout: {err}");
        return;
    }
    let reader_stream = match stream.try_clone() {
        Ok(s) => s,
        Err(err) => {
            eprintln!("MCP loopback bridge failed cloning socket: {err}");
            return;
        }
    };
    let _ = reader_stream.set_read_timeout(None);

    let client_id = shared.next_client_id.fetch_add(1, Ordering::AcqRel) + 1;
    let client = Arc::new(BridgeClient {
        client_id,
        writer: Arc::new(Mutex::new(stream)),
        pending_rpcs: Arc::new(Mutex::new(HashMap::new())),
        max_frame_bytes,
    });

    // Lock client.writer first so the initial `workspace/sync` ("connect") frame is
    // guaranteed to precede any concurrent `publish_workspace_mutation` frames, while
    // never holding `shared.clients` across a TCP write.
    {
        let mut writer = client.writer.lock().unwrap_or_else(|e| e.into_inner());
        {
            let mut clients = shared.clients.lock().unwrap_or_else(|e| e.into_inner());
            if clients.len() >= MAX_BRIDGE_CLIENTS {
                let _ = write_close_frame(&mut *writer, 1013, "Maximum bridge clients connected");
                let _ = writer.shutdown(Shutdown::Both);
                return;
            }
            clients.insert(client_id, Arc::clone(&client));
        }

        let mut connect_snap = {
            let snap = shared.snapshot.lock().unwrap_or_else(|e| e.into_inner());
            snap.clone()
        };
        connect_snap.reason = "connect".to_string();
        connect_snap.tool = None;
        connect_snap.action = None;
        connect_snap.summary = None;
        connect_snap.closed_tab_ids = Vec::new();
        connect_snap.timestamp_ms = current_timestamp_ms();

        let notif = json!({
            "jsonrpc": "2.0",
            "method": "workspace/sync",
            "params": connect_snap,
        });
        let send_res = serde_json::to_string(&notif)
            .map_err(|err| BridgeError::Protocol(format!("JSON serialization error: {err}")))
            .and_then(|text| write_ws_frame(&mut *writer, WsOpcode::Text, text.as_bytes(), None));
        if send_res.is_err() {
            drop(writer);
            disconnect_client(&shared, &client);
            return;
        }
    }

    let client_for_reader = Arc::clone(&client);
    let shared_for_reader = Arc::clone(&shared);
    let shutdown_for_reader = Arc::clone(&shutdown);
    match thread::Builder::new()
        .name(format!("mcp-bridge-reader-{client_id}"))
        .spawn(move || {
            run_client_reader(
                reader_stream,
                client_for_reader,
                shared_for_reader,
                shutdown_for_reader,
            );
        }) {
        Ok(handle) => {
            let mut guard = reader_threads.lock().unwrap_or_else(|e| e.into_inner());
            guard.retain(|h| !h.is_finished());
            guard.push(handle);
        }
        Err(_) => {
            disconnect_client(&shared, &client);
        }
    }
}

fn run_client_reader(
    reader_stream: TcpStream,
    client: Arc<BridgeClient>,
    shared: Arc<BridgeShared>,
    shutdown: Arc<AtomicBool>,
) {
    let mut reader = BufReader::new(reader_stream);
    let mut assembled: Vec<u8> = Vec::new();
    let mut in_text_fragment = false;

    loop {
        if shutdown.load(Ordering::Acquire) {
            break;
        }
        let frame = match read_ws_frame(&mut reader, client.max_frame_bytes) {
            Ok(f) => f,
            Err(_) => break,
        };
        if !frame.masked {
            let mut writer = client.writer.lock().unwrap_or_else(|e| e.into_inner());
            let _ = write_close_frame(&mut *writer, 1002, "Client frames must be masked");
            break;
        }

        match frame.opcode {
            WsOpcode::Ping => {
                let mut writer = client.writer.lock().unwrap_or_else(|e| e.into_inner());
                if write_ws_frame(&mut *writer, WsOpcode::Pong, &frame.payload, None).is_err() {
                    break;
                }
            }
            WsOpcode::Pong => {}
            WsOpcode::Close => {
                let code = if frame.payload.len() >= 2 {
                    Some(u16::from_be_bytes([frame.payload[0], frame.payload[1]]))
                } else {
                    None
                };
                let close_payload = code.map(|c| c.to_be_bytes().to_vec()).unwrap_or_default();
                {
                    let mut writer = client.writer.lock().unwrap_or_else(|e| e.into_inner());
                    let _ = write_ws_frame(&mut *writer, WsOpcode::Close, &close_payload, None);
                    let _ = writer.shutdown(Shutdown::Both);
                }
                fail_pending_rpcs(&client, || BridgeError::Closed(code));
                break;
            }
            WsOpcode::Binary => {
                let mut writer = client.writer.lock().unwrap_or_else(|e| e.into_inner());
                let _ = write_close_frame(&mut *writer, 1003, "Binary frames are unsupported");
                break;
            }
            WsOpcode::Text => {
                if in_text_fragment {
                    break;
                }
                if frame.fin {
                    let Ok(text) = String::from_utf8(frame.payload) else {
                        break;
                    };
                    handle_client_text_message(&shared, &client, &text);
                } else {
                    in_text_fragment = true;
                    assembled = frame.payload;
                }
            }
            WsOpcode::Continuation => {
                if !in_text_fragment {
                    break;
                }
                let next_len = assembled.len().saturating_add(frame.payload.len());
                if next_len > client.max_frame_bytes {
                    let mut writer = client.writer.lock().unwrap_or_else(|e| e.into_inner());
                    let _ = write_close_frame(&mut *writer, 1009, "Message too big");
                    break;
                }
                assembled.extend_from_slice(&frame.payload);
                if frame.fin {
                    in_text_fragment = false;
                    let bytes = std::mem::take(&mut assembled);
                    let Ok(text) = String::from_utf8(bytes) else {
                        break;
                    };
                    handle_client_text_message(&shared, &client, &text);
                }
            }
        }
    }

    disconnect_client(&shared, &client);
}

fn handle_client_text_message(shared: &BridgeShared, client: &BridgeClient, raw: &str) {
    let Ok(parsed) = serde_json::from_str::<Value>(raw) else {
        return;
    };
    let Some(obj) = parsed.as_object() else {
        return;
    };

    if let Some(method) = obj.get("method").and_then(Value::as_str) {
        let req_id = obj.get("id").cloned();
        if method == "sync_workspace" {
            let mut snap = {
                let guard = shared.snapshot.lock().unwrap_or_else(|e| e.into_inner());
                guard.clone()
            };
            snap.reason = "resync".to_string();
            snap.tool = None;
            snap.action = None;
            snap.summary = None;
            snap.closed_tab_ids = Vec::new();
            snap.timestamp_ms = current_timestamp_ms();

            if let Some(id) = req_id {
                let envelope = match serde_json::to_value(&snap) {
                    Ok(val) => JsonRpcResponse::success(id, val),
                    Err(err) => JsonRpcResponse::error(
                        id,
                        INTERNAL_ERROR,
                        format!("snapshot serialization failed: {err}"),
                    ),
                };
                if let Ok(text) = serde_json::to_string(&envelope) {
                    let mut writer = client.writer.lock().unwrap_or_else(|e| e.into_inner());
                    let _ = write_ws_frame(&mut *writer, WsOpcode::Text, text.as_bytes(), None);
                }
            } else {
                let notif = json!({
                    "jsonrpc": "2.0",
                    "method": "workspace/sync",
                    "params": snap,
                });
                if let Ok(text) = serde_json::to_string(&notif) {
                    let mut writer = client.writer.lock().unwrap_or_else(|e| e.into_inner());
                    let _ = write_ws_frame(&mut *writer, WsOpcode::Text, text.as_bytes(), None);
                }
            }
            return;
        }

        if let Some(id) = req_id {
            let err_resp = JsonRpcResponse::error(
                id,
                METHOD_NOT_FOUND,
                format!("Method not found on bridge: '{method}'"),
            );
            if let Ok(text) = serde_json::to_string(&err_resp) {
                let mut writer = client.writer.lock().unwrap_or_else(|e| e.into_inner());
                let _ = write_ws_frame(&mut *writer, WsOpcode::Text, text.as_bytes(), None);
            }
        }
        return;
    }

    let Some(resp_id) = obj.get("id").and_then(Value::as_u64) else {
        return;
    };
    let sender = {
        let mut pending = client
            .pending_rpcs
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        pending.remove(&resp_id)
    };
    let Some(tx) = sender else {
        return;
    };

    if let Some(err_obj) = obj.get("error").and_then(Value::as_object) {
        let code = err_obj
            .get("code")
            .and_then(Value::as_i64)
            .unwrap_or(INTERNAL_ERROR);
        let message = err_obj
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("Unknown remote whiteboard bridge error")
            .to_string();
        let _ = tx.send(Err(BridgeError::Rpc { code, message }));
    } else {
        let result = obj.get("result").cloned().unwrap_or(Value::Null);
        let _ = tx.send(Ok(result));
    }
}

fn disconnect_client(shared: &BridgeShared, client: &BridgeClient) {
    {
        let mut guard = shared.clients.lock().unwrap_or_else(|e| e.into_inner());
        guard.remove(&client.client_id);
    }
    fail_pending_rpcs(client, || BridgeError::Closed(None));
    if let Ok(writer) = client.writer.lock() {
        let _ = writer.shutdown(Shutdown::Both);
    }
}

fn fail_pending_rpcs<F>(client: &BridgeClient, make_err: F)
where
    F: Fn() -> BridgeError,
{
    let drained: Vec<_> = {
        let mut pending = client
            .pending_rpcs
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        pending.drain().map(|(_, tx)| tx).collect()
    };
    for tx in drained {
        let _ = tx.send(Err(make_err()));
    }
}

fn write_close_frame<W: Write>(writer: &mut W, code: u16, reason: &str) -> Result<(), BridgeError> {
    let mut payload = Vec::with_capacity(2 + reason.len().min(123));
    payload.extend_from_slice(&code.to_be_bytes());
    let mut end = reason.len().min(123);
    while end > 0 && !reason.is_char_boundary(end) {
        end -= 1;
    }
    payload.extend_from_slice(&reason.as_bytes()[..end]);
    write_ws_frame(writer, WsOpcode::Close, &payload, None)
}

impl Drop for BridgeHandle {
    fn drop(&mut self) {
        self.shutdown.store(true, Ordering::Release);
        let _ = TcpStream::connect_timeout(&self.local_addr, Duration::from_millis(100));
        let clients: Vec<Arc<BridgeClient>> = {
            let guard = self
                .shared
                .clients
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            guard.values().cloned().collect()
        };
        for client in clients {
            if let Ok(writer) = client.writer.lock() {
                let _ = writer.shutdown(Shutdown::Both);
            }
        }
        if let Some(handle) = self.accept_thread.take() {
            let _ = handle.join();
        }
        let handles = {
            let mut guard = self
                .reader_threads
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            std::mem::take(&mut *guard)
        };
        for handle in handles {
            let _ = handle.join();
        }
    }
}

/// Helper used by tests and diagnostics to inspect raw HTTP responses if needed.
pub fn read_http_status_line<R: BufRead>(reader: &mut R) -> io::Result<String> {
    let mut line = String::new();
    reader.read_line(&mut line)?;
    Ok(line)
}

/// Unused-in-production helper exposed for callers building a raw `BufReader` over a socket.
pub fn buffered_reader<R: Read>(reader: R) -> BufReader<R> {
    BufReader::new(reader)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    use std::thread;

    struct MockWhiteboardHandler {
        calls: Vec<(String, Value)>,
    }

    impl MockWhiteboardHandler {
        fn new() -> Self {
            Self { calls: Vec::new() }
        }
    }

    impl WhiteboardBridgeHandler for MockWhiteboardHandler {
        fn handle_whiteboard_tool(
            &mut self,
            method: &str,
            params: Value,
        ) -> Result<Value, BridgeToolError> {
            self.calls.push((method.to_string(), params.clone()));
            match method {
                "read_whiteboard" => Ok(json!({
                    "elements": [{"id": "rect-1", "type": "rectangle"}],
                    "appState": {"zoom": {"value": 1.0}}
                })),
                "insert_whiteboard_stencil" => {
                    let stencil_id = params
                        .get("stencilId")
                        .and_then(Value::as_str)
                        .ok_or_else(|| BridgeToolError::invalid_params("missing stencilId"))?;
                    Ok(json!({ "inserted": stencil_id }))
                }
                "mutate_whiteboard_elements" => Ok(json!({ "applied": true })),
                "control_whiteboard_viewport" => Ok(json!({ "viewportUpdated": true })),
                "export_whiteboard" => Ok(json!({ "format": "excalidraw", "data": "{}" })),
                "render_diagram" => Ok(json!({ "elementsCount": 3 })),
                "browse_whiteboard_marketplace" => Ok(json!({
                    "items": [
                        { "id": "aws-architecture", "ready": true, "source": "local" },
                        { "id": "network-topology", "ready": false, "source": "marketplace" }
                    ]
                })),
                "install_whiteboard_library" => {
                    let url = params
                        .get("libraryUrl")
                        .and_then(Value::as_str)
                        .ok_or_else(|| BridgeToolError::invalid_params("missing libraryUrl"))?;
                    Ok(json!({ "installed": true, "libraryUrl": url }))
                }
                _ => Err(BridgeToolError {
                    code: METHOD_NOT_FOUND,
                    message: "unknown".to_string(),
                }),
            }
        }
    }

    fn perform_client_handshake(
        stream: &mut TcpStream,
        path: &str,
        origin: Option<&str>,
        auth_header: Option<&str>,
        x_mcp_token: Option<&str>,
        ws_key: &str,
    ) -> (u16, HashMap<String, String>) {
        let mut req = format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1\r\n");
        if let Some(o) = origin {
            req.push_str(&format!("Origin: {o}\r\n"));
        }
        if let Some(a) = auth_header {
            req.push_str(&format!("Authorization: {a}\r\n"));
        }
        if let Some(t) = x_mcp_token {
            req.push_str(&format!("X-MCP-Token: {t}\r\n"));
        }
        req.push_str(&format!(
            "Upgrade: websocket\r\n\
             Connection: Upgrade\r\n\
             Sec-WebSocket-Key: {ws_key}\r\n\
             Sec-WebSocket-Version: 13\r\n\r\n"
        ));
        stream.write_all(req.as_bytes()).unwrap();
        stream.flush().unwrap();

        let mut buf = Vec::new();
        let mut byte = [0u8; 1];
        loop {
            let n = stream.read(&mut byte).unwrap();
            assert!(n > 0, "unexpected EOF waiting for HTTP response");
            buf.push(byte[0]);
            if buf.ends_with(b"\r\n\r\n") {
                break;
            }
        }
        let text = String::from_utf8(buf).unwrap();
        let mut lines = text.lines();
        let status_line = lines.next().unwrap();
        let code: u16 = status_line
            .split_whitespace()
            .nth(1)
            .unwrap()
            .parse()
            .unwrap();
        let mut headers = HashMap::new();
        for line in lines {
            let trimmed = line.trim_end_matches('\r');
            if trimmed.is_empty() {
                break;
            }
            if let Some((k, v)) = trimmed.split_once(':') {
                headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
            }
        }
        (code, headers)
    }

    #[test]
    fn test_rfc6455_sec_websocket_accept_vector() {
        // RFC 6455 Section 1.3 & Section 4.2.2 canonical test vector
        let key = "dGhlIHNhbXBsZSBub25jZQ==";
        let expected = "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=";
        assert_eq!(compute_websocket_accept(key), expected);
        assert_eq!(base64_decode(key).unwrap().len(), 16);
    }

    #[test]
    fn test_loopback_only_validation() {
        assert!(validate_loopback_addr(loopback_addr(31600)).is_ok());
        assert!(parse_loopback_addr("127.0.0.1:0").is_ok());
        assert!(parse_loopback_addr("127.0.0.1:31600").is_ok());

        for bad in [
            "0.0.0.0:31600",
            "[::]:31600",
            "[::1]:31600",
            "192.168.1.50:31600",
            "10.0.0.1:31600",
            "127.0.0.2:31600",
            "localhost:31600",
            "example.com:31600",
        ] {
            let err = parse_loopback_addr(bad).unwrap_err();
            assert!(
                matches!(err, BridgeError::NonLoopbackAddress(_)),
                "expected NonLoopbackAddress for {bad}, got {err:?}"
            );
        }

        let cfg_err =
            BridgeConfig::with_token("0.0.0.0:31600".parse().unwrap(), "a".repeat(64)).unwrap_err();
        assert!(matches!(cfg_err, BridgeError::NonLoopbackAddress(_)));
    }

    #[test]
    fn test_csprng_256bit_token_and_constant_time_verify() {
        let tok1 = generate_pairing_token().expect("CSPRNG token 1");
        let tok2 = generate_pairing_token().expect("CSPRNG token 2");

        assert_eq!(tok1.len(), 64);
        assert_eq!(tok2.len(), 64);
        assert!(tok1.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')));
        assert!(tok2.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')));
        assert_ne!(tok1, tok2);

        assert!(verify_pairing_token(&tok1, &tok1));
        assert!(!verify_pairing_token(&tok1, &tok2));
        assert!(!verify_pairing_token(&tok1, ""));
        assert!(!verify_pairing_token("", &tok1));
        assert!(!verify_pairing_token("abc", "abcd"));
    }

    #[test]
    fn test_invalid_origin_rejected_with_403() {
        let cfg = BridgeConfig::new(0).unwrap();
        let bridge = LoopbackBridge::bind(cfg).unwrap();
        let addr = bridge.local_addr();
        let token = bridge.pairing_token().to_string();

        let bad_origins = [
            None,
            Some("https://evil.example"),
            Some("http://localhost:9999"),
            Some("http://localhost:5173/"),
            Some("https://ohnotepadxx.alrashedi.cc.evil.com"),
        ];

        for bad_origin in bad_origins {
            let token = token.clone();
            let handle = thread::spawn(move || {
                let mut client = TcpStream::connect(addr).unwrap();
                perform_client_handshake(
                    &mut client,
                    &format!("/ws?token={token}"),
                    bad_origin,
                    None,
                    None,
                    "dGhlIHNhbXBsZSBub25jZQ==",
                )
            });

            let err = bridge.accept_session().err().expect("must reject origin");
            assert!(
                matches!(err, BridgeError::InvalidOrigin(_)),
                "expected InvalidOrigin, got {err:?}"
            );
            let (status, _) = handle.join().unwrap();
            assert_eq!(status, 403, "expected HTTP 403 for origin {bad_origin:?}");
        }
    }

    #[test]
    fn test_invalid_or_missing_token_rejected_with_401() {
        let cfg = BridgeConfig::new(0).unwrap();
        let bridge = LoopbackBridge::bind(cfg).unwrap();
        let addr = bridge.local_addr();

        let cases = [
            ("/ws", None, None),
            ("/ws?token=wrongtoken", None, None),
            ("/ws", Some("Bearer wrongtoken"), None),
            ("/ws", Some("Basic dXNlcjpwYXNz"), None),
            ("/ws", None, Some("wrongtoken")),
        ];

        for (path, auth, x_tok) in cases {
            let handle = thread::spawn(move || {
                let mut client = TcpStream::connect(addr).unwrap();
                perform_client_handshake(
                    &mut client,
                    path,
                    Some("http://localhost:5173"),
                    auth,
                    x_tok,
                    "dGhlIHNhbXBsZSBub25jZQ==",
                )
            });

            let err = bridge.accept_session().err().expect("must reject token");
            assert!(
                matches!(err, BridgeError::Unauthorized(_)),
                "expected Unauthorized, got {err:?}"
            );
            let (status, headers) = handle.join().unwrap();
            assert_eq!(status, 401);
            assert!(headers.contains_key("www-authenticate"));
        }
    }

    #[test]
    fn test_allowed_origins_and_all_token_transports() {
        let cfg = BridgeConfig::new(0).unwrap();
        let bridge = LoopbackBridge::bind(cfg).unwrap();
        let addr = bridge.local_addr();
        let token = bridge.pairing_token().to_string();

        // Verify all 7 required origins + all 3 token transport mechanisms
        let allowed = [
            (
                "http://localhost:5173",
                format!("/ws?token={token}"),
                None,
                None,
            ),
            (
                "http://127.0.0.1:5173",
                "/ws".to_string(),
                Some(format!("Bearer {token}")),
                None,
            ),
            (
                "http://localhost:4173",
                "/ws".to_string(),
                None,
                Some(token.clone()),
            ),
            (
                "http://127.0.0.1:4173",
                format!("/ws?token={token}"),
                None,
                None,
            ),
            (
                "https://ohnotepadxx.alrashedi.cc",
                format!("/ws?token={token}"),
                None,
                None,
            ),
            (
                "https://ohnotepad.alrashedi.cc",
                format!("/ws?token={token}"),
                None,
                None,
            ),
        ];

        for (origin, path, auth, x_tok) in allowed {
            let handle = thread::spawn(move || {
                let mut client = TcpStream::connect(addr).unwrap();
                perform_client_handshake(
                    &mut client,
                    &path,
                    Some(origin),
                    auth.as_deref(),
                    x_tok.as_deref(),
                    "dGhlIHNhbXBsZSBub25jZQ==",
                )
            });

            let session = bridge.accept_session().expect("handshake should succeed");
            let (status, headers) = handle.join().unwrap();
            assert_eq!(status, 101);
            assert_eq!(
                headers.get("sec-websocket-accept").map(String::as_str),
                Some("s3pPLMBiTxaQ9kYGzzhZRbK+xOo=")
            );
            drop(session);
        }
    }

    #[test]
    fn test_websocket_masked_frame_roundtrip_small_and_medium() {
        let small = "hello whiteboard";
        let medium = "x".repeat(300); // triggers 126 + u16 extended length encoding
        let mask = [0x37, 0xFA, 0x21, 0x3D];

        let mut wire = Vec::new();
        write_ws_frame(&mut wire, WsOpcode::Text, small.as_bytes(), Some(mask)).unwrap();
        write_ws_frame(&mut wire, WsOpcode::Text, medium.as_bytes(), Some(mask)).unwrap();
        write_ws_frame(&mut wire, WsOpcode::Ping, b"ping-body", Some(mask)).unwrap();
        write_ws_frame(&mut wire, WsOpcode::Text, b"unmasked-server", None).unwrap();

        let mut cursor = Cursor::new(wire);
        let f1 = read_ws_frame(&mut cursor, 4096).unwrap();
        assert!(f1.fin && f1.masked && f1.opcode == WsOpcode::Text);
        assert_eq!(f1.payload, small.as_bytes());

        let f2 = read_ws_frame(&mut cursor, 4096).unwrap();
        assert!(f2.fin && f2.masked && f2.opcode == WsOpcode::Text);
        assert_eq!(f2.payload, medium.as_bytes());

        let f3 = read_ws_frame(&mut cursor, 4096).unwrap();
        assert!(f3.fin && f3.masked && f3.opcode == WsOpcode::Ping);
        assert_eq!(f3.payload, b"ping-body");

        let f4 = read_ws_frame(&mut cursor, 4096).unwrap();
        assert!(f4.fin && !f4.masked && f4.opcode == WsOpcode::Text);
        assert_eq!(f4.payload, b"unmasked-server");
    }

    #[test]
    fn test_live_loopback_jsonrpc_roundtrip_all_eight_tools() {
        let cfg = BridgeConfig::new(0).unwrap();
        let bridge = LoopbackBridge::bind(cfg).unwrap();
        let addr = bridge.local_addr();
        let token = bridge.pairing_token().to_string();

        // Test 1: Inbound client -> bridge JSON-RPC dispatch over live loopback WebSocket
        let client_handle = thread::spawn(move || {
            let mut stream = TcpStream::connect(addr).unwrap();
            let (status, headers) = perform_client_handshake(
                &mut stream,
                &format!("/ws?token={token}"),
                Some("https://ohnotepadxx.alrashedi.cc"),
                None,
                None,
                "dGhlIHNhbXBsZSBub25jZQ==",
            );
            assert_eq!(status, 101);
            assert_eq!(
                headers.get("sec-websocket-accept").map(String::as_str),
                Some("s3pPLMBiTxaQ9kYGzzhZRbK+xOo=")
            );

            let mask = [0xAA, 0xBB, 0xCC, 0xDD];

            // Ping frame first to verify automatic Pong response
            write_ws_frame(&mut stream, WsOpcode::Ping, b"hb", Some(mask)).unwrap();
            let pong = read_ws_frame(&mut stream, 4096).unwrap();
            assert_eq!(pong.opcode, WsOpcode::Pong);
            assert_eq!(pong.payload, b"hb");

            // Exercise all 8 whiteboard tools + unknown method
            let requests = [
                json!({"jsonrpc":"2.0","id":1,"method":"read_whiteboard","params":{}}),
                json!({"jsonrpc":"2.0","id":2,"method":"insert_whiteboard_stencil","params":{"stencilId":"db"}}),
                json!({"jsonrpc":"2.0","id":3,"method":"mutate_whiteboard_elements","params":{"operations":[]}}),
                json!({"jsonrpc":"2.0","id":4,"method":"control_whiteboard_viewport","params":{"action":"reset"}}),
                json!({"jsonrpc":"2.0","id":5,"method":"export_whiteboard","params":{"format":"excalidraw"}}),
                json!({"jsonrpc":"2.0","id":6,"method":"render_diagram","params":{"direction":"mermaid_to_excalidraw"}}),
                json!({"jsonrpc":"2.0","id":7,"method":"browse_whiteboard_marketplace","params":{"source":"all","limit":20}}),
                json!({"jsonrpc":"2.0","id":8,"method":"install_whiteboard_library","params":{"libraryUrl":"https://libraries.excalidraw.com/libraries/network.excalidrawlib"}}),
                json!({"jsonrpc":"2.0","id":9,"method":"nonexistent_tool","params":{}}),
            ];

            let mut replies = Vec::new();
            for req in requests {
                let text = serde_json::to_string(&req).unwrap();
                write_ws_frame(&mut stream, WsOpcode::Text, text.as_bytes(), Some(mask)).unwrap();
                let frame = read_ws_frame(&mut stream, 65536).unwrap();
                assert_eq!(frame.opcode, WsOpcode::Text);
                let parsed: Value = serde_json::from_slice(&frame.payload).unwrap();
                replies.push(parsed);
            }

            // Close cleanly
            write_ws_frame(
                &mut stream,
                WsOpcode::Close,
                &1000u16.to_be_bytes(),
                Some(mask),
            )
            .unwrap();
            let close_ack = read_ws_frame(&mut stream, 4096).unwrap();
            assert_eq!(close_ack.opcode, WsOpcode::Close);

            replies
        });

        let mut session = bridge.accept_session().unwrap();
        let mut handler = MockWhiteboardHandler::new();
        session.serve_until_closed(&mut handler).unwrap();

        let replies = client_handle.join().unwrap();
        assert_eq!(replies.len(), 9);
        assert_eq!(handler.calls.len(), 8);
        assert_eq!(replies[0]["result"]["elements"][0]["id"], "rect-1");
        assert_eq!(replies[1]["result"]["inserted"], "db");
        assert_eq!(replies[2]["result"]["applied"], true);
        assert_eq!(replies[3]["result"]["viewportUpdated"], true);
        assert_eq!(replies[4]["result"]["format"], "excalidraw");
        assert_eq!(replies[5]["result"]["elementsCount"], 3);
        assert_eq!(replies[6]["result"]["items"][0]["ready"], true);
        assert_eq!(replies[6]["result"]["items"][1]["ready"], false);
        assert_eq!(replies[7]["result"]["installed"], true);
        assert_eq!(
            replies[7]["result"]["libraryUrl"],
            "https://libraries.excalidraw.com/libraries/network.excalidrawlib"
        );
        assert_eq!(replies[8]["error"]["code"], METHOD_NOT_FOUND);
    }

    #[test]
    fn test_bridge_initiated_call_whiteboard_tool_roundtrip() {
        let cfg = BridgeConfig::new(0).unwrap();
        let bridge = LoopbackBridge::bind(cfg).unwrap();
        let addr = bridge.local_addr();
        let token = bridge.pairing_token().to_string();

        // Simulate browser McpLoopbackClient answering a bridge-initiated RPC call
        let browser_handle = thread::spawn(move || {
            let mut stream = TcpStream::connect(addr).unwrap();
            let (status, _) = perform_client_handshake(
                &mut stream,
                &format!("/ws?token={token}"),
                Some("http://127.0.0.1:4173"),
                None,
                None,
                "dGhlIHNhbXBsZSBub25jZQ==",
            );
            assert_eq!(status, 101);

            let req_frame = read_ws_frame(&mut stream, 65536).unwrap();
            assert_eq!(req_frame.opcode, WsOpcode::Text);
            let req: Value = serde_json::from_slice(&req_frame.payload).unwrap();
            assert_eq!(req["method"], "export_whiteboard");

            let resp = json!({
                "jsonrpc": "2.0",
                "id": req["id"],
                "result": {
                    "format": "svg",
                    "svg": "<svg></svg>"
                }
            });
            let resp_text = serde_json::to_string(&resp).unwrap();
            write_ws_frame(
                &mut stream,
                WsOpcode::Text,
                resp_text.as_bytes(),
                Some([0x11, 0x22, 0x33, 0x44]),
            )
            .unwrap();
        });

        let mut session = bridge.accept_session().unwrap();
        let result = session
            .call_whiteboard_tool("export_whiteboard", json!({"format": "svg"}))
            .expect("call_whiteboard_tool should succeed");
        assert_eq!(result["format"], "svg");
        assert_eq!(result["svg"], "<svg></svg>");

        let bad = session.call_whiteboard_tool("unknown_tool", json!({}));
        assert!(matches!(
            bad,
            Err(BridgeError::Rpc {
                code: METHOD_NOT_FOUND,
                ..
            })
        ));

        browser_handle.join().unwrap();
    }

    #[test]
    fn test_whiteboard_tool_definitions_complete() {
        let defs = whiteboard_tool_definitions();
        assert_eq!(defs.len(), 8);
        assert_eq!(WHITEBOARD_BRIDGE_TOOLS.len(), 8);
        for name in WHITEBOARD_BRIDGE_TOOLS {
            assert!(is_whiteboard_bridge_tool(name));
            assert!(defs.iter().any(|d| d["name"] == name));
        }
        assert!(!is_whiteboard_bridge_tool("read_file"));
    }

    #[test]
    fn test_marketplace_and_install_tool_schemas() {
        let defs = whiteboard_tool_definitions();
        let browse = defs
            .iter()
            .find(|d| d["name"] == "browse_whiteboard_marketplace")
            .expect("browse_whiteboard_marketplace definition");
        let props = &browse["inputSchema"]["properties"];
        assert_eq!(props["query"]["type"], "string");
        assert_eq!(props["category"]["type"], "string");
        assert_eq!(
            props["source"]["enum"],
            json!(["all", "local", "marketplace"])
        );
        assert_eq!(props["source"]["default"], "all");
        assert_eq!(props["limit"]["type"], "integer");
        assert_eq!(props["limit"]["minimum"], 1);
        assert_eq!(props["limit"]["maximum"], 50);
        assert_eq!(props["limit"]["default"], 20);
        assert!(browse["inputSchema"].get("required").is_none());
        let browse_desc = browse["description"].as_str().unwrap();
        assert!(browse_desc.contains("ready: true"));
        assert!(browse_desc.contains("ready: false"));

        let install = defs
            .iter()
            .find(|d| d["name"] == "install_whiteboard_library")
            .expect("install_whiteboard_library definition");
        let props = &install["inputSchema"]["properties"];
        assert_eq!(props["libraryUrl"]["type"], "string");
        assert_eq!(props["category"]["type"], "string");
        assert_eq!(install["inputSchema"]["required"], json!(["libraryUrl"]));
        let url_desc = props["libraryUrl"]["description"].as_str().unwrap();
        assert!(url_desc.contains("https://libraries.excalidraw.com/libraries/"));
        assert!(
            url_desc.contains("https://raw.githubusercontent.com/excalidraw/excalidraw-libraries/")
        );
        assert!(install["description"]
            .as_str()
            .unwrap()
            .contains("insert_whiteboard_stencil"));
    }

    #[test]
    fn test_slowloris_handshake_deadline_and_non_blocking_accept() {
        let mut cfg = BridgeConfig::new(0).unwrap();
        cfg.io_timeout = Some(Duration::from_millis(50));
        let bridge = LoopbackBridge::bind(cfg).unwrap();
        let addr = bridge.local_addr();
        let cfg_clone = bridge.config().clone();

        // 1. Direct Slowloris deadline test: client sends partial request and stalls.
        let slow_client = thread::spawn(move || {
            let mut s = TcpStream::connect(addr).unwrap();
            s.write_all(b"GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\n")
                .unwrap();
            s.flush().unwrap();
            let mut buf = String::new();
            let _ = s.read_to_string(&mut buf);
            buf
        });

        let (stream, _) = bridge.listener.accept().unwrap();
        stream
            .set_read_timeout(Some(Duration::from_millis(40)))
            .unwrap();
        let err =
            accept_websocket_upgrade_with_deadline(stream, &cfg_clone, Duration::from_millis(120))
                .err()
                .expect("slowloris handshake must time out");
        assert!(err.to_string().contains("timed out"), "unexpected: {err}");
        let raw_resp = slow_client.join().unwrap();
        assert!(
            raw_resp.starts_with("HTTP/1.1 408"),
            "expected 408, got: {raw_resp}"
        );

        // 2. Non-blocking BridgeHandle accept loop: an idle slow TCP peer does not block
        //    subsequent legitimate browser handshakes or BridgeHandle::drop().
        let handle = BridgeHandle::start(0).unwrap();
        let h_addr = handle.local_addr();
        let h_token = handle.pairing_token().to_string();

        let _idle_slow = TcpStream::connect(h_addr).unwrap();
        let mut legit = TcpStream::connect(h_addr).unwrap();
        let (status, _) = perform_client_handshake(
            &mut legit,
            &format!("/ws?token={h_token}"),
            Some("http://127.0.0.1:5173"),
            None,
            None,
            "dGhlIHNhbXBsZSBub25jZQ==",
        );
        assert_eq!(status, 101);
        drop(handle);
    }

    #[test]
    fn test_missing_duplicate_and_non_loopback_host_rejected() {
        let cfg = BridgeConfig::new(0).unwrap();
        let bridge = LoopbackBridge::bind(cfg).unwrap();
        let addr = bridge.local_addr();
        let token = bridge.pairing_token().to_string();

        let cases = [
            (
                "missing_host",
                format!(
                    "GET /ws?token={token} HTTP/1.1\r\nOrigin: http://127.0.0.1:5173\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n"
                ),
                "HTTP/1.1 400",
            ),
            (
                "duplicate_host",
                format!(
                    "GET /ws?token={token} HTTP/1.1\r\nHost: 127.0.0.1\r\nHost: localhost\r\nOrigin: http://127.0.0.1:5173\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n"
                ),
                "HTTP/1.1 403",
            ),
            (
                "evil_host",
                format!(
                    "GET /ws?token={token} HTTP/1.1\r\nHost: evil.attacker.example\r\nOrigin: http://127.0.0.1:5173\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n"
                ),
                "HTTP/1.1 403",
            ),
        ];

        for (label, raw_req, expected_prefix) in cases {
            let client = thread::spawn(move || {
                let mut stream = TcpStream::connect(addr).unwrap();
                stream.write_all(raw_req.as_bytes()).unwrap();
                stream.flush().unwrap();
                let mut resp = String::new();
                let _ = stream.read_to_string(&mut resp);
                resp
            });
            assert!(bridge.accept_session().is_err(), "{label} must be rejected");
            let resp = client.join().unwrap();
            assert!(
                resp.starts_with(expected_prefix),
                "{label}: expected {expected_prefix}, got: {resp}"
            );
        }
    }

    fn connect_ws_client(addr: SocketAddr, origin: &str, token: &str) -> TcpStream {
        let mut stream = TcpStream::connect(addr).expect("connect loopback bridge");
        stream
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        stream
            .set_write_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        let (status, _) = perform_client_handshake(
            &mut stream,
            &format!("/ws?token={token}"),
            Some(origin),
            None,
            None,
            "dGhlIHNhbXBsZSBub25jZQ==",
        );
        assert_eq!(status, 101);
        stream
    }

    fn read_ws_json(stream: &mut TcpStream) -> Value {
        loop {
            let frame = read_ws_frame(stream, 1024 * 1024).expect("read ws frame");
            match frame.opcode {
                WsOpcode::Ping => {
                    write_ws_frame(stream, WsOpcode::Pong, &frame.payload, Some([1, 2, 3, 4]))
                        .unwrap();
                }
                WsOpcode::Text => {
                    return serde_json::from_slice(&frame.payload).expect("valid json text frame");
                }
                other => panic!("unexpected ws opcode: {other:?}"),
            }
        }
    }

    #[test]
    fn test_validate_static_pairing_token_normalization_and_rejections() {
        let upper = "0123456789ABCDEF".repeat(4);
        let lower = "0123456789abcdef".repeat(4);
        assert_eq!(validate_static_pairing_token(&upper).unwrap(), lower);

        for bad in [
            "",
            "abc",
            &"a".repeat(63),
            &"a".repeat(65),
            &format!(" {}", "a".repeat(63)),
            &format!("{}g", "a".repeat(63)),
        ] {
            let err = validate_static_pairing_token(bad).unwrap_err();
            assert!(matches!(err, BridgeError::InvalidConfig(_)));
        }
    }

    #[test]
    fn test_multi_client_workspace_sync_resync_ping_pong_and_reconnect_catchup() {
        let upper = "A1B2C3D4E5F60718".repeat(4);
        let lower = upper.to_ascii_lowercase();
        let cfg = BridgeConfig::with_static_token(0, &upper).unwrap();
        let handle = BridgeHandle::start_with_config(cfg).unwrap();
        assert_eq!(handle.pairing_token(), lower);
        let addr = handle.local_addr();

        let mut c1 = connect_ws_client(addr, "http://127.0.0.1:5173", &lower);
        let c1_connect = read_ws_json(&mut c1);
        assert_eq!(c1_connect["method"], "workspace/sync");
        assert_eq!(c1_connect["params"]["reason"], "connect");
        assert_eq!(c1_connect["params"]["seq"], 0);

        let mut c2 = connect_ws_client(addr, "http://localhost:5173", &lower);
        let c2_connect = read_ws_json(&mut c2);
        assert_eq!(c2_connect["method"], "workspace/sync");
        assert_eq!(c2_connect["params"]["reason"], "connect");
        assert_eq!(handle.connected_client_count(), 2);

        // Ping -> Pong on c1 via dedicated reader thread.
        let mask = [0x21, 0x43, 0x65, 0x87];
        write_ws_frame(&mut c1, WsOpcode::Ping, b"alive", Some(mask)).unwrap();
        let pong = read_ws_frame(&mut c1, 4096).unwrap();
        assert_eq!(pong.opcode, WsOpcode::Pong);
        assert_eq!(pong.payload, b"alive");

        // Publish mutation 1 -> both clients receive seq 1.
        let tab1 = WorkspaceTabSnapshot {
            mcp_tab_id: "t1".to_string(),
            name: "main.rs".to_string(),
            language: "rust".to_string(),
            content: "fn main() {}".to_string(),
            path: None,
            relative_path: None,
            dirty: false,
            revision: 1,
        };
        handle.publish_workspace_mutation(
            "open_tab",
            Some("open"),
            Some("Opened main.rs"),
            Some("t1".to_string()),
            Vec::new(),
            vec![tab1],
        );

        let m1_c1 = read_ws_json(&mut c1);
        let m1_c2 = read_ws_json(&mut c2);
        assert_eq!(m1_c1["params"]["seq"], 1);
        assert_eq!(m1_c1["params"]["reason"], "tool_mutation");
        assert_eq!(m1_c1["params"]["tool"], "open_tab");
        assert_eq!(m1_c1["params"]["tabs"][0]["mcpTabId"], "t1");
        assert_eq!(m1_c2["params"]["seq"], 1);

        // Close c1 cleanly; only c1 is removed, c2 remains connected.
        write_ws_frame(&mut c1, WsOpcode::Close, &1000u16.to_be_bytes(), Some(mask)).unwrap();
        let close_ack = read_ws_frame(&mut c1, 4096).unwrap();
        assert_eq!(close_ack.opcode, WsOpcode::Close);
        drop(c1);

        for _ in 0..50 {
            if handle.connected_client_count() == 1 {
                break;
            }
            thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(handle.connected_client_count(), 1);
        assert!(handle.is_client_connected());

        // Publish mutation 2 while c1 is disconnected; c2 receives seq 2.
        let tab2 = WorkspaceTabSnapshot {
            mcp_tab_id: "t1".to_string(),
            name: "lib.rs".to_string(),
            language: "rust".to_string(),
            content: "pub fn ok() {}".to_string(),
            path: None,
            relative_path: None,
            dirty: true,
            revision: 2,
        };
        handle.publish_workspace_mutation(
            "rename_tab",
            Some("rename"),
            Some("Renamed t1 to lib.rs"),
            Some("t1".to_string()),
            Vec::new(),
            vec![tab2],
        );
        let m2_c2 = read_ws_json(&mut c2);
        assert_eq!(m2_c2["params"]["seq"], 2);
        assert_eq!(m2_c2["params"]["tabs"][0]["name"], "lib.rs");

        // Reconnect c1 -> immediately catches up via `connect` with seq 2.
        let mut c1_re = connect_ws_client(addr, "http://127.0.0.1:5173", &lower);
        let catchup = read_ws_json(&mut c1_re);
        assert_eq!(catchup["method"], "workspace/sync");
        assert_eq!(catchup["params"]["reason"], "connect");
        assert_eq!(catchup["params"]["seq"], 2);
        assert_eq!(catchup["params"]["tabs"][0]["name"], "lib.rs");
        assert_eq!(catchup["params"]["tabs"][0]["content"], "pub fn ok() {}");

        // Client-to-server `sync_workspace` JSON-RPC request -> replies with latest snapshot (`resync`).
        let resync_req = json!({
            "jsonrpc": "2.0",
            "id": 99,
            "method": "sync_workspace",
            "params": {}
        });
        let req_bytes = serde_json::to_vec(&resync_req).unwrap();
        write_ws_frame(&mut c1_re, WsOpcode::Text, &req_bytes, Some(mask)).unwrap();
        let resync_resp = read_ws_json(&mut c1_re);
        assert_eq!(resync_resp["id"], 99);
        assert_eq!(resync_resp["result"]["seq"], 2);
        assert_eq!(resync_resp["result"]["reason"], "resync");
        assert_eq!(resync_resp["result"]["tabs"][0]["name"], "lib.rs");

        // call_tool routes to most recently connected client (c1_re).
        let c1_re_clone = c1_re.try_clone().unwrap();
        let responder = thread::spawn(move || {
            let mut s = c1_re_clone;
            let rpc_req = read_ws_json(&mut s);
            assert_eq!(rpc_req["method"], "read_whiteboard");
            let rpc_resp = json!({
                "jsonrpc": "2.0",
                "id": rpc_req["id"],
                "result": { "routedTo": "latest-client" }
            });
            let txt = serde_json::to_vec(&rpc_resp).unwrap();
            write_ws_frame(&mut s, WsOpcode::Text, &txt, Some(mask)).unwrap();
        });
        let tool_res = handle.call_tool("read_whiteboard", json!({})).unwrap();
        assert_eq!(tool_res["routedTo"], "latest-client");
        responder.join().unwrap();
    }

    #[test]
    fn test_bridge_handle_call_tool_forwards_marketplace_and_install_tools() {
        let handle = BridgeHandle::start(0).unwrap();
        let addr = handle.local_addr();
        let token = handle.pairing_token().to_string();

        let mut browser = connect_ws_client(addr, "http://127.0.0.1:5173", &token);
        let connect = read_ws_json(&mut browser);
        assert_eq!(connect["method"], "workspace/sync");
        assert_eq!(connect["params"]["reason"], "connect");
        for _ in 0..50 {
            if handle.is_client_connected() {
                break;
            }
            thread::sleep(Duration::from_millis(10));
        }
        assert!(handle.is_client_connected());

        let mask = [0x5A, 0x6B, 0x7C, 0x8D];
        let responder = thread::spawn(move || {
            let mut seen = Vec::new();
            for _ in 0..2 {
                let req = read_ws_json(&mut browser);
                assert_eq!(req["jsonrpc"], "2.0");
                let method = req["method"].as_str().unwrap().to_string();
                let result = match method.as_str() {
                    "browse_whiteboard_marketplace" => json!({
                        "echo": req["params"],
                        "items": [
                            { "id": "starter-flowchart", "ready": true },
                            { "id": "aws-architecture", "ready": false }
                        ]
                    }),
                    "install_whiteboard_library" => json!({
                        "installed": true,
                        "echo": req["params"]
                    }),
                    other => panic!("unexpected bridge method {other}"),
                };
                let resp = json!({ "jsonrpc": "2.0", "id": req["id"], "result": result });
                let txt = serde_json::to_vec(&resp).unwrap();
                write_ws_frame(&mut browser, WsOpcode::Text, &txt, Some(mask)).unwrap();
                seen.push(method);
            }
            seen
        });

        let browse = handle
            .call_tool(
                "browse_whiteboard_marketplace",
                json!({"query": "aws", "source": "marketplace", "limit": 5}),
            )
            .expect("browse_whiteboard_marketplace forwards over loopback");
        assert_eq!(browse["echo"]["query"], "aws");
        assert_eq!(browse["echo"]["source"], "marketplace");
        assert_eq!(browse["echo"]["limit"], 5);
        assert_eq!(browse["items"][0]["ready"], true);
        assert_eq!(browse["items"][1]["ready"], false);

        let lib_url = "https://raw.githubusercontent.com/excalidraw/excalidraw-libraries/main/libraries/aws.excalidrawlib";
        let installed = handle
            .call_tool(
                "install_whiteboard_library",
                json!({"libraryUrl": lib_url, "category": "Cloud"}),
            )
            .expect("install_whiteboard_library forwards over loopback");
        assert_eq!(installed["installed"], true);
        assert_eq!(installed["echo"]["libraryUrl"], lib_url);
        assert_eq!(installed["echo"]["category"], "Cloud");

        let seen = responder.join().unwrap();
        assert_eq!(
            seen,
            vec![
                "browse_whiteboard_marketplace".to_string(),
                "install_whiteboard_library".to_string()
            ]
        );
    }

    #[test]
    fn test_bridge_enforces_max_8_clients() {
        let handle = BridgeHandle::start(0).unwrap();
        let addr = handle.local_addr();
        let token = handle.pairing_token().to_string();

        let mut clients = Vec::new();
        for _ in 0..MAX_BRIDGE_CLIENTS {
            let mut s = connect_ws_client(addr, "http://127.0.0.1:5173", &token);
            let msg = read_ws_json(&mut s);
            assert_eq!(msg["params"]["reason"], "connect");
            clients.push(s);
        }
        assert_eq!(handle.connected_client_count(), MAX_BRIDGE_CLIENTS);

        // 9th client rejected with HTTP 503.
        let mut extra = TcpStream::connect(addr).unwrap();
        let (status, _) = perform_client_handshake(
            &mut extra,
            &format!("/ws?token={token}"),
            Some("http://127.0.0.1:5173"),
            None,
            None,
            "dGhlIHNhbXBsZSBub25jZQ==",
        );
        assert_eq!(status, 503);
        assert_eq!(handle.connected_client_count(), MAX_BRIDGE_CLIENTS);

        // Dropping one client frees a slot.
        drop(clients.pop());
        for _ in 0..50 {
            if handle.connected_client_count() == MAX_BRIDGE_CLIENTS - 1 {
                break;
            }
            thread::sleep(Duration::from_millis(10));
        }
        let mut replacement = connect_ws_client(addr, "http://127.0.0.1:5173", &token);
        let msg = read_ws_json(&mut replacement);
        assert_eq!(msg["params"]["reason"], "connect");
        assert_eq!(handle.connected_client_count(), MAX_BRIDGE_CLIENTS);
    }

    #[test]
    fn test_http_upgrade_smuggling_duplicate_headers_rejected() {
        let cfg = BridgeConfig::new(0).unwrap();
        let bridge = LoopbackBridge::bind(cfg).unwrap();
        let addr = bridge.local_addr();
        let token = bridge.pairing_token().to_string();

        let cases = [
            (
                "duplicate_upgrade",
                format!(
                    "GET /ws?token={token} HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: http://127.0.0.1:5173\r\nUpgrade: websocket\r\nUpgrade: h2c\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n"
                ),
                "HTTP/1.1 400",
            ),
            (
                "duplicate_connection",
                format!(
                    "GET /ws?token={token} HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: http://127.0.0.1:5173\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nConnection: close\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n"
                ),
                "HTTP/1.1 400",
            ),
            (
                "duplicate_ws_key",
                format!(
                    "GET /ws?token={token} HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: http://127.0.0.1:5173\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==\r\nSec-WebSocket-Version: 13\r\n\r\n"
                ),
                "HTTP/1.1 400",
            ),
            (
                "duplicate_authorization",
                format!(
                    "GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: http://127.0.0.1:5173\r\nAuthorization: Bearer {token}\r\nAuthorization: Bearer {token}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n"
                ),
                "HTTP/1.1 401",
            ),
            (
                "duplicate_x_mcp_token",
                format!(
                    "GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: http://127.0.0.1:5173\r\nX-MCP-Token: {token}\r\nX-MCP-Token: {token}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n"
                ),
                "HTTP/1.1 401",
            ),
            (
                "transfer_encoding_smuggling",
                format!(
                    "GET /ws?token={token} HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: http://127.0.0.1:5173\r\nTransfer-Encoding: chunked\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n"
                ),
                "HTTP/1.1 400",
            ),
            (
                "nonzero_content_length",
                format!(
                    "GET /ws?token={token} HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: http://127.0.0.1:5173\r\nContent-Length: 10\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n"
                ),
                "HTTP/1.1 400",
            ),
            (
                "header_name_space_before_colon",
                format!(
                    "GET /ws?token={token} HTTP/1.1\r\nHost : 127.0.0.1\r\nOrigin: http://127.0.0.1:5173\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n"
                ),
                "HTTP/1.1 400",
            ),
            (
                "invalid_host_port_zero",
                format!(
                    "GET /ws?token={token} HTTP/1.1\r\nHost: 127.0.0.1:0\r\nOrigin: http://127.0.0.1:5173\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n"
                ),
                "HTTP/1.1 403",
            ),
        ];

        for (label, raw_req, expected_prefix) in cases {
            let client = thread::spawn(move || {
                let mut stream = TcpStream::connect(addr).unwrap();
                stream.write_all(raw_req.as_bytes()).unwrap();
                stream.flush().unwrap();
                let mut resp = String::new();
                let _ = stream.read_to_string(&mut resp);
                resp
            });
            assert!(bridge.accept_session().is_err(), "{label} must be rejected");
            let resp = client.join().unwrap();
            assert!(
                resp.starts_with(expected_prefix),
                "{label}: expected {expected_prefix}, got: {resp}"
            );
        }
    }
}
