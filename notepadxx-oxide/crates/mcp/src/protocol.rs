//! Bounded newline-delimited JSON-RPC 2.0 framing and envelope validation.

use serde::Serialize;
use serde_json::Value;
use std::io::{self, BufRead, Write};
use thiserror::Error;

pub const PARSE_ERROR: i64 = -32700;
pub const INVALID_REQUEST: i64 = -32600;
pub const METHOD_NOT_FOUND: i64 = -32601;
pub const INVALID_PARAMS: i64 = -32602;
pub const INTERNAL_ERROR: i64 = -32603;
pub const RESOURCE_NOT_FOUND: i64 = -32002;

#[derive(Error, Debug)]
pub enum FrameError {
    #[error("JSON-RPC frame exceeded maximum size of {max_bytes} bytes")]
    FrameTooLarge { max_bytes: usize },

    #[error("I/O error: {0}")]
    Io(#[from] io::Error),
}

/// Validated incoming JSON-RPC 2.0 request or notification (`id == None`).
#[derive(Debug, Clone, PartialEq)]
pub struct JsonRpcRequest {
    pub id: Option<Value>,
    pub method: String,
    pub params: Option<Value>,
}

/// JSON-RPC 2.0 error object.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct JsonRpcErrorObject {
    pub code: i64,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<Value>,
}

/// Outgoing JSON-RPC 2.0 response envelope.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct JsonRpcResponse {
    pub jsonrpc: &'static str,
    pub id: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<JsonRpcErrorObject>,
}

impl JsonRpcResponse {
    pub fn success(id: Value, result: Value) -> Self {
        Self {
            jsonrpc: "2.0",
            id,
            result: Some(result),
            error: None,
        }
    }

    pub fn error(id: Value, code: i64, message: impl Into<String>) -> Self {
        Self {
            jsonrpc: "2.0",
            id,
            result: None,
            error: Some(JsonRpcErrorObject {
                code,
                message: message.into(),
                data: None,
            }),
        }
    }
}

/// Outgoing JSON-RPC 2.0 notification envelope.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct JsonRpcNotification {
    pub jsonrpc: &'static str,
    pub method: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub params: Option<Value>,
}

impl JsonRpcNotification {
    pub fn new(method: impl Into<String>, params: Option<Value>) -> Self {
        Self {
            jsonrpc: "2.0",
            method: method.into(),
            params,
        }
    }
}

/// Reads a single newline-delimited frame bounded by `max_bytes` using `fill_buf`/`consume`.
///
/// Oversized lines are drained until `\n` or EOF without unbounded allocation and return
/// `Err(FrameError::FrameTooLarge { max_bytes })` so subsequent frames recover cleanly.
pub fn read_ndjson_frame<R: BufRead>(
    reader: &mut R,
    max_bytes: usize,
) -> Result<Option<Vec<u8>>, FrameError> {
    let mut buf = Vec::new();
    let mut oversized = false;
    let mut seen_any = false;

    loop {
        let available = reader.fill_buf()?;
        if available.is_empty() {
            if !seen_any {
                return Ok(None);
            }
            if oversized {
                return Err(FrameError::FrameTooLarge { max_bytes });
            }
            if buf.last() == Some(&b'\r') {
                buf.pop();
            }
            if buf.iter().all(|b| b.is_ascii_whitespace()) {
                return Ok(None);
            }
            return Ok(Some(buf));
        }

        seen_any = true;
        if let Some(nl_idx) = available.iter().position(|&b| b == b'\n') {
            if !oversized {
                let line_part = &available[..nl_idx];
                if buf.len() + line_part.len() > max_bytes {
                    oversized = true;
                    buf.clear();
                } else {
                    buf.extend_from_slice(line_part);
                }
            }
            reader.consume(nl_idx + 1);

            if oversized {
                return Err(FrameError::FrameTooLarge { max_bytes });
            }
            if buf.last() == Some(&b'\r') {
                buf.pop();
            }
            if buf.iter().all(|b| b.is_ascii_whitespace()) {
                buf.clear();
                seen_any = false;
                continue;
            }
            return Ok(Some(buf));
        }

        let len = available.len();
        if !oversized {
            if buf.len() + len > max_bytes {
                oversized = true;
                buf.clear();
            } else {
                buf.extend_from_slice(available);
            }
        }
        reader.consume(len);
    }
}

/// Parses and validates a single JSON-RPC 2.0 frame into a request or error response.
pub fn parse_jsonrpc_frame(bytes: &[u8]) -> Result<JsonRpcRequest, Box<JsonRpcResponse>> {
    let value: Value = match serde_json::from_slice(bytes) {
        Ok(v) => v,
        Err(err) => {
            return Err(Box::new(JsonRpcResponse::error(
                Value::Null,
                PARSE_ERROR,
                format!("Parse error: {err}"),
            )));
        }
    };

    let Some(obj) = value.as_object() else {
        return Err(Box::new(JsonRpcResponse::error(
            Value::Null,
            INVALID_REQUEST,
            "Invalid Request: expected JSON object",
        )));
    };

    let id = match obj.get("id") {
        None => None,
        Some(raw_id) if raw_id.is_string() || raw_id.is_number() || raw_id.is_null() => {
            Some(raw_id.clone())
        }
        Some(_) => {
            return Err(Box::new(JsonRpcResponse::error(
                Value::Null,
                INVALID_REQUEST,
                "Invalid Request: 'id' must be string, number, or null",
            )));
        }
    };
    let reply_id = id.clone().unwrap_or(Value::Null);

    if obj.get("jsonrpc").and_then(Value::as_str) != Some("2.0") {
        return Err(Box::new(JsonRpcResponse::error(
            reply_id,
            INVALID_REQUEST,
            "Invalid Request: 'jsonrpc' must be \"2.0\"",
        )));
    }

    let Some(method) = obj.get("method").and_then(Value::as_str) else {
        return Err(Box::new(JsonRpcResponse::error(
            reply_id,
            INVALID_REQUEST,
            "Invalid Request: missing string 'method'",
        )));
    };
    if method.is_empty() {
        return Err(Box::new(JsonRpcResponse::error(
            reply_id,
            INVALID_REQUEST,
            "Invalid Request: 'method' cannot be empty",
        )));
    }

    let params = match obj.get("params") {
        None | Some(Value::Null) => None,
        Some(p) if p.is_object() || p.is_array() => Some(p.clone()),
        Some(_) => {
            return Err(Box::new(JsonRpcResponse::error(
                reply_id,
                INVALID_REQUEST,
                "Invalid Request: 'params' must be an object or array",
            )));
        }
    };

    Ok(JsonRpcRequest {
        id,
        method: method.to_string(),
        params,
    })
}

/// Writes one compact JSON line followed by `\n` and flushes `writer`.
pub fn write_json_line<W: Write, T: Serialize>(writer: &mut W, value: &T) -> io::Result<()> {
    serde_json::to_writer(&mut *writer, value).map_err(io::Error::other)?;
    writer.write_all(b"\n")?;
    writer.flush()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::BufReader;

    #[test]
    fn test_ndjson_framing_oversized_recovery_and_blank_lines() {
        let input = format!(
            "\n  \n{}\n{{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}}\n",
            "x".repeat(200)
        );
        let mut reader = BufReader::with_capacity(16, input.as_bytes());

        let first = read_ndjson_frame(&mut reader, 64);
        assert!(matches!(
            first,
            Err(FrameError::FrameTooLarge { max_bytes: 64 })
        ));

        let second = read_ndjson_frame(&mut reader, 64)
            .unwrap()
            .expect("second frame");
        let parsed = parse_jsonrpc_frame(&second).unwrap();
        assert_eq!(parsed.method, "ping");
        assert_eq!(parsed.id, Some(Value::from(1)));

        assert!(read_ndjson_frame(&mut reader, 64).unwrap().is_none());
    }

    #[test]
    fn test_parse_jsonrpc_errors_and_notifications() {
        let parse_err = parse_jsonrpc_frame(b"{bad json").unwrap_err();
        assert_eq!(parse_err.error.as_ref().unwrap().code, PARSE_ERROR);

        let not_obj = parse_jsonrpc_frame(b"[1,2,3]").unwrap_err();
        assert_eq!(not_obj.error.as_ref().unwrap().code, INVALID_REQUEST);

        let bad_ver =
            parse_jsonrpc_frame(br#"{"jsonrpc":"1.0","id":9,"method":"ping"}"#).unwrap_err();
        assert_eq!(bad_ver.error.as_ref().unwrap().code, INVALID_REQUEST);
        assert_eq!(bad_ver.id, Value::from(9));

        let notif =
            parse_jsonrpc_frame(br#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#)
                .unwrap();
        assert!(notif.id.is_none());
        assert_eq!(notif.method, "notifications/initialized");
    }
}
