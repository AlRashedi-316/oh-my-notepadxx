//! Sandboxed script runner, keystroke macro playback, 5s watchdog, and OS kernel confinement.

use crate::macros::{MacroAction, MacroKind, MacroRecord};
use crate::DesktopError;
use notepadxx_core::buffer::OxideBuffer;
use serde::{Deserialize, Serialize};
use std::cmp::Ordering as CmpOrdering;
use std::collections::HashSet;
use std::env;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::{Duration, Instant};

/// Default script execution watchdog timeout (5 seconds).
pub const DEFAULT_SCRIPT_TIMEOUT_MS: u64 = 5_000;

/// Maximum allowed `repeat(N)` count in scripts and keystroke macros.
pub const MAX_REPEAT_COUNT: usize = 10_000;

/// Maximum allowed nesting depth for `repeat()` / `while` blocks in scripts.
pub const MAX_SCRIPT_NESTING_DEPTH: usize = 16;

/// Maximum cumulative operations allowed across all nested `repeat()` blocks in one script run.
pub const MAX_TOTAL_SCRIPT_OPS: usize = 50_000;

/// Maximum allowed buffer size (64 MiB) during script and macro execution.
pub const MAX_SCRIPT_OUTPUT_BYTES: usize = 64 * 1024 * 1024;

/// Maximum allowed JSON payload size (128 MiB) exchanged over sandbox worker stdio IPC.
pub const MAX_WORKER_IPC_BYTES: usize = 128 * 1024 * 1024;

/// Maximum stderr bytes captured from a sandbox worker process (1 MiB).
const MAX_WORKER_STDERR_BYTES: usize = 1024 * 1024;

const RESTRICTED_APIS: &[&str] = &[
    "fetch",
    "XMLHttpRequest",
    "WebSocket",
    "Function",
    "eval",
    "importScripts",
    "std::fs",
    "std::net",
    "Command",
];

/// Kernel or process-level confinement applied to the sandbox worker.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum SandboxStatus {
    SeccompApplied { syscalls_allowed: usize },
    PledgeApplied,
    SubprocessIsolated,
}

/// Request sent over `stdin` to the `--sandbox-worker` subprocess.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SandboxWorkerRequest {
    pub text: String,
    pub script_code: String,
    pub self_test_blocked_syscalls: bool,
}

/// JSON response emitted on `stdout` by the `--sandbox-worker` subprocess.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SandboxWorkerResponse {
    pub ok: bool,
    pub output: Option<String>,
    pub error: Option<String>,
    pub sandbox_status: SandboxStatus,
    pub blocked_fs_open: Option<bool>,
    pub blocked_net_connect: Option<bool>,
}

/// Completed sandboxed execution report returned to `DesktopShell` and callers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SandboxExecutionReport {
    pub output: String,
    pub sandbox_status: SandboxStatus,
    pub elapsed_ms: u64,
    pub blocked_fs_open: Option<bool>,
    pub blocked_net_connect: Option<bool>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CaseMode {
    Upper,
    Lower,
    Title,
    Camel,
    Kebab,
    Snake,
}

#[derive(Debug, Clone)]
enum ScriptStmt {
    TrimLines {
        leading: bool,
        trailing: bool,
    },
    FormatJson {
        indent: usize,
    },
    TransformCase {
        mode: CaseMode,
    },
    SortLines {
        descending: bool,
        case_insensitive: bool,
        numeric: bool,
    },
    DeduplicateLines {
        case_sensitive: bool,
    },
    Replace {
        old: String,
        new: String,
    },
    Repeat {
        count: usize,
        body: Vec<ScriptStmt>,
    },
    WhileTrue {
        body: Vec<ScriptStmt>,
    },
}

#[cfg(target_os = "linux")]
#[allow(non_camel_case_types)]
mod linux_seccomp {
    use super::SandboxStatus;
    use crate::DesktopError;

    const BPF_LD_W_ABS: u16 = 0x20;
    const BPF_JMP_JEQ_K: u16 = 0x15;
    const BPF_RET_K: u16 = 0x06;
    const SECCOMP_RET_ALLOW: u32 = 0x7fff_0000;
    const SECCOMP_RET_ERRNO_EPERM: u32 = 0x0005_0000 | (libc::EPERM as u32);
    const SECCOMP_DATA_NR_OFFSET: u32 = 0;
    const SECCOMP_DATA_ARCH_OFFSET: u32 = 4;

    #[cfg(target_arch = "x86_64")]
    const AUDIT_ARCH_CURRENT: Option<u32> = Some(0xc000_003e);
    #[cfg(target_arch = "aarch64")]
    const AUDIT_ARCH_CURRENT: Option<u32> = Some(0xc000_00b7);
    #[cfg(not(any(target_arch = "x86_64", target_arch = "aarch64")))]
    const AUDIT_ARCH_CURRENT: Option<u32> = None;

    const fn bpf_stmt(code: u16, k: u32) -> libc::sock_filter {
        libc::sock_filter {
            code,
            jt: 0,
            jf: 0,
            k,
        }
    }

    const fn bpf_jump(code: u16, k: u32, jt: u8, jf: u8) -> libc::sock_filter {
        libc::sock_filter { code, jt, jf, k }
    }

    fn allowed_syscalls() -> Vec<u32> {
        let mut list = vec![
            libc::SYS_read as u32,
            libc::SYS_write as u32,
            libc::SYS_close as u32,
            libc::SYS_lseek as u32,
            libc::SYS_brk as u32,
            libc::SYS_mmap as u32,
            libc::SYS_mprotect as u32,
            libc::SYS_munmap as u32,
            libc::SYS_mremap as u32,
            libc::SYS_madvise as u32,
            libc::SYS_futex as u32,
            libc::SYS_set_robust_list as u32,
            libc::SYS_rt_sigaction as u32,
            libc::SYS_rt_sigprocmask as u32,
            libc::SYS_rt_sigreturn as u32,
            libc::SYS_sigaltstack as u32,
            libc::SYS_sched_getaffinity as u32,
            libc::SYS_sched_yield as u32,
            libc::SYS_clock_gettime as u32,
            libc::SYS_getrandom as u32,
            libc::SYS_getpid as u32,
            libc::SYS_gettid as u32,
            libc::SYS_ppoll as u32,
            libc::SYS_exit as u32,
            libc::SYS_exit_group as u32,
        ];
        #[cfg(target_arch = "x86_64")]
        {
            list.push(libc::SYS_fstat as u32);
            list.push(libc::SYS_poll as u32);
        }
        #[cfg(target_arch = "aarch64")]
        {
            list.push(libc::SYS_fstat as u32);
        }
        list
    }

    pub fn apply() -> Result<SandboxStatus, DesktopError> {
        // SAFETY: PR_SET_NO_NEW_PRIVS has no pointer arguments and is required before unprivileged seccomp.
        let rc = unsafe {
            libc::prctl(
                libc::PR_SET_NO_NEW_PRIVS,
                1 as libc::c_ulong,
                0 as libc::c_ulong,
                0 as libc::c_ulong,
                0 as libc::c_ulong,
            )
        };
        if rc != 0 {
            return Err(DesktopError::SandboxError(format!(
                "prctl(PR_SET_NO_NEW_PRIVS) failed: {}",
                std::io::Error::last_os_error()
            )));
        }

        let Some(arch) = AUDIT_ARCH_CURRENT else {
            return Ok(SandboxStatus::SubprocessIsolated);
        };

        let syscalls = allowed_syscalls();
        let syscalls_allowed = syscalls.len();

        let mut filter = Vec::with_capacity(syscalls_allowed + 6);
        // Load seccomp_data.arch and reject mismatched architectures with EPERM.
        filter.push(bpf_stmt(BPF_LD_W_ABS, SECCOMP_DATA_ARCH_OFFSET));
        filter.push(bpf_jump(BPF_JMP_JEQ_K, arch, 1, 0));
        filter.push(bpf_stmt(BPF_RET_K, SECCOMP_RET_ERRNO_EPERM));
        // Load seccomp_data.nr.
        filter.push(bpf_stmt(BPF_LD_W_ABS, SECCOMP_DATA_NR_OFFSET));

        for (idx, nr) in syscalls.iter().enumerate() {
            let remaining = syscalls_allowed - 1 - idx;
            let jump_to_allow = u8::try_from(remaining + 1)
                .map_err(|_| DesktopError::SandboxError("seccomp filter too large".to_string()))?;
            filter.push(bpf_jump(BPF_JMP_JEQ_K, *nr, jump_to_allow, 0));
        }

        // Default deny with EPERM; allow target sits right after default deny.
        filter.push(bpf_stmt(BPF_RET_K, SECCOMP_RET_ERRNO_EPERM));
        filter.push(bpf_stmt(BPF_RET_K, SECCOMP_RET_ALLOW));

        let prog_len = u16::try_from(filter.len())
            .map_err(|_| DesktopError::SandboxError("seccomp prog length overflow".to_string()))?;
        let prog = libc::sock_fprog {
            len: prog_len,
            filter: filter.as_mut_ptr(),
        };

        // SAFETY: `prog` points to a valid static-layout `sock_filter` array for the duration of `prctl`.
        let seccomp_rc = unsafe {
            libc::prctl(
                libc::PR_SET_SECCOMP,
                libc::SECCOMP_MODE_FILTER as libc::c_ulong,
                (&raw const prog) as libc::c_ulong,
                0 as libc::c_ulong,
                0 as libc::c_ulong,
            )
        };
        if seccomp_rc != 0 {
            return Err(DesktopError::SandboxError(format!(
                "prctl(PR_SET_SECCOMP) failed: {}",
                std::io::Error::last_os_error()
            )));
        }

        Ok(SandboxStatus::SeccompApplied { syscalls_allowed })
    }
}

/// Applies OS-level process confinement (`seccomp-bpf` on Linux, `pledge` on OpenBSD).
pub fn apply_os_sandbox() -> Result<SandboxStatus, DesktopError> {
    #[cfg(target_os = "linux")]
    {
        linux_seccomp::apply()
    }
    #[cfg(target_os = "openbsd")]
    {
        let promises = b"stdio\0";
        // SAFETY: `promises` is a NUL-terminated static byte slice and `execpromises` is null.
        let rc =
            unsafe { libc::pledge(promises.as_ptr() as *const libc::c_char, std::ptr::null()) };
        if rc != 0 {
            return Err(DesktopError::SandboxError(format!(
                "pledge(\"stdio\") failed: {}",
                io::Error::last_os_error()
            )));
        }
        Ok(SandboxStatus::PledgeApplied)
    }
    #[cfg(not(any(target_os = "linux", target_os = "openbsd")))]
    {
        Ok(SandboxStatus::SubprocessIsolated)
    }
}

fn write_worker_response(resp: &SandboxWorkerResponse) -> io::Result<()> {
    let mut stdout = io::stdout().lock();
    serde_json::to_writer(&mut stdout, resp)?;
    stdout.flush()
}

fn read_bounded_bytes(mut reader: impl Read, max_bytes: usize, label: &str) -> io::Result<Vec<u8>> {
    let mut buf = Vec::new();
    let limit = (max_bytes as u64).saturating_add(1);
    reader.by_ref().take(limit).read_to_end(&mut buf)?;
    if buf.len() > max_bytes {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!("{label} exceeded maximum allowed IPC size ({max_bytes} bytes)"),
        ));
    }
    Ok(buf)
}

/// Executes a sandbox worker cycle reading a JSON `SandboxWorkerRequest` from `stdin`.
pub fn run_worker_stdio() -> i32 {
    // Apply OS confinement before reading or parsing untrusted stdin.
    let sandbox_status = match apply_os_sandbox() {
        Ok(status) => status,
        Err(err) => {
            let resp = SandboxWorkerResponse {
                ok: false,
                output: None,
                error: Some(err.to_string()),
                sandbox_status: SandboxStatus::SubprocessIsolated,
                blocked_fs_open: None,
                blocked_net_connect: None,
            };
            let _ = write_worker_response(&resp);
            return 1;
        }
    };

    let raw_bytes = match read_bounded_bytes(io::stdin(), MAX_WORKER_IPC_BYTES, "Worker stdin") {
        Ok(bytes) => bytes,
        Err(err) => {
            let resp = SandboxWorkerResponse {
                ok: false,
                output: None,
                error: Some(format!("Failed to read worker stdin: {err}")),
                sandbox_status,
                blocked_fs_open: None,
                blocked_net_connect: None,
            };
            let _ = write_worker_response(&resp);
            return 1;
        }
    };

    let req: SandboxWorkerRequest = match serde_json::from_slice(&raw_bytes) {
        Ok(parsed) => parsed,
        Err(err) => {
            let resp = SandboxWorkerResponse {
                ok: false,
                output: None,
                error: Some(format!("Invalid worker request JSON: {err}")),
                sandbox_status,
                blocked_fs_open: None,
                blocked_net_connect: None,
            };
            let _ = write_worker_response(&resp);
            return 1;
        }
    };

    let (blocked_fs_open, blocked_net_connect) = if req.self_test_blocked_syscalls {
        #[cfg(target_os = "openbsd")]
        {
            // Violating `pledge("stdio")` sends SIGABRT on OpenBSD; skip in-process probes.
            (None, None)
        }
        #[cfg(not(target_os = "openbsd"))]
        {
            let fs_blocked = match std::fs::File::open("/etc/hosts") {
                Err(err) => err.kind() == io::ErrorKind::PermissionDenied,
                Ok(_) => false,
            };
            let net_blocked = match std::net::TcpStream::connect("127.0.0.1:9") {
                Err(err) => err.kind() == io::ErrorKind::PermissionDenied,
                Ok(_) => false,
            };
            (Some(fs_blocked), Some(net_blocked))
        }
    } else {
        (None, None)
    };

    let resp = match execute_script_in_memory(&req.text, &req.script_code, None) {
        Ok(output) => SandboxWorkerResponse {
            ok: true,
            output: Some(output),
            error: None,
            sandbox_status,
            blocked_fs_open,
            blocked_net_connect,
        },
        Err(err) => SandboxWorkerResponse {
            ok: false,
            output: None,
            error: Some(err.to_string()),
            sandbox_status,
            blocked_fs_open,
            blocked_net_connect,
        },
    };

    if write_worker_response(&resp).is_err() {
        return 1;
    }
    if resp.ok {
        0
    } else {
        1
    }
}

/// Resolves the `notepadxx-oxide` executable path for spawning `--sandbox-worker`.
pub fn resolve_worker_exe() -> Result<PathBuf, DesktopError> {
    let current = env::current_exe().map_err(|err| {
        DesktopError::SandboxError(format!("Failed to locate current executable: {err}"))
    })?;
    let bin_name = if cfg!(windows) {
        "notepadxx-oxide.exe"
    } else {
        "notepadxx-oxide"
    };

    let is_current_bin = current
        .file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|name| name == bin_name);
    if is_current_bin {
        return Ok(current);
    }

    if let Some(dir) = current.parent() {
        let same_dir = dir.join(bin_name);
        if same_dir.is_file() {
            return Ok(same_dir);
        }
        if dir.file_name().and_then(|n| n.to_str()) == Some("deps") {
            if let Some(parent_dir) = dir.parent() {
                let target_bin = parent_dir.join(bin_name);
                if target_bin.is_file() {
                    return Ok(target_bin);
                }
            }
        }
    }

    Ok(current)
}

/// Runs `script_code` in an OS-isolated `--sandbox-worker` subprocess with a watchdog timeout.
pub fn run_script_sandboxed(
    text: &str,
    script_code: &str,
    timeout: Duration,
    cancel: Option<&AtomicBool>,
) -> Result<SandboxExecutionReport, DesktopError> {
    let exe = resolve_worker_exe()?;
    run_script_sandboxed_with_worker(&exe, text, script_code, timeout, cancel, false)
}

/// Runs `script_code` using an explicit `--sandbox-worker` executable path and optional syscall probe.
pub fn run_script_sandboxed_with_worker(
    worker_exe: &Path,
    text: &str,
    script_code: &str,
    timeout: Duration,
    cancel: Option<&AtomicBool>,
    self_test_blocked_syscalls: bool,
) -> Result<SandboxExecutionReport, DesktopError> {
    if cancel.is_some_and(|flag| flag.load(Ordering::SeqCst)) {
        return Err(DesktopError::ScriptAborted);
    }
    ensure_within_output_limit(text.len())?;

    let req = SandboxWorkerRequest {
        text: text.to_string(),
        script_code: script_code.to_string(),
        self_test_blocked_syscalls,
    };
    let req_bytes = serde_json::to_vec(&req)?;
    if req_bytes.len() > MAX_WORKER_IPC_BYTES {
        return Err(DesktopError::SandboxError(format!(
            "Worker request exceeded maximum allowed IPC size ({MAX_WORKER_IPC_BYTES} bytes)"
        )));
    }

    let effective_timeout = if timeout.is_zero() {
        Duration::from_millis(DEFAULT_SCRIPT_TIMEOUT_MS)
    } else {
        timeout
    };

    let started = Instant::now();
    let mut child = Command::new(worker_exe)
        .arg("--sandbox-worker")
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|err| {
            DesktopError::SandboxError(format!("Failed to spawn sandbox worker: {err}"))
        })?;

    let Some(mut stdin) = child.stdin.take() else {
        let _ = child.kill();
        let _ = child.wait();
        return Err(DesktopError::SandboxError(
            "Missing sandbox worker stdin pipe".to_string(),
        ));
    };
    let Some(stdout_pipe) = child.stdout.take() else {
        drop(stdin);
        let _ = child.kill();
        let _ = child.wait();
        return Err(DesktopError::SandboxError(
            "Missing sandbox worker stdout pipe".to_string(),
        ));
    };
    let Some(stderr_pipe) = child.stderr.take() else {
        drop(stdin);
        drop(stdout_pipe);
        let _ = child.kill();
        let _ = child.wait();
        return Err(DesktopError::SandboxError(
            "Missing sandbox worker stderr pipe".to_string(),
        ));
    };

    let writer_handle = thread::spawn(move || {
        let _ = stdin.write_all(&req_bytes);
        let _ = stdin.flush();
    });

    let stdout_handle = thread::spawn(move || -> io::Result<Vec<u8>> {
        read_bounded_bytes(stdout_pipe, MAX_WORKER_IPC_BYTES, "Worker stdout")
    });

    let stderr_handle = thread::spawn(move || -> io::Result<Vec<u8>> {
        let mut buf = Vec::new();
        stderr_pipe
            .take(MAX_WORKER_STDERR_BYTES as u64)
            .read_to_end(&mut buf)?;
        Ok(buf)
    });

    let wait_res = wait_child_with_watchdog(&mut child, effective_timeout, cancel);
    let _ = writer_handle.join();
    let stdout_res = stdout_handle.join();
    let stderr_res = stderr_handle.join();

    let status = wait_res?;
    let stdout_bytes = stdout_res
        .map_err(|_| DesktopError::SandboxError("Worker stdout reader panicked".to_string()))??;
    let stderr_bytes = stderr_res
        .map_err(|_| DesktopError::SandboxError("Worker stderr reader panicked".to_string()))??;

    let elapsed_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
    let resp: SandboxWorkerResponse = serde_json::from_slice(&stdout_bytes).map_err(|err| {
        let stderr_msg = String::from_utf8_lossy(&stderr_bytes);
        DesktopError::SandboxError(format!(
            "Sandbox worker exited ({status}) with invalid response ({err}): {stderr_msg}"
        ))
    })?;

    if !resp.ok {
        return Err(DesktopError::SandboxError(
            resp.error
                .unwrap_or_else(|| "Sandbox worker failed".to_string()),
        ));
    }

    let output = resp.output.ok_or_else(|| {
        DesktopError::SandboxError("Sandbox worker omitted output buffer".to_string())
    })?;

    Ok(SandboxExecutionReport {
        output,
        sandbox_status: resp.sandbox_status,
        elapsed_ms,
        blocked_fs_open: resp.blocked_fs_open,
        blocked_net_connect: resp.blocked_net_connect,
    })
}

fn wait_child_with_watchdog(
    child: &mut Child,
    timeout: Duration,
    cancel: Option<&AtomicBool>,
) -> Result<std::process::ExitStatus, DesktopError> {
    let deadline = Instant::now() + timeout;
    loop {
        if cancel.is_some_and(|flag| flag.load(Ordering::SeqCst)) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(DesktopError::ScriptAborted);
        }
        match child.try_wait() {
            Ok(Some(status)) => return Ok(status),
            Ok(None) => {}
            Err(err) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(err.into());
            }
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            let timeout_ms = u64::try_from(timeout.as_millis()).unwrap_or(u64::MAX);
            return Err(DesktopError::ScriptTimeout(timeout_ms));
        }
        thread::sleep(Duration::from_millis(5));
    }
}

/// Replays a `MacroRecord` (`Keystroke` actions or sandboxed `Script`).
pub fn execute_macro_record(
    text: &str,
    macro_rec: &MacroRecord,
    timeout: Duration,
    cancel: Option<&AtomicBool>,
) -> Result<String, DesktopError> {
    let exe = resolve_worker_exe()?;
    execute_macro_record_with_worker(&exe, text, macro_rec, timeout, cancel)
}

/// Replays a `MacroRecord` using an explicit `--sandbox-worker` executable path.
pub fn execute_macro_record_with_worker(
    worker_exe: &Path,
    text: &str,
    macro_rec: &MacroRecord,
    timeout: Duration,
    cancel: Option<&AtomicBool>,
) -> Result<String, DesktopError> {
    if cancel.is_some_and(|flag| flag.load(Ordering::SeqCst)) {
        return Err(DesktopError::ScriptAborted);
    }
    ensure_within_output_limit(text.len())?;

    let effective_timeout = if timeout.is_zero() {
        Duration::from_millis(DEFAULT_SCRIPT_TIMEOUT_MS)
    } else {
        timeout
    };

    match macro_rec.kind {
        MacroKind::Script => {
            let code = macro_rec.script_code.as_deref().ok_or_else(|| {
                DesktopError::InvalidConfig("Script macro is missing script_code".to_string())
            })?;
            let report = run_script_sandboxed_with_worker(
                worker_exe,
                text,
                code,
                effective_timeout,
                cancel,
                false,
            )?;
            Ok(report.output)
        }
        MacroKind::Keystroke => {
            let repeats = usize::try_from(macro_rec.repeat_count.max(1)).map_err(|_| {
                DesktopError::SandboxError(format!(
                    "Macro repeat_count {} exceeds maximum allowed ({MAX_REPEAT_COUNT})",
                    macro_rec.repeat_count
                ))
            })?;
            if repeats > MAX_REPEAT_COUNT {
                return Err(DesktopError::SandboxError(format!(
                    "Macro repeat_count {repeats} exceeds maximum allowed ({MAX_REPEAT_COUNT})"
                )));
            }

            let timeout_ms = u64::try_from(effective_timeout.as_millis()).unwrap_or(u64::MAX);
            let deadline = Instant::now() + effective_timeout;
            let mut buffer = OxideBuffer::from_str(text);

            for _ in 0..repeats {
                if cancel.is_some_and(|flag| flag.load(Ordering::SeqCst)) {
                    return Err(DesktopError::ScriptAborted);
                }
                if Instant::now() >= deadline {
                    return Err(DesktopError::ScriptTimeout(timeout_ms));
                }

                for action in &macro_rec.actions {
                    if cancel.is_some_and(|flag| flag.load(Ordering::SeqCst)) {
                        return Err(DesktopError::ScriptAborted);
                    }
                    let now = Instant::now();
                    if now >= deadline {
                        return Err(DesktopError::ScriptTimeout(timeout_ms));
                    }

                    match action {
                        MacroAction::InsertText { text: insert_text } => {
                            let next_bytes = buffer.len_bytes().saturating_add(insert_text.len());
                            ensure_within_output_limit(next_bytes)?;
                            let end = buffer.len_chars();
                            buffer.insert(end, insert_text)?;
                        }
                        MacroAction::DeleteBackward { count } => {
                            let end = buffer.len_chars();
                            let start = end.saturating_sub(*count);
                            if start < end {
                                buffer.delete(start..end)?;
                            }
                        }
                        MacroAction::Transform { script_code } => {
                            let remaining = deadline.saturating_duration_since(now);
                            if remaining.is_zero() {
                                return Err(DesktopError::ScriptTimeout(timeout_ms));
                            }
                            let report = run_script_sandboxed_with_worker(
                                worker_exe,
                                &buffer.to_string(),
                                script_code,
                                remaining,
                                cancel,
                                false,
                            )
                            .map_err(|err| match err {
                                DesktopError::ScriptTimeout(_) => {
                                    DesktopError::ScriptTimeout(timeout_ms)
                                }
                                other => other,
                            })?;
                            ensure_within_output_limit(report.output.len())?;
                            buffer = OxideBuffer::from_str(&report.output);
                        }
                    }
                }
            }
            Ok(buffer.to_string())
        }
    }
}

/// Executes a buffer transformation script directly in memory without spawning a subprocess.
pub fn execute_script_in_memory(
    text: &str,
    script_code: &str,
    cancel: Option<&AtomicBool>,
) -> Result<String, DesktopError> {
    ensure_within_output_limit(text.len())?;
    check_restricted_apis(script_code)?;
    let stmts = parse_script_block(script_code)?;
    let mut buffer = OxideBuffer::from_str(text);
    let mut ops_remaining = MAX_TOTAL_SCRIPT_OPS;
    execute_stmts(&stmts, &mut buffer, cancel, &mut ops_remaining)?;
    ensure_within_output_limit(buffer.len_bytes())?;
    Ok(buffer.to_string())
}

fn check_restricted_apis(script_code: &str) -> Result<(), DesktopError> {
    let stripped = strip_comments_and_strings(script_code)?;
    for api in RESTRICTED_APIS {
        if contains_identifier_token(&stripped, api) {
            return Err(DesktopError::SandboxError(format!(
                "Restricted API '{api}' is blocked in the script sandbox"
            )));
        }
    }
    Ok(())
}

fn contains_identifier_token(code: &str, needle: &str) -> bool {
    let bytes = code.as_bytes();
    let mut offset = 0usize;
    while let Some(rel) = code[offset..].find(needle) {
        let start = offset + rel;
        let end = start + needle.len();
        let before_ok = start == 0 || !is_ident_char(bytes[start - 1]);
        let after_ok = end == bytes.len() || !is_ident_char(bytes[end]);
        if before_ok && after_ok {
            return true;
        }
        offset = start + needle.len();
    }
    false
}

fn is_ident_char(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'$'
}

fn strip_comments_and_strings(input: &str) -> Result<String, DesktopError> {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0usize;
    while i < bytes.len() {
        let b = bytes[i];
        if b == b'/' && bytes.get(i + 1) == Some(&b'/') {
            while i < bytes.len() && bytes[i] != b'\n' {
                i += 1;
            }
            out.push(' ');
            continue;
        }
        if b == b'/' && bytes.get(i + 1) == Some(&b'*') {
            i += 2;
            while i + 1 < bytes.len() && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                i += 1;
            }
            i = (i + 2).min(bytes.len());
            out.push(' ');
            continue;
        }
        if b == b'\'' || b == b'"' || b == b'`' {
            let quote = b;
            i += 1;
            while i < bytes.len() {
                if bytes[i] == b'\\' {
                    i = (i + 2).min(bytes.len());
                } else if bytes[i] == quote {
                    i += 1;
                    break;
                } else {
                    i += 1;
                }
            }
            out.push(' ');
            continue;
        }
        let ch = input[i..]
            .chars()
            .next()
            .ok_or_else(|| DesktopError::SandboxError("Invalid UTF-8 in script".to_string()))?;
        out.push(ch);
        i += ch.len_utf8();
    }
    Ok(out)
}

fn parse_script_block(src: &str) -> Result<Vec<ScriptStmt>, DesktopError> {
    parse_script_block_with_depth(src, 0)
}

fn parse_script_block_with_depth(src: &str, depth: usize) -> Result<Vec<ScriptStmt>, DesktopError> {
    if depth > MAX_SCRIPT_NESTING_DEPTH {
        return Err(DesktopError::SandboxError(format!(
            "Script nesting depth exceeds maximum allowed ({MAX_SCRIPT_NESTING_DEPTH})"
        )));
    }
    let mut stmts = Vec::new();
    let bytes = src.as_bytes();
    let mut i = 0usize;

    while i < bytes.len() {
        i = skip_ws_and_comments(src, i);
        if i >= bytes.len() {
            break;
        }
        if bytes[i] == b';' {
            i += 1;
            continue;
        }

        if let Some(after_while) = src[i..].strip_prefix("while") {
            let rest_ws = after_while.trim_start();
            if rest_ws.starts_with('(') {
                let (cond, after_cond_offset) =
                    extract_paren_group(src, src.len() - rest_ws.len())?;
                if strip_comments_outside_strings(cond).trim() != "true" {
                    return Err(DesktopError::SandboxError(format!(
                        "Unsupported while condition: '{cond}'"
                    )));
                }
                let brace_pos = skip_ws_and_comments(src, after_cond_offset);
                let (body_str, after_brace) = extract_brace_group(src, brace_pos)?;
                let body = parse_script_block_with_depth(body_str, depth + 1)?;
                stmts.push(ScriptStmt::WhileTrue { body });
                i = after_brace;
                continue;
            }
        }

        if let Some(after_repeat) = src[i..].strip_prefix("repeat") {
            let rest_ws = after_repeat.trim_start();
            if rest_ws.starts_with('(') {
                let (count_str, after_count) = extract_paren_group(src, src.len() - rest_ws.len())?;
                let clean_count = strip_comments_outside_strings(count_str);
                let count = clean_count.trim().parse::<usize>().map_err(|_| {
                    DesktopError::SandboxError(format!("Invalid repeat count: '{count_str}'"))
                })?;
                if count > MAX_REPEAT_COUNT {
                    return Err(DesktopError::SandboxError(format!(
                        "Repeat count {count} exceeds maximum allowed ({MAX_REPEAT_COUNT})"
                    )));
                }
                let brace_pos = skip_ws_and_comments(src, after_count);
                let (body_str, after_brace) = extract_brace_group(src, brace_pos)?;
                let body = parse_script_block_with_depth(body_str, depth + 1)?;
                stmts.push(ScriptStmt::Repeat { count, body });
                i = after_brace;
                continue;
            }
        }

        let stmt_end = find_statement_end(src, i)?;
        let cleaned_stmt = strip_comments_outside_strings(&src[i..stmt_end]);
        let raw_stmt = cleaned_stmt.trim();
        if !raw_stmt.is_empty() {
            stmts.push(parse_single_statement(raw_stmt)?);
        }
        i = if stmt_end < bytes.len() && bytes[stmt_end] == b';' {
            stmt_end + 1
        } else {
            stmt_end
        };
    }

    Ok(stmts)
}

fn skip_comment_at(bytes: &[u8], i: usize) -> Option<usize> {
    if bytes.get(i) == Some(&b'/') && bytes.get(i + 1) == Some(&b'/') {
        let mut j = i + 2;
        while j < bytes.len() && bytes[j] != b'\n' {
            j += 1;
        }
        return Some(j);
    }
    if bytes.get(i) == Some(&b'/') && bytes.get(i + 1) == Some(&b'*') {
        let mut j = i + 2;
        while j + 1 < bytes.len() && !(bytes[j] == b'*' && bytes[j + 1] == b'/') {
            j += 1;
        }
        return Some((j + 2).min(bytes.len()));
    }
    None
}

fn strip_comments_outside_strings(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0usize;
    let mut quote: Option<u8> = None;

    while i < bytes.len() {
        let b = bytes[i];
        if let Some(q) = quote {
            if b == b'\\' {
                out.push('\\');
                i += 1;
                if i < bytes.len() {
                    let ch = input[i..].chars().next().unwrap_or('\0');
                    out.push(ch);
                    i += ch.len_utf8();
                }
                continue;
            }
            if b == q {
                quote = None;
            }
            let ch = input[i..].chars().next().unwrap_or('\0');
            out.push(ch);
            i += ch.len_utf8();
            continue;
        }
        if let Some(next_i) = skip_comment_at(bytes, i) {
            out.push(' ');
            i = next_i;
            continue;
        }
        if b == b'\'' || b == b'"' {
            quote = Some(b);
            out.push(b as char);
            i += 1;
            continue;
        }
        let ch = input[i..].chars().next().unwrap_or('\0');
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn skip_ws_and_comments(src: &str, mut i: usize) -> usize {
    let bytes = src.as_bytes();
    while i < bytes.len() {
        if bytes[i].is_ascii_whitespace() {
            i += 1;
        } else if let Some(next_i) = skip_comment_at(bytes, i) {
            i = next_i;
        } else {
            break;
        }
    }
    i
}

fn find_statement_end(src: &str, start: usize) -> Result<usize, DesktopError> {
    let bytes = src.as_bytes();
    let mut i = start;
    let mut paren_depth = 0usize;
    let mut brace_depth = 0usize;
    let mut quote: Option<u8> = None;

    while i < bytes.len() {
        let b = bytes[i];
        if let Some(q) = quote {
            if b == b'\\' {
                i = (i + 2).min(bytes.len());
                continue;
            }
            if b == q {
                quote = None;
            }
            i += 1;
            continue;
        }
        if let Some(next_i) = skip_comment_at(bytes, i) {
            i = next_i;
            continue;
        }
        match b {
            b'\'' | b'"' => quote = Some(b),
            b'(' => paren_depth += 1,
            b')' => {
                if paren_depth == 0 {
                    return Err(DesktopError::SandboxError(
                        "Unmatched ')' in script".to_string(),
                    ));
                }
                paren_depth -= 1;
            }
            b'{' => brace_depth += 1,
            b'}' => {
                if brace_depth == 0 {
                    return Err(DesktopError::SandboxError(
                        "Unmatched '}' in script".to_string(),
                    ));
                }
                brace_depth -= 1;
            }
            b';' if paren_depth == 0 && brace_depth == 0 => return Ok(i),
            _ => {}
        }
        i += 1;
    }
    if quote.is_some() || paren_depth != 0 || brace_depth != 0 {
        return Err(DesktopError::SandboxError(
            "Unterminated string or delimiter in script".to_string(),
        ));
    }
    Ok(bytes.len())
}

fn extract_paren_group(src: &str, open_idx: usize) -> Result<(&str, usize), DesktopError> {
    extract_delimited_group(src, open_idx, b'(', b')')
}

fn extract_brace_group(src: &str, open_idx: usize) -> Result<(&str, usize), DesktopError> {
    extract_delimited_group(src, open_idx, b'{', b'}')
}

fn extract_delimited_group(
    src: &str,
    open_idx: usize,
    open: u8,
    close: u8,
) -> Result<(&str, usize), DesktopError> {
    let bytes = src.as_bytes();
    if bytes.get(open_idx) != Some(&open) {
        return Err(DesktopError::SandboxError(format!(
            "Expected '{}' in script",
            open as char
        )));
    }
    let mut depth = 0usize;
    let mut i = open_idx;
    let mut quote: Option<u8> = None;

    while i < bytes.len() {
        let b = bytes[i];
        if let Some(q) = quote {
            if b == b'\\' {
                i = (i + 2).min(bytes.len());
                continue;
            }
            if b == q {
                quote = None;
            }
            i += 1;
            continue;
        }
        if let Some(next_i) = skip_comment_at(bytes, i) {
            i = next_i;
            continue;
        }
        if b == b'\'' || b == b'"' {
            quote = Some(b);
        } else if b == open {
            depth += 1;
        } else if b == close {
            depth -= 1;
            if depth == 0 {
                return Ok((&src[open_idx + 1..i], i + 1));
            }
        }
        i += 1;
    }

    Err(DesktopError::SandboxError(format!(
        "Missing closing '{}' in script",
        close as char
    )))
}

fn parse_single_statement(stmt: &str) -> Result<ScriptStmt, DesktopError> {
    let open_idx = stmt.find('(').ok_or_else(|| {
        DesktopError::SandboxError(format!("Unsupported script statement: '{stmt}'"))
    })?;
    let callee = stmt[..open_idx].trim();
    let (args_raw, after_paren) = extract_paren_group(stmt, open_idx)?;
    if !stmt[after_paren..].trim().is_empty() {
        return Err(DesktopError::SandboxError(format!(
            "Unexpected trailing tokens in statement: '{stmt}'"
        )));
    }

    let name = callee.strip_prefix("buffer.").unwrap_or(callee).trim();
    let args = args_raw.trim();

    match name {
        "trimLines" | "trim_lines" => parse_trim_lines(args),
        "formatJson" | "format_json" => parse_format_json(args),
        "transformCase" | "transform_case" => parse_transform_case(args),
        "sortLines" | "sort_lines" => parse_sort_lines(args),
        "deduplicateLines" | "deduplicate_lines" => parse_deduplicate_lines(args),
        "replace" => parse_replace(args),
        other => Err(DesktopError::SandboxError(format!(
            "Unsupported or blocked script call: '{other}'"
        ))),
    }
}

fn split_top_level_args(args: &str) -> Result<Vec<String>, DesktopError> {
    if args.trim().is_empty() {
        return Ok(Vec::new());
    }
    let bytes = args.as_bytes();
    let mut parts = Vec::new();
    let mut start = 0usize;
    let mut i = 0usize;
    let mut brace_depth = 0usize;
    let mut paren_depth = 0usize;
    let mut quote: Option<u8> = None;

    while i < bytes.len() {
        let b = bytes[i];
        if let Some(q) = quote {
            if b == b'\\' {
                i = (i + 2).min(bytes.len());
                continue;
            }
            if b == q {
                quote = None;
            }
            i += 1;
            continue;
        }
        if let Some(next_i) = skip_comment_at(bytes, i) {
            i = next_i;
            continue;
        }
        match b {
            b'\'' | b'"' => quote = Some(b),
            b'{' => brace_depth += 1,
            b'}' => brace_depth = brace_depth.saturating_sub(1),
            b'(' => paren_depth += 1,
            b')' => paren_depth = paren_depth.saturating_sub(1),
            b',' if brace_depth == 0 && paren_depth == 0 => {
                parts.push(args[start..i].trim().to_string());
                start = i + 1;
            }
            _ => {}
        }
        i += 1;
    }
    if quote.is_some() || brace_depth != 0 || paren_depth != 0 {
        return Err(DesktopError::SandboxError(
            "Malformed arguments in script call".to_string(),
        ));
    }
    let tail = args[start..].trim();
    if !tail.is_empty() {
        parts.push(tail.to_string());
    }
    Ok(parts)
}

fn parse_object_kv(obj_literal: &str) -> Result<Vec<(String, String)>, DesktopError> {
    let trimmed = obj_literal.trim();
    let inner = trimmed
        .strip_prefix('{')
        .and_then(|s| s.strip_suffix('}'))
        .ok_or_else(|| {
            DesktopError::SandboxError(format!("Expected options object, got '{trimmed}'"))
        })?;
    let mut pairs = Vec::new();
    for entry in split_top_level_args(inner)? {
        let (k, v) = entry
            .split_once(':')
            .ok_or_else(|| DesktopError::SandboxError(format!("Invalid option entry '{entry}'")))?;
        let key = k.trim().trim_matches(|c| c == '\'' || c == '"');
        pairs.push((key.to_string(), v.trim().to_string()));
    }
    Ok(pairs)
}

fn parse_bool_literal(raw: &str) -> Result<bool, DesktopError> {
    match raw.trim() {
        "true" => Ok(true),
        "false" => Ok(false),
        other => Err(DesktopError::SandboxError(format!(
            "Expected boolean literal, got '{other}'"
        ))),
    }
}

fn parse_string_literal(raw: &str) -> Result<String, DesktopError> {
    let trimmed = raw.trim();
    let quote = if trimmed.starts_with('\'') && trimmed.ends_with('\'') && trimmed.len() >= 2 {
        '\''
    } else if trimmed.starts_with('"') && trimmed.ends_with('"') && trimmed.len() >= 2 {
        '"'
    } else {
        return Err(DesktopError::SandboxError(format!(
            "Expected string literal, got '{trimmed}'"
        )));
    };
    let inner = &trimmed[1..trimmed.len() - 1];
    let mut out = String::with_capacity(inner.len());
    let mut chars = inner.chars();
    while let Some(ch) = chars.next() {
        if ch == '\\' {
            match chars.next() {
                Some('n') => out.push('\n'),
                Some('r') => out.push('\r'),
                Some('t') => out.push('\t'),
                Some('\\') => out.push('\\'),
                Some('\'') => out.push('\''),
                Some('"') => out.push('"'),
                Some(other) => {
                    out.push('\\');
                    out.push(other);
                }
                None => {
                    return Err(DesktopError::SandboxError(format!(
                        "Trailing escape in string ending with {quote}"
                    )));
                }
            }
        } else {
            out.push(ch);
        }
    }
    Ok(out)
}

fn parse_trim_lines(args: &str) -> Result<ScriptStmt, DesktopError> {
    if args.is_empty() {
        return Ok(ScriptStmt::TrimLines {
            leading: true,
            trailing: true,
        });
    }
    if args.starts_with('{') {
        let mut leading = false;
        let mut trailing = false;
        for (k, v) in parse_object_kv(args)? {
            match k.as_str() {
                "leading" => leading = parse_bool_literal(&v)?,
                "trailing" => trailing = parse_bool_literal(&v)?,
                other => {
                    return Err(DesktopError::SandboxError(format!(
                        "Unknown trimLines option '{other}'"
                    )));
                }
            }
        }
        return Ok(ScriptStmt::TrimLines { leading, trailing });
    }
    let parts = split_top_level_args(args)?;
    if parts.len() != 2 {
        return Err(DesktopError::SandboxError(
            "trim_lines expects (leading, trailing)".to_string(),
        ));
    }
    Ok(ScriptStmt::TrimLines {
        leading: parse_bool_literal(&parts[0])?,
        trailing: parse_bool_literal(&parts[1])?,
    })
}

fn parse_format_json(args: &str) -> Result<ScriptStmt, DesktopError> {
    if args.is_empty() {
        return Ok(ScriptStmt::FormatJson { indent: 2 });
    }
    if args.starts_with('{') {
        let mut indent = 2usize;
        for (k, v) in parse_object_kv(args)? {
            if k == "indent" {
                indent = v.parse::<usize>().map_err(|_| {
                    DesktopError::SandboxError(format!("Invalid formatJson indent '{v}'"))
                })?;
            } else {
                return Err(DesktopError::SandboxError(format!(
                    "Unknown formatJson option '{k}'"
                )));
            }
        }
        return Ok(ScriptStmt::FormatJson { indent });
    }
    let indent = args
        .parse::<usize>()
        .map_err(|_| DesktopError::SandboxError(format!("Invalid format_json indent '{args}'")))?;
    Ok(ScriptStmt::FormatJson { indent })
}

fn parse_transform_case(args: &str) -> Result<ScriptStmt, DesktopError> {
    let raw_mode = parse_string_literal(args)?;
    let mode = match raw_mode.as_str() {
        "upper" => CaseMode::Upper,
        "lower" => CaseMode::Lower,
        "title" => CaseMode::Title,
        "camel" => CaseMode::Camel,
        "kebab" => CaseMode::Kebab,
        "snake" => CaseMode::Snake,
        other => {
            return Err(DesktopError::SandboxError(format!(
                "Unsupported transformCase mode '{other}'"
            )));
        }
    };
    Ok(ScriptStmt::TransformCase { mode })
}

fn parse_sort_lines(args: &str) -> Result<ScriptStmt, DesktopError> {
    if args.is_empty() {
        return Ok(ScriptStmt::SortLines {
            descending: false,
            case_insensitive: false,
            numeric: false,
        });
    }
    if args.starts_with('{') {
        let mut descending = false;
        let mut case_insensitive = false;
        let mut numeric = false;
        for (k, v) in parse_object_kv(args)? {
            match k.as_str() {
                "descending" => descending = parse_bool_literal(&v)?,
                "caseInsensitive" => case_insensitive = parse_bool_literal(&v)?,
                "caseSensitive" => case_insensitive = !parse_bool_literal(&v)?,
                "numeric" => numeric = parse_bool_literal(&v)?,
                other => {
                    return Err(DesktopError::SandboxError(format!(
                        "Unknown sortLines option '{other}'"
                    )));
                }
            }
        }
        return Ok(ScriptStmt::SortLines {
            descending,
            case_insensitive,
            numeric,
        });
    }
    let descending = parse_bool_literal(args)?;
    Ok(ScriptStmt::SortLines {
        descending,
        case_insensitive: false,
        numeric: false,
    })
}

fn parse_deduplicate_lines(args: &str) -> Result<ScriptStmt, DesktopError> {
    if args.is_empty() {
        return Ok(ScriptStmt::DeduplicateLines {
            case_sensitive: true,
        });
    }
    if args.starts_with('{') {
        let mut case_sensitive = true;
        for (k, v) in parse_object_kv(args)? {
            match k.as_str() {
                "caseSensitive" => case_sensitive = parse_bool_literal(&v)?,
                "caseInsensitive" => case_sensitive = !parse_bool_literal(&v)?,
                other => {
                    return Err(DesktopError::SandboxError(format!(
                        "Unknown deduplicateLines option '{other}'"
                    )));
                }
            }
        }
        return Ok(ScriptStmt::DeduplicateLines { case_sensitive });
    }
    Ok(ScriptStmt::DeduplicateLines {
        case_sensitive: parse_bool_literal(args)?,
    })
}

fn parse_replace(args: &str) -> Result<ScriptStmt, DesktopError> {
    let parts = split_top_level_args(args)?;
    if parts.len() != 2 {
        return Err(DesktopError::SandboxError(
            "replace expects ('old', 'new')".to_string(),
        ));
    }
    Ok(ScriptStmt::Replace {
        old: parse_string_literal(&parts[0])?,
        new: parse_string_literal(&parts[1])?,
    })
}

fn ensure_within_output_limit(bytes: usize) -> Result<(), DesktopError> {
    if bytes > MAX_SCRIPT_OUTPUT_BYTES {
        return Err(DesktopError::SandboxError(format!(
            "Script output exceeded maximum allowed size ({MAX_SCRIPT_OUTPUT_BYTES} bytes)"
        )));
    }
    Ok(())
}

fn replace_bounded(
    current: &str,
    old: &str,
    new: &str,
    max_bytes: usize,
) -> Result<Option<String>, DesktopError> {
    let mut last = 0usize;
    let mut out = String::new();
    let mut matched = false;

    for (idx, _) in current.match_indices(old) {
        if !matched {
            out.reserve(current.len().min(max_bytes));
            matched = true;
        }
        let prefix_len = idx - last;
        let next_len = out
            .len()
            .checked_add(prefix_len)
            .and_then(|n| n.checked_add(new.len()))
            .ok_or_else(|| {
                DesktopError::SandboxError(format!(
                    "Script output exceeded maximum allowed size ({max_bytes} bytes)"
                ))
            })?;
        if next_len > max_bytes {
            return Err(DesktopError::SandboxError(format!(
                "Script output exceeded maximum allowed size ({max_bytes} bytes)"
            )));
        }
        out.push_str(&current[last..idx]);
        out.push_str(new);
        last = idx + old.len();
    }

    if !matched {
        return Ok(None);
    }

    let tail_len = current.len() - last;
    let final_len = out.len().checked_add(tail_len).ok_or_else(|| {
        DesktopError::SandboxError(format!(
            "Script output exceeded maximum allowed size ({max_bytes} bytes)"
        ))
    })?;
    if final_len > max_bytes {
        return Err(DesktopError::SandboxError(format!(
            "Script output exceeded maximum allowed size ({max_bytes} bytes)"
        )));
    }
    out.push_str(&current[last..]);
    Ok(Some(out))
}

fn consume_script_op(ops_remaining: &mut usize) -> Result<(), DesktopError> {
    if *ops_remaining == 0 {
        return Err(DesktopError::SandboxError(format!(
            "Script exceeded maximum allowed operations ({MAX_TOTAL_SCRIPT_OPS})"
        )));
    }
    *ops_remaining -= 1;
    Ok(())
}

struct BoundedWriter {
    buf: Vec<u8>,
    max_bytes: usize,
}

impl BoundedWriter {
    fn new(initial_cap: usize, max_bytes: usize) -> Self {
        Self {
            buf: Vec::with_capacity(initial_cap.min(max_bytes)),
            max_bytes,
        }
    }
}

impl io::Write for BoundedWriter {
    fn write(&mut self, data: &[u8]) -> io::Result<usize> {
        let next = self.buf.len().saturating_add(data.len());
        if next > self.max_bytes {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                format!(
                    "Script output exceeded maximum allowed size ({} bytes)",
                    self.max_bytes
                ),
            ));
        }
        self.buf.extend_from_slice(data);
        Ok(data.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

fn apply_format_json_bounded(buffer: &mut OxideBuffer, indent: usize) -> Result<(), DesktopError> {
    let raw = buffer.to_string();
    ensure_within_output_limit(raw.len())?;

    let value: serde_json::Value = serde_json::from_str(&raw)
        .map_err(|e| DesktopError::Core(notepadxx_core::OxideError::InvalidJson(e.to_string())))?;

    let clamped_indent = indent.min(8);
    let mut writer = BoundedWriter::new(raw.len(), MAX_SCRIPT_OUTPUT_BYTES);
    let serialize_res = if clamped_indent == 0 {
        serde_json::to_writer(&mut writer, &value)
    } else {
        let spaces = [b' '; 8];
        let formatter = serde_json::ser::PrettyFormatter::with_indent(&spaces[..clamped_indent]);
        let mut serializer = serde_json::Serializer::with_formatter(&mut writer, formatter);
        value.serialize(&mut serializer)
    };

    if let Err(err) = serialize_res {
        if writer.buf.len() >= MAX_SCRIPT_OUTPUT_BYTES
            || err.to_string().contains("exceeded maximum allowed size")
        {
            return Err(DesktopError::SandboxError(format!(
                "Script output exceeded maximum allowed size ({MAX_SCRIPT_OUTPUT_BYTES} bytes)"
            )));
        }
        return Err(DesktopError::Core(notepadxx_core::OxideError::InvalidJson(
            err.to_string(),
        )));
    }

    let formatted = String::from_utf8(writer.buf)
        .map_err(|e| DesktopError::Core(notepadxx_core::OxideError::InvalidJson(e.to_string())))?;
    if formatted != raw {
        *buffer = OxideBuffer::from_str(&formatted);
    }
    Ok(())
}

fn execute_stmts(
    stmts: &[ScriptStmt],
    buffer: &mut OxideBuffer,
    cancel: Option<&AtomicBool>,
    ops_remaining: &mut usize,
) -> Result<(), DesktopError> {
    for stmt in stmts {
        if cancel.is_some_and(|flag| flag.load(Ordering::SeqCst)) {
            return Err(DesktopError::ScriptAborted);
        }
        match stmt {
            ScriptStmt::TrimLines { leading, trailing } => {
                consume_script_op(ops_remaining)?;
                buffer.trim_lines(*leading, *trailing)?;
                ensure_within_output_limit(buffer.len_bytes())?;
            }
            ScriptStmt::FormatJson { indent } => {
                consume_script_op(ops_remaining)?;
                apply_format_json_bounded(buffer, *indent)?;
            }
            ScriptStmt::TransformCase { mode } => {
                consume_script_op(ops_remaining)?;
                apply_case_mode(buffer, *mode)?;
            }
            ScriptStmt::SortLines {
                descending,
                case_insensitive,
                numeric,
            } => {
                consume_script_op(ops_remaining)?;
                apply_sort_lines(buffer, *descending, *case_insensitive, *numeric)?;
            }
            ScriptStmt::DeduplicateLines { case_sensitive } => {
                consume_script_op(ops_remaining)?;
                apply_deduplicate_lines(buffer, *case_sensitive)?;
            }
            ScriptStmt::Replace { old, new } => {
                consume_script_op(ops_remaining)?;
                if !old.is_empty() {
                    let current = buffer.to_string();
                    if let Some(replaced) =
                        replace_bounded(&current, old, new, MAX_SCRIPT_OUTPUT_BYTES)?
                    {
                        if replaced != current {
                            *buffer = OxideBuffer::from_str(&replaced);
                        }
                    }
                }
            }
            ScriptStmt::Repeat { count, body } => {
                for _ in 0..*count {
                    if cancel.is_some_and(|flag| flag.load(Ordering::SeqCst)) {
                        return Err(DesktopError::ScriptAborted);
                    }
                    consume_script_op(ops_remaining)?;
                    execute_stmts(body, buffer, cancel, ops_remaining)?;
                }
            }
            ScriptStmt::WhileTrue { body } => loop {
                if cancel.is_some_and(|flag| flag.load(Ordering::SeqCst)) {
                    return Err(DesktopError::ScriptAborted);
                }
                execute_stmts(body, buffer, cancel, ops_remaining)?;
                if body.is_empty() {
                    thread::yield_now();
                }
            },
        }
    }
    Ok(())
}

fn apply_case_mode(buffer: &mut OxideBuffer, mode: CaseMode) -> Result<(), DesktopError> {
    let text = buffer.to_string();
    ensure_within_output_limit(text.len())?;
    if text.is_empty() {
        return Ok(());
    }

    let transformed = match mode {
        CaseMode::Upper | CaseMode::Lower => {
            let uppercase = mode == CaseMode::Upper;
            let mut out = String::with_capacity(text.len().min(MAX_SCRIPT_OUTPUT_BYTES));
            for line in text.split_inclusive('\n') {
                let converted = if uppercase {
                    line.to_uppercase()
                } else {
                    line.to_lowercase()
                };
                let next_len = out.len().checked_add(converted.len()).ok_or_else(|| {
                    DesktopError::SandboxError(format!(
                        "Script output exceeded maximum allowed size ({MAX_SCRIPT_OUTPUT_BYTES} bytes)"
                    ))
                })?;
                ensure_within_output_limit(next_len)?;
                out.push_str(&converted);
            }
            out
        }
        CaseMode::Title | CaseMode::Camel | CaseMode::Kebab | CaseMode::Snake => {
            map_lines_preserving_endings_bounded(
                &text,
                |line| convert_line_case(line, mode),
                MAX_SCRIPT_OUTPUT_BYTES,
            )?
        }
    };

    if transformed != text {
        *buffer = OxideBuffer::from_str(&transformed);
    }
    Ok(())
}

fn convert_line_case(line: &str, mode: CaseMode) -> String {
    match mode {
        CaseMode::Upper => line.to_uppercase(),
        CaseMode::Lower => line.to_lowercase(),
        CaseMode::Title => {
            let mut out = String::with_capacity(line.len());
            let mut at_word_start = true;
            for ch in line.chars() {
                if ch.is_ascii_alphabetic() {
                    if at_word_start {
                        out.push(ch.to_ascii_uppercase());
                    } else {
                        out.push(ch);
                    }
                    at_word_start = false;
                } else if ch.is_ascii_alphanumeric() || ch == '_' {
                    out.push(ch);
                    at_word_start = false;
                } else {
                    out.push(ch);
                    at_word_start = true;
                }
            }
            out
        }
        CaseMode::Camel => {
            let mut out = String::with_capacity(line.len());
            let mut upper_next = false;
            let mut first_char = true;
            for ch in line.chars() {
                if ch == '-' || ch == '_' || ch.is_whitespace() {
                    upper_next = !out.is_empty();
                } else if upper_next {
                    for uc in ch.to_uppercase() {
                        out.push(uc);
                    }
                    upper_next = false;
                    first_char = false;
                } else if first_char {
                    for lc in ch.to_lowercase() {
                        out.push(lc);
                    }
                    first_char = false;
                } else {
                    out.push(ch);
                }
            }
            out
        }
        CaseMode::Kebab | CaseMode::Snake => {
            let sep = if mode == CaseMode::Kebab { '-' } else { '_' };
            let mut out = String::with_capacity(line.len());
            let mut prev_alnum_lower_or_digit = false;
            let mut pending_sep = false;
            for ch in line.chars() {
                if ch.is_whitespace() || ch == '-' || ch == '_' {
                    if !out.is_empty() {
                        pending_sep = true;
                    }
                    prev_alnum_lower_or_digit = false;
                    continue;
                }
                if pending_sep {
                    out.push(sep);
                    pending_sep = false;
                } else if prev_alnum_lower_or_digit && ch.is_uppercase() {
                    out.push(sep);
                }
                for lc in ch.to_lowercase() {
                    out.push(lc);
                }
                prev_alnum_lower_or_digit = ch.is_lowercase() || ch.is_ascii_digit();
            }
            out
        }
    }
}

fn split_lines_and_ending(text: &str) -> (Vec<&str>, bool, &'static str) {
    let sep = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let has_trailing = text.ends_with('\n');
    let body = if has_trailing {
        text.strip_suffix("\r\n")
            .or_else(|| text.strip_suffix('\n'))
            .unwrap_or(text)
    } else {
        text
    };
    let lines: Vec<&str> = body
        .split('\n')
        .map(|l| l.strip_suffix('\r').unwrap_or(l))
        .collect();
    (lines, has_trailing, sep)
}

fn join_lines_with_ending_bounded(
    lines: &[&str],
    has_trailing: bool,
    sep: &str,
    max_bytes: usize,
) -> Result<String, DesktopError> {
    let mut total = lines.iter().map(|l| l.len()).sum::<usize>();
    if lines.len() > 1 {
        total = total
            .checked_add((lines.len() - 1).saturating_mul(sep.len()))
            .ok_or_else(|| {
                DesktopError::SandboxError(format!(
                    "Script output exceeded maximum allowed size ({max_bytes} bytes)"
                ))
            })?;
    }
    if has_trailing {
        total = total.checked_add(sep.len()).ok_or_else(|| {
            DesktopError::SandboxError(format!(
                "Script output exceeded maximum allowed size ({max_bytes} bytes)"
            ))
        })?;
    }
    if total > max_bytes {
        return Err(DesktopError::SandboxError(format!(
            "Script output exceeded maximum allowed size ({max_bytes} bytes)"
        )));
    }
    let mut out = String::with_capacity(total);
    for (idx, line) in lines.iter().enumerate() {
        if idx > 0 {
            out.push_str(sep);
        }
        out.push_str(line);
    }
    if has_trailing {
        out.push_str(sep);
    }
    Ok(out)
}

fn map_lines_preserving_endings_bounded(
    text: &str,
    f: impl Fn(&str) -> String,
    max_bytes: usize,
) -> Result<String, DesktopError> {
    if text.is_empty() {
        return Ok(String::new());
    }
    let (lines, has_trailing, sep) = split_lines_and_ending(text);
    let total_lines = lines.len();
    let mut out = String::with_capacity(text.len().min(max_bytes));
    for (idx, line) in lines.into_iter().enumerate() {
        let converted = f(line);
        let add_sep = if idx + 1 < total_lines || has_trailing {
            sep.len()
        } else {
            0
        };
        let next_len = out
            .len()
            .checked_add(converted.len())
            .and_then(|n| n.checked_add(add_sep))
            .ok_or_else(|| {
                DesktopError::SandboxError(format!(
                    "Script output exceeded maximum allowed size ({max_bytes} bytes)"
                ))
            })?;
        if next_len > max_bytes {
            return Err(DesktopError::SandboxError(format!(
                "Script output exceeded maximum allowed size ({max_bytes} bytes)"
            )));
        }
        out.push_str(&converted);
        if idx + 1 < total_lines || has_trailing {
            out.push_str(sep);
        }
    }
    Ok(out)
}

fn apply_sort_lines(
    buffer: &mut OxideBuffer,
    descending: bool,
    case_insensitive: bool,
    numeric: bool,
) -> Result<(), DesktopError> {
    if !case_insensitive && !numeric {
        buffer.sort_lines(descending)?;
        return Ok(());
    }

    let text = buffer.to_string();
    if text.is_empty() {
        return Ok(());
    }
    let (mut lines, has_trailing, sep) = split_lines_and_ending(&text);
    if lines.len() <= 1 {
        return Ok(());
    }

    lines.sort_by(|&a, &b| {
        let ord = if numeric {
            match (a.trim().parse::<f64>(), b.trim().parse::<f64>()) {
                (Ok(na), Ok(nb)) if na.is_finite() && nb.is_finite() => {
                    na.partial_cmp(&nb).unwrap_or(CmpOrdering::Equal)
                }
                (Ok(na), _) if na.is_finite() => CmpOrdering::Less,
                (_, Ok(nb)) if nb.is_finite() => CmpOrdering::Greater,
                _ => cmp_str(a, b, case_insensitive),
            }
        } else {
            cmp_str(a, b, case_insensitive)
        };
        if descending {
            ord.reverse()
        } else {
            ord
        }
    });

    let next = join_lines_with_ending_bounded(&lines, has_trailing, sep, MAX_SCRIPT_OUTPUT_BYTES)?;
    *buffer = OxideBuffer::from_str(&next);
    Ok(())
}

fn cmp_str(a: &str, b: &str, case_insensitive: bool) -> CmpOrdering {
    if case_insensitive {
        a.to_lowercase().cmp(&b.to_lowercase())
    } else {
        a.cmp(b)
    }
}

fn apply_deduplicate_lines(
    buffer: &mut OxideBuffer,
    case_sensitive: bool,
) -> Result<(), DesktopError> {
    let text = buffer.to_string();
    if text.is_empty() {
        return Ok(());
    }
    let (lines, has_trailing, sep) = split_lines_and_ending(&text);
    let mut seen = HashSet::new();
    let mut deduped = Vec::with_capacity(lines.len());

    for line in lines {
        let key = if case_sensitive {
            line.to_string()
        } else {
            line.to_lowercase()
        };
        if seen.insert(key) {
            deduped.push(line);
        }
    }

    let next =
        join_lines_with_ending_bounded(&deduped, has_trailing, sep, MAX_SCRIPT_OUTPUT_BYTES)?;
    if next != text {
        *buffer = OxideBuffer::from_str(&next);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::macros::{MacroAction, MacroKind, MacroRecord, BUILTIN_STARTER_MACROS};
    use std::sync::Arc;

    #[test]
    fn test_script_runner_starters_and_crlf_preservation() {
        let trimmed = execute_script_in_memory(
            "  alpha  \r\n  beta\t \r\n",
            BUILTIN_STARTER_MACROS[0].script_code,
            None,
        )
        .unwrap();
        assert_eq!(trimmed, "  alpha\r\n  beta\r\n");

        let json = execute_script_in_memory(
            r#"{"b":1,"a":true}"#,
            BUILTIN_STARTER_MACROS[1].script_code,
            None,
        )
        .unwrap();
        assert_eq!(json, "{\n  \"a\": true,\n  \"b\": 1\n}");

        let upper = execute_script_in_memory(
            "hello\r\nworld",
            BUILTIN_STARTER_MACROS[2].script_code,
            None,
        )
        .unwrap();
        assert_eq!(upper, "HELLO\r\nWORLD");

        let lower = execute_script_in_memory(
            "HELLO\r\nWORLD",
            BUILTIN_STARTER_MACROS[3].script_code,
            None,
        )
        .unwrap();
        assert_eq!(lower, "hello\r\nworld");

        let sorted = execute_script_in_memory(
            "charlie\r\nalpha\r\nbravo\r\n",
            BUILTIN_STARTER_MACROS[4].script_code,
            None,
        )
        .unwrap();
        assert_eq!(sorted, "alpha\r\nbravo\r\ncharlie\r\n");
    }

    #[test]
    fn test_script_runner_extended_transforms_and_case_variants() {
        let out = execute_script_in_memory(
            "  b \r\n  a \r\n  b \r\n",
            "trim_lines(true, true); deduplicate_lines(); buffer.sortLines({ descending: true }); buffer.replace('a', 'z');",
            None,
        )
        .unwrap();
        assert_eq!(out, "b\r\nz\r\n");

        assert_eq!(
            execute_script_in_memory("hello world", "buffer.transformCase('title');", None)
                .unwrap(),
            "Hello World"
        );
        assert_eq!(
            execute_script_in_memory("hello_world-test", "buffer.transformCase('camel');", None)
                .unwrap(),
            "helloWorldTest"
        );
        assert_eq!(
            execute_script_in_memory("helloWorld test", "buffer.transformCase('kebab');", None)
                .unwrap(),
            "hello-world-test"
        );
        assert_eq!(
            execute_script_in_memory("helloWorld-test", "buffer.transformCase('snake');", None)
                .unwrap(),
            "hello_world_test"
        );

        let num_sorted = execute_script_in_memory(
            "10\n2\nalpha\n1",
            "buffer.sortLines({ numeric: true, caseInsensitive: true });",
            None,
        )
        .unwrap();
        assert_eq!(num_sorted, "1\n2\n10\nalpha");
    }

    #[test]
    fn test_script_runner_rejects_restricted_apis_and_honors_cancel() {
        for bad in [
            "fetch('https://evil.test');",
            "new XMLHttpRequest();",
            "new WebSocket('ws://evil');",
            "Function('return 1')();",
            "eval('1+1');",
            "importScripts('x.js');",
            "std::fs::read('/etc/passwd');",
            "std::net::TcpStream::connect('1.2.3.4:80');",
            "Command::new('sh');",
            "unknownMethod();",
        ] {
            let err = execute_script_in_memory("text", bad, None).unwrap_err();
            assert!(
                matches!(err, DesktopError::SandboxError(_)),
                "expected SandboxError for `{bad}`, got {err:?}"
            );
        }

        // Literal text inside replace() is allowed.
        let replaced =
            execute_script_in_memory("use fetch", "buffer.replace('fetch', 'safe');", None)
                .unwrap();
        assert_eq!(replaced, "use safe");

        let cancel = Arc::new(AtomicBool::new(false));
        let cancel_clone = Arc::clone(&cancel);
        let handle = thread::spawn(move || {
            thread::sleep(Duration::from_millis(25));
            cancel_clone.store(true, Ordering::SeqCst);
        });
        let loop_err =
            execute_script_in_memory("abc", "while (true) {}", Some(&cancel)).unwrap_err();
        handle.join().unwrap();
        assert!(matches!(loop_err, DesktopError::ScriptAborted));
    }

    #[test]
    fn test_keystroke_macro_playback() {
        let rec = MacroRecord {
            id: "k1".to_string(),
            name: "Insert and clean".to_string(),
            description: None,
            kind: MacroKind::Keystroke,
            tags: vec![],
            created_at: 1,
            updated_at: 1,
            shortcut: None,
            repeat_count: 2,
            actions: vec![
                MacroAction::InsertText {
                    text: "ab!".to_string(),
                },
                MacroAction::DeleteBackward { count: 1 },
            ],
            script_code: None,
        };
        let out = execute_macro_record(
            "start-",
            &rec,
            Duration::from_millis(DEFAULT_SCRIPT_TIMEOUT_MS),
            None,
        )
        .unwrap();
        assert_eq!(out, "start-abab");

        let too_many = MacroRecord {
            repeat_count: (MAX_REPEAT_COUNT as u32) + 1,
            ..rec
        };
        assert!(matches!(
            execute_macro_record(
                "start-",
                &too_many,
                Duration::from_millis(DEFAULT_SCRIPT_TIMEOUT_MS),
                None,
            ),
            Err(DesktopError::SandboxError(_))
        ));
    }

    #[test]
    fn test_repeat_count_and_exponential_output_bounds() {
        let err = execute_script_in_memory("a", "repeat(1000000000) {}", None).unwrap_err();
        assert!(
            matches!(err, DesktopError::SandboxError(_)),
            "expected SandboxError for huge repeat, got {err:?}"
        );

        let oom_err =
            execute_script_in_memory("a", "repeat(40) { buffer.replace('a', 'aa'); }", None)
                .unwrap_err();
        assert!(
            matches!(oom_err, DesktopError::SandboxError(_)),
            "expected SandboxError for exponential replace growth, got {oom_err:?}"
        );
    }

    #[test]
    fn test_comments_with_quotes_and_semicolons_do_not_break_parsing() {
        let script = r#"
            // don't; break
            buffer.replace(
                'a', // don't; break
                'b' /* ' ; ) */
            ) // don't; break
            ;
            /* multi-line
               don't; break } )
            */
            repeat(2) { // don't; break }
                buffer.transformCase('upper') // trailing; '
                ;
            }
        "#;
        let out = execute_script_in_memory("cat", script, None).unwrap();
        assert_eq!(out, "CBT");
    }

    #[test]
    fn test_nested_repeat_depth_and_total_ops_budget() {
        let mut deeply_nested = String::from("buffer.trimLines();");
        for _ in 0..=MAX_SCRIPT_NESTING_DEPTH {
            deeply_nested = format!("repeat(1) {{ {deeply_nested} }}");
        }
        let depth_err = execute_script_in_memory("x", &deeply_nested, None).unwrap_err();
        assert!(
            matches!(depth_err, DesktopError::SandboxError(_)),
            "expected SandboxError for nesting depth > {MAX_SCRIPT_NESTING_DEPTH}, got {depth_err:?}"
        );

        let quadratic_empty = "repeat(10000) { repeat(10000) {} }";
        let ops_err = execute_script_in_memory("x", quadratic_empty, None).unwrap_err();
        assert!(
            matches!(ops_err, DesktopError::SandboxError(_)),
            "expected SandboxError for nested repeat ops exhaustion, got {ops_err:?}"
        );

        let quadratic_work = "repeat(10000) { repeat(10000) { buffer.trimLines(); } }";
        let work_err = execute_script_in_memory("x", quadratic_work, None).unwrap_err();
        assert!(
            matches!(work_err, DesktopError::SandboxError(_)),
            "expected SandboxError for nested repeat work exhaustion, got {work_err:?}"
        );
    }

    #[test]
    fn test_proactive_output_and_ipc_bounds() {
        let oversized_text = "a".repeat(MAX_SCRIPT_OUTPUT_BYTES + 1);
        let entry_err =
            execute_script_in_memory(&oversized_text, "buffer.trimLines();", None).unwrap_err();
        assert!(matches!(entry_err, DesktopError::SandboxError(_)));

        // '\u{0390}' (2 bytes) expands to 6 bytes on `.to_uppercase()` (3x expansion).
        let expanding_case_input = "\u{0390}".repeat((MAX_SCRIPT_OUTPUT_BYTES / 6) + 4096);
        assert!(expanding_case_input.len() < MAX_SCRIPT_OUTPUT_BYTES);
        let case_err = execute_script_in_memory(
            &expanding_case_input,
            "buffer.transformCase('upper');",
            None,
        )
        .unwrap_err();
        assert!(matches!(case_err, DesktopError::SandboxError(_)));

        // Compact nested JSON array (~200 KB) that exceeds 64 MiB when formatted with indent=8.
        let mut json_input = "[".repeat(100);
        for i in 0..100_000 {
            if i > 0 {
                json_input.push(',');
            }
            json_input.push('0');
        }
        json_input.push_str(&"]".repeat(100));
        assert!(json_input.len() < MAX_SCRIPT_OUTPUT_BYTES);
        let json_err =
            execute_script_in_memory(&json_input, "buffer.formatJson({ indent: 8 });", None)
                .unwrap_err();
        assert!(matches!(json_err, DesktopError::SandboxError(_)));

        // Bounded IPC reader rejects payloads larger than the limit.
        let ok = read_bounded_bytes(io::Cursor::new(b"abcd"), 4, "test").unwrap();
        assert_eq!(ok, b"abcd");
        let ipc_err = read_bounded_bytes(io::Cursor::new(b"abcde"), 4, "test").unwrap_err();
        assert_eq!(ipc_err.kind(), io::ErrorKind::InvalidData);
    }
}
