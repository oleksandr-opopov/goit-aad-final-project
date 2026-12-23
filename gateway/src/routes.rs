//! REST gateway (P-01, PROTOCOLS §2): auth, валідація, rate limit, input guard, проксі до orchestrator, output guard.

use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path, Request, State},
    http::{Method, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{sync::Arc, time::Instant};
use subtle::ConstantTimeEq;

use crate::config::Config;
use crate::error::{api_err, blocked, rate_limited};
use crate::guard::{Verdict, check_input};
use crate::pii::mask_json;
use crate::ratelimit::RateLimiter;
use crate::upstream::{Upstream, UpstreamError, UpstreamReply};

#[derive(Clone)]
pub struct AppState {
    pub cfg: Arc<Config>,
    pub upstream: Arc<Upstream>,
    pub feedback: Arc<Upstream>,
    pub records: Arc<Upstream>,
    pub limiter: Arc<RateLimiter>,
}

impl AppState {
    pub fn new(cfg: Config) -> Self {
        let upstream = Upstream::new(&cfg.orchestrator_url, &cfg.service_token, cfg.upstream_timeout_sec);
        let limiter = RateLimiter::new(cfg.rate_limit_max, cfg.rate_limit_window_sec);
        let feedback = Upstream::new(&cfg.feedback_service_url, &cfg.service_token, cfg.upstream_timeout_sec);
        let records = Upstream::new(&cfg.records_service_url, &cfg.service_token, cfg.upstream_timeout_sec);
        Self {
            cfg: Arc::new(cfg),
            upstream: Arc::new(upstream),
            feedback: Arc::new(feedback),
            records: Arc::new(records),
            limiter: Arc::new(limiter),
        }
    }
}

#[derive(Deserialize)]
struct MessageIn {
    message: String,
    /// Ідентифікатор клієнта для аудиту (необов'язковий). Довіряється ключу API, як і решта тіла запиту.
    #[serde(default)]
    client_id: Option<String>,
}

/// Допустимі ідентифікатори (client_id, approver_id, фільтри аудиту): ASCII-літери, цифри, `_ . -`, до 64 символів.
pub fn safe_token(v: &str) -> bool {
    !v.is_empty() && v.len() <= 64 && v.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-'))
}

#[derive(Deserialize)]
struct FeedbackIn {
    #[serde(default)]
    session_id: Option<String>,
    text: String,
}

#[derive(Deserialize)]
struct DecisionIn {
    decision: String,
    approver_id: String,
    #[serde(default)]
    reason: String,
    #[serde(default)]
    args: Value,
}

pub fn router(state: AppState) -> Router {
    let v1 = Router::new()
        .route("/v1/sessions", post(create_session))
        .route("/v1/sessions/{id}/messages", post(post_message))
        .route("/v1/sessions/{id}", get(get_session))
        .route("/v1/sessions/{id}/approval", get(get_approval).post(post_approval))
        .route("/v1/feedback", post(post_feedback))
        .route_layer(middleware::from_fn_with_state(state.clone(), require_api_key))
        .layer(DefaultBodyLimit::max(16 * 1024));
    Router::new()
        .route("/healthz", get(healthz))
        .merge(v1)
        .merge(crate::admin::router(state.clone()))
        .with_state(state)
}

async fn healthz() -> Json<Value> {
    Json(json!({"status": "ok"}))
}

/// SEC-01: X-API-Key порівнюється в сталий час з кожним ключем зі списку.
async fn require_api_key(State(st): State<AppState>, req: Request, next: Next) -> Response {
    let provided = req.headers().get("x-api-key").and_then(|v| v.to_str().ok()).unwrap_or("").as_bytes().to_vec();
    let ok = st
        .cfg
        .api_keys
        .iter()
        .fold(false, |acc, k| acc | bool::from(k.as_bytes().ct_eq(&provided)));
    if !ok {
        return api_err(StatusCode::UNAUTHORIZED, "unauthorized", "немає або невірний X-API-Key");
    }
    next.run(req).await
}

/// Q-31/Q-28: сервер видає сесії з префіксом `ses_` і 32 hex-символами. Цифри клієнта не можуть бути схожими на РНОКПП.
fn new_session_id() -> String {
    format!("ses_{}", uuid::Uuid::new_v4().simple())
}

async fn create_session() -> Response {
    (StatusCode::CREATED, Json(json!({"session_id": new_session_id()}))).into_response()
}

fn valid_session_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

fn invalid_session() -> Response {
    api_err(StatusCode::BAD_REQUEST, "invalid_session_id", "session_id має відповідати ^[A-Za-z0-9_-]{1,64}$")
}

async fn post_message(State(st): State<AppState>, Path(id): Path<String>, body: Bytes) -> Response {
    if !valid_session_id(&id) {
        return invalid_session();
    }
    let input: MessageIn = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(_) => return api_err(StatusCode::BAD_REQUEST, "invalid_body", "очікується {\"message\": \"…\"}"),
    };
    // порядок як у guarded_turn: спочатку rate limit, потім input guard (SEC-05, SEC-06)
    if let Err(wait) = st.limiter.check(&id, Instant::now()) {
        return rate_limited(&id, wait);
    }
    let clean = match check_input(&input.message, st.cfg.max_message_chars) {
        Verdict::Clean(text) => text,
        Verdict::Blocked(reason) => return blocked(&id, reason),
    };
    if let Some(cid) = input.client_id.as_deref() {
        if !safe_token(cid) {
            return api_err(StatusCode::BAD_REQUEST, "invalid_body", "client_id: до 64 символів A-Za-z0-9_.-");
        }
    }
    let path = format!("/internal/v1/threads/{id}/messages");
    let payload = json!({"message": clean, "client_id": input.client_id});
    let reply = st.upstream.send(Method::POST, &path, Some(&payload)).await;
    relay_run_result(&id, reply)
}

async fn get_session(State(st): State<AppState>, Path(id): Path<String>) -> Response {
    if !valid_session_id(&id) {
        return invalid_session();
    }
    match thread_state(&st, &id).await {
        Ok(state) => Json(json!({
            "session_id": id,
            "status": state["status"],
            "messages_count": state["messages_count"],
            "pending_approval": state["pending_approval"],
        }))
        .into_response(),
        Err(resp) => resp,
    }
}

async fn get_approval(State(st): State<AppState>, Path(id): Path<String>) -> Response {
    if !valid_session_id(&id) {
        return invalid_session();
    }
    match thread_state(&st, &id).await {
        Ok(state) if !state["pending_approval"].is_null() => {
            let mut pending = state["pending_approval"].clone();
            mask_json(&mut pending, &mut Vec::new());
            Json(pending).into_response()
        }
        Ok(_) => api_err(StatusCode::NOT_FOUND, "no_pending_approval", "немає очікування погодження"),
        Err(resp) => resp,
    }
}

async fn post_approval(State(st): State<AppState>, Path(id): Path<String>, body: Bytes) -> Response {
    if !valid_session_id(&id) {
        return invalid_session();
    }
    let input: DecisionIn = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(_) => return api_err(StatusCode::BAD_REQUEST, "invalid_body", "потрібні decision, approver_id"),
    };
    if !matches!(input.decision.as_str(), "approve" | "edit" | "reject") || input.approver_id.trim().is_empty() {
        return api_err(StatusCode::BAD_REQUEST, "invalid_body", "decision ∈ {approve, edit, reject}; approver_id обов'язковий");
    }
    let payload = json!({
        "decision": input.decision,
        "approver_id": input.approver_id,
        "reason": input.reason,
        "args": if input.args.is_null() { json!({}) } else { input.args },
    });
    let path = format!("/internal/v1/threads/{id}/resume");
    let reply = st.upstream.send(Method::POST, &path, Some(&payload)).await;
    relay_run_result(&id, reply)
}

/// Стан потоку з orchestrator. Помилка вже оформлена як відповідь клієнту.
async fn thread_state(st: &AppState, id: &str) -> Result<Value, Response> {
    let path = format!("/internal/v1/threads/{id}");
    match st.upstream.send(Method::GET, &path, None).await {
        Ok(r) if r.status == 200 => Ok(r.body),
        other => Err(upstream_error(other)),
    }
}

/// Відповідь RunResult: маскування PII у всьому тілі відповіді (SEC-02) і поле `pii_masked`.
pub(crate) fn relay_run_result(session_id: &str, reply: Result<UpstreamReply, UpstreamError>) -> Response {
    match reply {
        Ok(r) if r.status == 200 => {
            let mut body = r.body;
            let mut found = Vec::new();
            mask_json(&mut body, &mut found);
            if let Value::Object(map) = &mut body {
                map.insert("session_id".into(), json!(session_id));
                map.insert("pii_masked".into(), json!(found));
            }
            (StatusCode::OK, Json(body)).into_response()
        }
        other => upstream_error(other),
    }
}

/// Перетворює збій orchestrator на код REST (PROTOCOLS §2).
fn upstream_error(reply: Result<UpstreamReply, UpstreamError>) -> Response {
    match reply {
        Err(UpstreamError::Timeout) => api_err(StatusCode::GATEWAY_TIMEOUT, "upstream_timeout", "перевищено тайм-аут оркестратора"),
        Err(UpstreamError::Unavailable) => api_err(StatusCode::SERVICE_UNAVAILABLE, "orchestrator_unavailable", "оркестратор недоступний"),
        Ok(r) => match r.status {
            404 => api_err(StatusCode::NOT_FOUND, "no_pending_approval", "немає очікування погодження"),
            409 => api_err(StatusCode::CONFLICT, "conflict", "потік зайнятий або рішення не відповідає очікуванню"),
            504 => api_err(StatusCode::GATEWAY_TIMEOUT, "upstream_timeout", "перевищено тайм-аут оркестратора"),
            _ => api_err(StatusCode::SERVICE_UNAVAILABLE, "orchestrator_unavailable", "оркестратор повернув помилку"),
        },
    }
}

/// POST /v1/feedback (S4): input guard і PII-маскування як у повідомленнях, далі feedback-service.
/// Відповідь feedback-service (200 оцінено / 202 quality_pending / 503 event_pending) передається як є.
async fn post_feedback(State(st): State<AppState>, Json(input): Json<FeedbackIn>) -> Response {
    if let Some(sid) = input.session_id.as_deref() {
        if !valid_session_id(sid) {
            return invalid_session();
        }
    }
    let key = input.session_id.clone().unwrap_or_else(|| "feedback-anon".into());
    if let Err(wait) = st.limiter.check(&key, Instant::now()) {
        return rate_limited(&key, wait);
    }
    let clean = match check_input(&input.text, st.cfg.max_message_chars) {
        Verdict::Clean(text) => text,
        Verdict::Blocked(reason) => return blocked(&key, reason),
    };
    let payload = json!({"session_id": input.session_id, "text": clean});
    match st.feedback.send(Method::POST, "/internal/v1/feedback", Some(&payload)).await {
        Ok(r) if matches!(r.status, 200 | 202 | 503 | 422) => {
            let mut body = r.body;
            let mut found = Vec::new();
            mask_json(&mut body, &mut found);
            if let Value::Object(map) = &mut body {
                map.insert("pii_masked".into(), json!(found));
            }
            let status = StatusCode::from_u16(r.status).unwrap_or(StatusCode::SERVICE_UNAVAILABLE);
            (status, Json(body)).into_response()
        }
        _ => api_err(StatusCode::SERVICE_UNAVAILABLE, "feedback_unavailable", "сервіс відгуків недоступний"),
    }
}

#[cfg(test)]
mod session_id_tests {
    use super::*;

    #[test]
    fn new_session_ids_have_prefix_and_pass_validation() {
        let id = new_session_id();
        assert!(id.starts_with("ses_") && id.len() == 36, "{id}");
        assert!(valid_session_id(&id));
        assert_ne!(id, new_session_id());
    }
}

