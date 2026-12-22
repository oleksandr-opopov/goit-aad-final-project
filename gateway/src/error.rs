//! Формат помилок REST (PROTOCOLS §7): `{"status":"error","error":…,"code":…}`. Стеки не повертаємо.

use axum::{
    http::{HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    Json,
};
use serde_json::json;

pub fn api_err(status: StatusCode, code: &str, message: &str) -> Response {
    (status, Json(json!({"status": "error", "error": message, "code": code}))).into_response()
}

/// 429 з `Retry-After` (PROTOCOLS §2, SEC-05).
pub fn rate_limited(session_id: &str, retry_after: u64) -> Response {
    let body = json!({
        "session_id": session_id,
        "status": "rate_limited",
        "answer": null,
        "pending_approval": null,
        "agents_used": [],
        "tools_called": [],
        "stop_reason": null,
        "pii_masked": [],
        "latency_ms": 0,
    });
    let mut resp = (StatusCode::TOO_MANY_REQUESTS, Json(body)).into_response();
    if let Ok(v) = HeaderValue::from_str(&retry_after.to_string()) {
        resp.headers_mut().insert(header::RETRY_AFTER, v);
    }
    resp
}

/// 422 з `status: blocked` і `reason` (PROTOCOLS §2, input guard).
pub fn blocked(session_id: &str, reason: &str) -> Response {
    let body = json!({
        "session_id": session_id,
        "status": "blocked",
        "reason": reason,
        "answer": null,
        "pending_approval": null,
        "agents_used": [],
        "tools_called": [],
        "stop_reason": null,
        "pii_masked": [],
        "latency_ms": 0,
    });
    (StatusCode::UNPROCESSABLE_ENTITY, Json(body)).into_response()
}
