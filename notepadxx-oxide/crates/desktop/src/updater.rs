//! Remote SemVer update checker mirroring `src/lib/update-checker.ts`.

use crate::assets::{HttpTransport, TransportError};
use notepadxx_core::parity::{compare_semver, is_valid_semver};
use serde::{Deserialize, Serialize};
use std::cmp::Ordering as CmpOrdering;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const DEFAULT_TIMEOUT_MS: u64 = 7_000;
pub const DEFAULT_APP_VERSION: &str = env!("CARGO_PKG_VERSION");

/// Status of an update check request.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum UpdateCheckStatus {
    Idle,
    Checking,
    UpToDate,
    UpdateAvailable,
    Offline,
    Error,
}

/// Structured outcome of a remote `version.json` check.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateCheckResult {
    pub status: UpdateCheckStatus,
    pub message: String,
    pub version: Option<String>,
    pub release_date: Option<String>,
    pub notes: Option<String>,
    pub commit_hash: Option<String>,
    pub error: Option<String>,
}

/// Options controlling `check_remote_version`.
#[derive(Debug, Clone)]
pub struct CheckUpdateOptions {
    pub base_url: String,
    pub timeout_ms: u64,
    pub current_version: String,
    pub cancel: Option<Arc<AtomicBool>>,
}

impl Default for CheckUpdateOptions {
    fn default() -> Self {
        Self {
            base_url: "http://127.0.0.1".to_string(),
            timeout_ms: DEFAULT_TIMEOUT_MS,
            current_version: DEFAULT_APP_VERSION.to_string(),
            cancel: None,
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemoteVersionPayload {
    version: Option<String>,
    #[serde(alias = "release_date")]
    release_date: Option<String>,
    notes: Option<String>,
    #[serde(alias = "commit_hash")]
    commit_hash: Option<String>,
}

fn error_result(message: impl Into<String>, error: impl Into<String>) -> UpdateCheckResult {
    UpdateCheckResult {
        status: UpdateCheckStatus::Error,
        message: message.into(),
        version: None,
        release_date: None,
        notes: None,
        commit_hash: None,
        error: Some(error.into()),
    }
}

fn build_version_url(base_url: &str, nonce: u128) -> Result<String, &'static str> {
    if base_url.is_empty()
        || base_url
            .bytes()
            .any(|b| b < 0x20 || b == 0x7f || b.is_ascii_whitespace())
        || base_url
            .chars()
            .any(|c| c.is_control() || c.is_whitespace())
    {
        return Err("Invalid update server URL.");
    }
    let before_frag = base_url.split('#').next().unwrap_or(base_url);
    let (path_part, query_part) = match before_frag.split_once('?') {
        Some((path, query)) => (path, Some(query)),
        None => (before_frag, None),
    };
    let clean_path = path_part.trim_end_matches('/');
    if clean_path.is_empty() {
        return Err("Invalid update server URL.");
    }
    let trimmed_query = query_part
        .map(|q| q.trim_end_matches('&'))
        .filter(|q| !q.is_empty());
    match trimmed_query {
        Some(q) => Ok(format!("{clean_path}/version.json?{q}&_t={nonce}")),
        None => Ok(format!("{clean_path}/version.json?_t={nonce}")),
    }
}

/// Fetches `version.json` over `transport` and validates SemVer precedence against `opts.current_version`.
pub fn check_remote_version(
    transport: &dyn HttpTransport,
    opts: &CheckUpdateOptions,
) -> UpdateCheckResult {
    if !transport.is_online() {
        return UpdateCheckResult {
            status: UpdateCheckStatus::Offline,
            message: "You are currently offline. Update check requires an internet connection."
                .to_string(),
            version: None,
            release_date: None,
            notes: None,
            commit_hash: None,
            error: None,
        };
    }

    if opts
        .cancel
        .as_ref()
        .is_some_and(|flag| flag.load(Ordering::SeqCst))
    {
        return error_result("Update check was cancelled.", "Aborted");
    }

    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis());
    let Ok(url) = build_version_url(&opts.base_url, nonce) else {
        return error_result("Invalid update server URL.", "INVALID_BASE_URL");
    };

    let timeout = Duration::from_millis(opts.timeout_ms);
    let resp = match transport.get(&url, timeout, opts.cancel.as_deref()) {
        Ok(r) => r,
        Err(TransportError::Offline) => {
            return UpdateCheckResult {
                status: UpdateCheckStatus::Offline,
                message: "You are currently offline. Update check requires an internet connection."
                    .to_string(),
                version: None,
                release_date: None,
                notes: None,
                commit_hash: None,
                error: None,
            };
        }
        Err(TransportError::Aborted) => {
            return error_result("Update check was cancelled.", "Aborted");
        }
        Err(TransportError::Timeout) => {
            return error_result(
                "Update check timed out. Please check your connection and try again.",
                "TIMEOUT",
            );
        }
        Err(err) => {
            let msg = err.to_string();
            return error_result(format!("Unable to contact update server: {msg}"), msg);
        }
    };

    if !(200..300).contains(&resp.status) {
        return error_result(
            format!("Update server returned HTTP {} (Error).", resp.status),
            format!("HTTP_{}", resp.status),
        );
    }

    let Ok(payload) = serde_json::from_slice::<RemoteVersionPayload>(&resp.body) else {
        return error_result(
            "Received invalid version data from update server.",
            "INVALID_VERSION_SCHEMA",
        );
    };

    let Some(raw_version) = payload.version else {
        return error_result(
            "Received invalid version data from update server.",
            "INVALID_VERSION_SCHEMA",
        );
    };

    let remote_ver = raw_version.trim();
    if !is_valid_semver(remote_ver) {
        return error_result(
            "Received invalid version data from update server.",
            "INVALID_VERSION_SCHEMA",
        );
    }

    if !is_valid_semver(&opts.current_version) {
        return error_result(
            "Current application version is not valid SemVer.",
            "INVALID_CURRENT_VERSION",
        );
    }

    let Some(cmp) = compare_semver(remote_ver, &opts.current_version) else {
        return error_result(
            "Unable to compare version numbers.",
            "INVALID_CURRENT_VERSION",
        );
    };

    if cmp == CmpOrdering::Greater {
        return UpdateCheckResult {
            status: UpdateCheckStatus::UpdateAvailable,
            message: format!("Version v{remote_ver} is available!"),
            version: Some(remote_ver.to_string()),
            release_date: payload.release_date,
            notes: payload.notes,
            commit_hash: payload.commit_hash,
            error: None,
        };
    }

    UpdateCheckResult {
        status: UpdateCheckStatus::UpToDate,
        message: format!("NotepadXX Oxide is up to date (v{}).", opts.current_version),
        version: Some(opts.current_version.clone()),
        release_date: payload.release_date,
        notes: None,
        commit_hash: payload.commit_hash,
        error: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::assets::HttpResponse;

    struct StubTransport {
        online: bool,
        outcome: Result<HttpResponse, TransportError>,
    }

    impl HttpTransport for StubTransport {
        fn is_online(&self) -> bool {
            self.online
        }

        fn get(
            &self,
            _url: &str,
            _timeout: Duration,
            cancel: Option<&AtomicBool>,
        ) -> Result<HttpResponse, TransportError> {
            if !self.online {
                return Err(TransportError::Offline);
            }
            if cancel.is_some_and(|c| c.load(Ordering::SeqCst)) {
                return Err(TransportError::Aborted);
            }
            self.outcome.clone()
        }
    }

    #[test]
    fn test_updater_offline_abort_timeout_and_http_errors() {
        let opts = CheckUpdateOptions {
            base_url: "http://127.0.0.1:9000".to_string(),
            current_version: "1.3.1".to_string(),
            ..Default::default()
        };

        let offline = StubTransport {
            online: false,
            outcome: Err(TransportError::Offline),
        };
        assert_eq!(
            check_remote_version(&offline, &opts).status,
            UpdateCheckStatus::Offline
        );

        let cancel = Arc::new(AtomicBool::new(true));
        let aborted_opts = CheckUpdateOptions {
            cancel: Some(cancel),
            ..opts.clone()
        };
        let ok_stub = StubTransport {
            online: true,
            outcome: Ok(HttpResponse {
                status: 200,
                content_type: Some("application/json".to_string()),
                body: br#"{"version":"2.0.0"}"#.to_vec(),
            }),
        };
        let abort_res = check_remote_version(&ok_stub, &aborted_opts);
        assert_eq!(abort_res.status, UpdateCheckStatus::Error);
        assert_eq!(abort_res.error.as_deref(), Some("Aborted"));

        let timeout_stub = StubTransport {
            online: true,
            outcome: Err(TransportError::Timeout),
        };
        let timeout_res = check_remote_version(&timeout_stub, &opts);
        assert_eq!(timeout_res.status, UpdateCheckStatus::Error);
        assert_eq!(timeout_res.error.as_deref(), Some("TIMEOUT"));

        let http_err_stub = StubTransport {
            online: true,
            outcome: Ok(HttpResponse {
                status: 503,
                content_type: None,
                body: b"unavailable".to_vec(),
            }),
        };
        let http_res = check_remote_version(&http_err_stub, &opts);
        assert_eq!(http_res.status, UpdateCheckStatus::Error);
        assert_eq!(http_res.error.as_deref(), Some("HTTP_503"));
    }

    #[test]
    fn test_updater_semver_validation_and_precedence() {
        let opts = CheckUpdateOptions {
            base_url: "http://127.0.0.1:9000/".to_string(),
            current_version: "1.3.1".to_string(),
            ..Default::default()
        };

        let bad_schema = StubTransport {
            online: true,
            outcome: Ok(HttpResponse {
                status: 200,
                content_type: Some("application/json".to_string()),
                body: br#"{"version":"not-semver"}"#.to_vec(),
            }),
        };
        let bad_res = check_remote_version(&bad_schema, &opts);
        assert_eq!(bad_res.status, UpdateCheckStatus::Error);
        assert_eq!(bad_res.error.as_deref(), Some("INVALID_VERSION_SCHEMA"));

        let newer = StubTransport {
            online: true,
            outcome: Ok(HttpResponse {
                status: 200,
                content_type: Some("application/json".to_string()),
                body: br#"{"version":"1.4.0","releaseDate":"2026-11-27","notes":"Oxide","commitHash":"abc1234"}"#.to_vec(),
            }),
        };
        let avail = check_remote_version(&newer, &opts);
        assert_eq!(avail.status, UpdateCheckStatus::UpdateAvailable);
        assert_eq!(avail.version.as_deref(), Some("1.4.0"));
        assert_eq!(avail.release_date.as_deref(), Some("2026-11-27"));
        assert_eq!(avail.notes.as_deref(), Some("Oxide"));
        assert_eq!(avail.commit_hash.as_deref(), Some("abc1234"));

        let prerelease = StubTransport {
            online: true,
            outcome: Ok(HttpResponse {
                status: 200,
                content_type: Some("application/json".to_string()),
                body: br#"{"version":"1.3.1-rc.1"}"#.to_vec(),
            }),
        };
        let up_to_date = check_remote_version(&prerelease, &opts);
        assert_eq!(up_to_date.status, UpdateCheckStatus::UpToDate);
        assert_eq!(up_to_date.version.as_deref(), Some("1.3.1"));
    }

    #[test]
    fn test_updater_rejects_invalid_current_version() {
        let valid_remote = StubTransport {
            online: true,
            outcome: Ok(HttpResponse {
                status: 200,
                content_type: Some("application/json".to_string()),
                body: br#"{"version":"2.0.0"}"#.to_vec(),
            }),
        };
        for bad_ver in ["not-semver", "", "1.2.3.4", "1.2.3-"] {
            let opts = CheckUpdateOptions {
                base_url: "http://127.0.0.1:9000".to_string(),
                current_version: bad_ver.to_string(),
                ..Default::default()
            };
            let res = check_remote_version(&valid_remote, &opts);
            assert_eq!(
                res.status,
                UpdateCheckStatus::Error,
                "expected Error for invalid current_version {bad_ver:?}"
            );
            assert_eq!(res.error.as_deref(), Some("INVALID_CURRENT_VERSION"));
        }
    }

    #[test]
    fn test_updater_query_string_joining_and_url_validation() {
        use std::sync::Mutex;

        struct RecordingTransport {
            seen_urls: Mutex<Vec<String>>,
        }
        impl HttpTransport for RecordingTransport {
            fn is_online(&self) -> bool {
                true
            }
            fn get(
                &self,
                url: &str,
                _timeout: Duration,
                _cancel: Option<&AtomicBool>,
            ) -> Result<HttpResponse, TransportError> {
                self.seen_urls.lock().unwrap().push(url.to_string());
                Ok(HttpResponse {
                    status: 200,
                    content_type: Some("application/json".to_string()),
                    body: br#"{"version":"1.3.1"}"#.to_vec(),
                })
            }
        }

        let transport = RecordingTransport {
            seen_urls: Mutex::new(Vec::new()),
        };

        let cases = [
            (
                "http://127.0.0.1:9000",
                "http://127.0.0.1:9000/version.json?_t=",
            ),
            (
                "http://127.0.0.1:9000/",
                "http://127.0.0.1:9000/version.json?_t=",
            ),
            (
                "http://127.0.0.1:9000/updates?channel=beta",
                "http://127.0.0.1:9000/updates/version.json?channel=beta&_t=",
            ),
            (
                "http://127.0.0.1:9000/updates/?channel=beta&",
                "http://127.0.0.1:9000/updates/version.json?channel=beta&_t=",
            ),
            (
                "http://127.0.0.1:9000?",
                "http://127.0.0.1:9000/version.json?_t=",
            ),
        ];

        for (base, expected_prefix) in cases {
            let opts = CheckUpdateOptions {
                base_url: base.to_string(),
                current_version: "1.3.1".to_string(),
                ..Default::default()
            };
            let res = check_remote_version(&transport, &opts);
            assert_eq!(res.status, UpdateCheckStatus::UpToDate);
            let recorded = transport.seen_urls.lock().unwrap().pop().unwrap();
            assert!(
                recorded.starts_with(expected_prefix),
                "base={base:?} produced {recorded:?}, expected prefix {expected_prefix:?}"
            );
            assert_eq!(
                recorded.matches('?').count(),
                1,
                "expected single '?' in {recorded:?}"
            );
        }

        for bad_base in [
            "",
            "http://127.0.0.1:9000\r\nX-Test: 1",
            "http://127.0.0.1:9000 /updates",
            "http://127.0.0.1:9000\t",
        ] {
            let opts = CheckUpdateOptions {
                base_url: bad_base.to_string(),
                current_version: "1.3.1".to_string(),
                ..Default::default()
            };
            let res = check_remote_version(&transport, &opts);
            assert_eq!(res.status, UpdateCheckStatus::Error);
            assert_eq!(res.error.as_deref(), Some("INVALID_BASE_URL"));
        }
    }
}
