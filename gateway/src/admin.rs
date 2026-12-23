//! Адміністративне читання (лише GET): журнал аудиту і бронювання з records-service.
//!
//! Доступ — окремий ключ `X-Admin-Key` (ADMIN_API_KEYS); клієнтські ключі сюди не пускають. Консоль читає ці
//! ендпоінти лише з dev-сервера (vite-плагін додає ключ), сам ключ у браузер не потрапляє.
//! Відповіді проходять PII-маскування (SEC-02), як і відповіді чату.

use std::collections::HashMap;

use axum::{
    Json, Router,
    body::Bytes,
    extract::{Path, Query, Request, State},
    http::{Method, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post, put},
};
use serde::Deserialize;
use serde_json::{Value, json};
use subtle::ConstantTimeEq;

use crate::error::api_err;
use crate::pii::mask_json;
use crate::routes::{AppState, relay_run_result, safe_token};
use crate::upstream::UpstreamReply;

pub fn router(state: AppState) -> Router<AppState> {
    Router::new()
        .route("/admin/v1/audit", get(audit))
        .route("/admin/v1/bookings", get(bookings))
        .route("/admin/v1/bookings/{id}", get(booking))
        .route("/admin/v1/feedback", get(feedback))
        .route("/admin/v1/stats/orders", get(order_stats))
        .route("/admin/v1/kb/documents", get(kb_documents))
        .route("/admin/v1/kb/search", get(kb_search))
        .route("/admin/v1/kb/stats", get(kb_stats))
        .route("/admin/v1/search", get(global_search))
        .route("/admin/v1/kb/articles", get(kb_articles).post(kb_create))
        .route("/admin/v1/kb/articles/{id}", get(kb_article).put(kb_update))
        .route("/admin/v1/kb/articles/{id}/delete", post(kb_delete))
        .route("/admin/v1/kb/articles/{id}/reindex", post(kb_reindex))
        .route("/admin/v1/kb/reindex-all", post(kb_reindex_all))
        .route("/admin/v1/auth/login", post(console_login))
        .route("/admin/v1/console/roles", get(console_roles).post(console_role_create))
        .route("/admin/v1/console/roles/{id}", put(console_role_update))
        .route("/admin/v1/console/roles/{id}/delete", post(console_role_delete))
        .route("/admin/v1/console/users", get(console_users))
        .route("/admin/v1/console/users/{id}", get(console_user))
        .route("/admin/v1/console/users/{id}/access", post(console_user_access))
        .route("/admin/v1/console/users/{id}/password", post(console_user_password))
        .route("/admin/v1/health", get(health))
        .route("/admin/v1/agents", get(agents))
        .route("/admin/v1/agents/{id}/actions", get(agent_actions))
        .route("/admin/v1/approvals", get(approvals))
        .route("/admin/v1/sessions/{id}/approval", post(decide))
        .route("/admin/v1/customers", get(customers))
        .route("/admin/v1/customers/{id}", get(customer))
        .route("/admin/v1/customers/{id}/reveal", post(reveal))
        .route_layer(middleware::from_fn_with_state(state, require_admin_key))
}

#[derive(Deserialize)]
struct DecisionIn {
    decision: String,
    /// Ідентифікатор користувача консолі, що ухвалив рішення (сесія браузера; сервер його не перевіряє проти RBAC).
    approver_id: String,
    reason: String,
    #[serde(default)]
    args: Value,
}

/// Сталий у часі порівняння X-Admin-Key. Порожній список ключів — доступ закрито.
async fn require_admin_key(State(st): State<AppState>, req: Request, next: Next) -> Response {
    let provided = req.headers().get("x-admin-key").and_then(|v| v.to_str().ok()).unwrap_or("").as_bytes().to_vec();
    let ok = !st.cfg.admin_api_keys.is_empty()
        && st.cfg.admin_api_keys.iter().fold(false, |acc, k| acc | bool::from(k.as_bytes().ct_eq(&provided)));
    if !ok {
        return api_err(StatusCode::UNAUTHORIZED, "unauthorized", "немає або невірний X-Admin-Key");
    }
    next.run(req).await
}

/// Збирає рядок запиту лише з перевірених значень: жодного довільного тексту в шляху до records-service.
fn query_string(q: &HashMap<String, String>, text_keys: &[&str], numeric_keys: &[&str]) -> Result<String, Response> {
    let mut parts = Vec::new();
    for key in text_keys {
        if let Some(v) = q.get(*key) {
            if !safe_token(v) {
                return Err(api_err(StatusCode::BAD_REQUEST, "invalid_query", "фільтр містить недопустимі символи"));
            }
            parts.push(format!("{key}={v}"));
        }
    }
    for key in numeric_keys {
        if let Some(v) = q.get(*key) {
            if v.is_empty() || v.len() > 6 || !v.bytes().all(|b| b.is_ascii_digit()) {
                return Err(api_err(StatusCode::BAD_REQUEST, "invalid_query", "limit і offset — цілі числа"));
            }
            parts.push(format!("{key}={v}"));
        }
    }
    Ok(parts.join("&"))
}

async fn forward(st: &AppState, path: &str, qs: String) -> Response {
    let full = if qs.is_empty() { path.to_string() } else { format!("{path}?{qs}") };
    match st.records.send(axum::http::Method::GET, &full, None).await {
        Ok(UpstreamReply { status: 200, body: mut data }) => {
            let mut found = Vec::new();
            mask_json(&mut data, &mut found);
            (StatusCode::OK, Json::<Value>(data)).into_response()
        }
        _ => api_err(StatusCode::SERVICE_UNAVAILABLE, "records_unavailable", "records-service недоступний"),
    }
}

/// GET /admin/v1/audit?session_id=&booking_id=&actor_id=&action=&limit=&offset=
async fn audit(State(st): State<AppState>, Query(q): Query<HashMap<String, String>>) -> Response {
    match query_string(&q, &["session_id", "booking_id", "actor_id", "action"], &["limit", "offset"]) {
        Ok(qs) => forward(&st, "/internal/v1/audit", qs).await,
        Err(resp) => resp,
    }
}

/// GET /admin/v1/approvals?status=pending|all&limit=&offset=
async fn approvals(State(st): State<AppState>, Query(q): Query<HashMap<String, String>>) -> Response {
    let status = if q.get("status").map(|s| s.as_str()) == Some("all") { "all" } else { "pending" };
    match query_string(&q, &[], &["limit", "offset"]) {
        Ok(qs) => {
            let qs = if qs.is_empty() { format!("status={status}") } else { format!("status={status}&{qs}") };
            forward(&st, "/internal/v1/approvals", qs).await
        }
        Err(resp) => resp,
    }
}

/// POST /admin/v1/sessions/{id}/approval — рішення оператора з консолі. Далі той самий шлях, що й рішення клієнта:
/// resume в оркестраторі, аудит `approval.<decision>` з approver_id оператора.
async fn decide(State(st): State<AppState>, Path(id): Path<String>, body: Bytes) -> Response {
    if !safe_token(&id) {
        return api_err(StatusCode::BAD_REQUEST, "invalid_session_id", "session_id має відповідати ^[A-Za-z0-9_.-]{1,64}$");
    }
    let input: DecisionIn = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(_) => return api_err(StatusCode::BAD_REQUEST, "invalid_body", "потрібні decision, approver_id, reason"),
    };
    if !matches!(input.decision.as_str(), "approve" | "edit" | "reject") {
        return api_err(StatusCode::BAD_REQUEST, "invalid_body", "decision ∈ {approve, edit, reject}");
    }
    if !safe_token(&input.approver_id) {
        return api_err(StatusCode::BAD_REQUEST, "invalid_body", "approver_id: до 64 символів A-Za-z0-9_.-");
    }
    let reason = input.reason.trim();
    if reason.is_empty() || reason.chars().count() > 300 {
        return api_err(StatusCode::BAD_REQUEST, "invalid_body", "reason: від 1 до 300 символів");
    }
    let payload = json!({
        "decision": input.decision,
        "approver_id": input.approver_id,
        "reason": reason,
        "args": if input.args.is_null() { json!({}) } else { input.args },
    });
    let path = format!("/internal/v1/threads/{id}/resume");
    let reply = st.upstream.send(Method::POST, &path, Some(&payload)).await;
    relay_run_result(&id, reply)
}

/// Пошук клієнтів: довільний текст до 64 символів без керівних символів; у запит до records кодується.
fn search_param(q: &HashMap<String, String>) -> Result<Option<String>, Response> {
    let Some(v) = q.get("q").map(|s| s.trim()).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    if v.chars().count() > 64 || v.chars().any(|c| c.is_control()) {
        return Err(api_err(StatusCode::BAD_REQUEST, "invalid_query", "пошук: до 64 символів без службових знаків"));
    }
    let encoded: String = v
        .bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect();
    Ok(Some(encoded))
}

/// GET /admin/v1/customers?q=&limit=&offset= — список з маскуванням PII.
async fn customers(State(st): State<AppState>, Query(q): Query<HashMap<String, String>>) -> Response {
    let search = match search_param(&q) {
        Ok(s) => s,
        Err(resp) => return resp,
    };
    match query_string(&q, &[], &["limit", "offset"]) {
        Ok(mut qs) => {
            if let Some(s) = search {
                qs = if qs.is_empty() { format!("q={s}") } else { format!("q={s}&{qs}") };
            }
            forward(&st, "/internal/v1/customers", qs).await
        }
        Err(resp) => resp,
    }
}

/// GET /admin/v1/customers/{id} — картка з маскуванням PII.
async fn customer(State(st): State<AppState>, Path(id): Path<String>) -> Response {
    if !safe_token(&id) {
        return api_err(StatusCode::BAD_REQUEST, "invalid_customer_id", "customer_id має відповідати ^[A-Za-z0-9_.-]{1,64}$");
    }
    match st.records.send(Method::GET, &format!("/internal/v1/customers/{id}"), None).await {
        Ok(UpstreamReply { status: 200, body: mut data }) => {
            let mut found = Vec::new();
            mask_json(&mut data, &mut found);
            (StatusCode::OK, Json::<Value>(data)).into_response()
        }
        Ok(UpstreamReply { status: 404, .. }) => api_err(StatusCode::NOT_FOUND, "customer_not_found", "клієнта не знайдено"),
        _ => api_err(StatusCode::SERVICE_UNAVAILABLE, "records_unavailable", "records-service недоступний"),
    }
}

#[derive(Deserialize)]
struct RevealIn {
    actor_id: String,
    reason: String,
}

/// POST /admin/v1/customers/{id}/reveal — повні персональні дані. Без маскування; records пише рядок аудиту з причиною.
/// Відповідь без маскування не проходить через mask_json, тож ця відповідь містить справжні email і телефон.
async fn reveal(State(st): State<AppState>, Path(id): Path<String>, body: Bytes) -> Response {
    if !safe_token(&id) {
        return api_err(StatusCode::BAD_REQUEST, "invalid_customer_id", "customer_id має відповідати ^[A-Za-z0-9_.-]{1,64}$");
    }
    let input: RevealIn = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(_) => return api_err(StatusCode::BAD_REQUEST, "invalid_body", "потрібні actor_id і reason"),
    };
    let reason = input.reason.trim();
    if !safe_token(&input.actor_id) || reason.chars().count() < 8 || reason.chars().count() > 200 {
        return api_err(StatusCode::BAD_REQUEST, "invalid_body", "actor_id — токен; reason — від 8 до 200 символів");
    }
    let payload = json!({"actor_id": input.actor_id, "reason": reason});
    match st.records.send(Method::POST, &format!("/internal/v1/customers/{id}/reveal"), Some(&payload)).await {
        Ok(UpstreamReply { status: 200, body }) => (StatusCode::OK, Json::<Value>(body)).into_response(),
        Ok(UpstreamReply { status: 404, .. }) => api_err(StatusCode::NOT_FOUND, "customer_not_found", "клієнта не знайдено"),
        _ => api_err(StatusCode::SERVICE_UNAVAILABLE, "records_unavailable", "records-service недоступний; дані не віддано"),
    }
}

/// GET /admin/v1/bookings?status=&limit=&offset=
async fn bookings(State(st): State<AppState>, Query(q): Query<HashMap<String, String>>) -> Response {
    match query_string(&q, &["status"], &["limit", "offset"]) {
        Ok(qs) => forward(&st, "/internal/v1/bookings", qs).await,
        Err(resp) => resp,
    }
}

/// GET /admin/v1/bookings/{id} — картка замовлення: платежі, перевірки з часом, клієнт (з аудиту). Маскування як у списку.
async fn booking(State(st): State<AppState>, Path(id): Path<String>) -> Response {
    if !safe_token(&id) {
        return api_err(StatusCode::BAD_REQUEST, "invalid_booking_id", "booking_id має відповідати ^[A-Za-z0-9_.-]{1,64}$");
    }
    match st.records.send(Method::GET, &format!("/internal/v1/bookings/{id}"), None).await {
        Ok(UpstreamReply { status: 200, body: mut data }) => {
            let mut found = Vec::new();
            mask_json(&mut data, &mut found);
            (StatusCode::OK, Json::<Value>(data)).into_response()
        }
        Ok(UpstreamReply { status: 404, .. }) => api_err(StatusCode::NOT_FOUND, "booking_not_found", "бронювання не знайдено"),
        _ => api_err(StatusCode::SERVICE_UNAVAILABLE, "records_unavailable", "records-service недоступний"),
    }
}

/// GET /admin/v1/stats/orders?range=day|week|month — замовлення за період з records (тільки читання).
async fn order_stats(State(st): State<AppState>, Query(q): Query<HashMap<String, String>>) -> Response {
    let range = q.get("range").map(String::as_str).unwrap_or("day");
    if !matches!(range, "day" | "week" | "month") {
        return api_err(StatusCode::BAD_REQUEST, "invalid_range", "range: day, week або month");
    }
    forward(&st, "/internal/v1/stats/orders", format!("range={range}")).await
}

/// GET /admin/v1/kb/documents — документи бази знань з ChromaDB через оркестратор (тільки читання).
async fn kb_documents(State(st): State<AppState>) -> Response {
    relay_orchestrator(&st, "/internal/v1/kb/documents").await
}

/// GET /admin/v1/kb/search?q=&top_k= — пошук з порогом релевантності (тільки читання).
async fn kb_search(State(st): State<AppState>, Query(q): Query<HashMap<String, String>>) -> Response {
    let query = q.get("q").map(String::as_str).unwrap_or("");
    if !(2..=300).contains(&query.len()) {
        return api_err(StatusCode::BAD_REQUEST, "invalid_query", "q: від 2 до 300 символів");
    }
    let top_k = q.get("top_k").map(String::as_str).unwrap_or("3");
    if !matches!(top_k.parse::<u8>(), Ok(1..=10)) {
        return api_err(StatusCode::BAD_REQUEST, "invalid_query", "top_k: від 1 до 10");
    }
    relay_orchestrator(&st, &format!("/internal/v1/kb/search?q={}&top_k={top_k}", percent_encode(query))).await
}

/// GET /admin/v1/kb/stats?range=day|week|month — статистика звернень агентів до бази знань зі журналу в records.
async fn kb_stats(State(st): State<AppState>, Query(q): Query<HashMap<String, String>>) -> Response {
    let range = q.get("range").map(String::as_str).unwrap_or("day");
    if !matches!(range, "day" | "week" | "month") {
        return api_err(StatusCode::BAD_REQUEST, "invalid_range", "range: day, week або month");
    }
    forward(&st, "/internal/v1/kb/stats", format!("range={range}")).await
}

/// GET /admin/v1/search?q= — глобальний пошук консолі: замовлення і клієнти з records, статті з ChromaDB.
/// Недоступність бази знань не валить пошук замовлень: статті просто не додаються.
async fn global_search(State(st): State<AppState>, Query(q): Query<HashMap<String, String>>) -> Response {
    let query = q.get("q").map(|s| s.trim()).unwrap_or("");
    if !(2..=64).contains(&query.chars().count()) {
        return api_err(StatusCode::BAD_REQUEST, "invalid_query", "q: від 2 до 64 символів");
    }
    let enc = percent_encode(query);
    let mut hits: Vec<Value> = match st.records.send(Method::GET, &format!("/internal/v1/search?q={enc}"), None).await {
        Ok(UpstreamReply { status: 200, body }) => body.get("hits").and_then(Value::as_array).cloned().unwrap_or_default(),
        _ => return api_err(StatusCode::SERVICE_UNAVAILABLE, "records_unavailable", "records-service недоступний"),
    };
    if let Ok(UpstreamReply { status: 200, body }) = st.upstream.send(Method::GET, &format!("/internal/v1/kb/search?q={enc}&top_k=3"), None).await {
        for r in body.get("results").and_then(Value::as_array).into_iter().flatten() {
            let id = r.get("doc_id").and_then(Value::as_str).unwrap_or_default();
            if !safe_token(id) {
                continue;
            }
            let snippet: String = r.get("text").and_then(Value::as_str).unwrap_or_default().chars().take(90).collect();
            hits.push(json!({"kind": "kb", "id": id, "title": id, "subtitle": snippet, "link": format!("/kb/{id}")}));
        }
    }
    hits.truncate(12);
    let mut data = json!({"hits": hits});
    let mut found = Vec::new();
    mask_json(&mut data, &mut found);
    (StatusCode::OK, Json::<Value>(data)).into_response()
}

/// Кодує значення query-параметра: усе, крім незарезервованих ASCII-символів, — у %XX (кирилиця і пробіли).
fn percent_encode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

#[cfg(test)]
mod kb_tests {
    use super::percent_encode;

    #[test]
    fn encodes_spaces_and_cyrillic_and_keeps_unreserved() {
        assert_eq!(percent_encode("insurance A-1_.~"), "insurance%20A-1_.~");
        assert_eq!(percent_encode("п"), "%D0%BF");
    }
}

// ---- База знань: статті в records (джерело правди), ChromaDB оновлюється через оркестратор ----

/// Актор і причина зміни: актор — токен, причина — від 8 до 200 символів (потрапляє в аудит).
fn kb_write_body(body: &Bytes) -> Result<Value, Response> {
    let v: Value = serde_json::from_slice(body).map_err(|_| api_err(StatusCode::BAD_REQUEST, "invalid_body", "потрібні actor_id і reason"))?;
    let actor = v["actor_id"].as_str().unwrap_or("");
    let reason = v["reason"].as_str().unwrap_or("").trim();
    if !safe_token(actor) || !(8..=200).contains(&reason.chars().count()) {
        return Err(api_err(StatusCode::BAD_REQUEST, "invalid_body", "actor_id — токен; reason — від 8 до 200 символів"));
    }
    Ok(v)
}

/// Запис у records: 200/201 — віддаємо як є; решту переводимо в зрозумілі коди консолі.
async fn kb_records(st: &AppState, method: Method, path: &str, payload: Option<&Value>) -> Response {
    match st.records.send(method, path, payload).await {
        Ok(UpstreamReply { status: status @ (200 | 201), body }) => {
            (StatusCode::from_u16(status).unwrap_or(StatusCode::OK), Json::<Value>(body)).into_response()
        }
        Ok(UpstreamReply { status: 400, .. }) => api_err(StatusCode::BAD_REQUEST, "invalid_body", "перевірте назву, категорію, текст і причину"),
        Ok(UpstreamReply { status: 404, .. }) => api_err(StatusCode::NOT_FOUND, "article_not_found", "статтю не знайдено"),
        Ok(UpstreamReply { status: 409, .. }) => api_err(StatusCode::CONFLICT, "version_conflict", "статтю змінили інші; оновіть сторінку і повторіть"),
        _ => api_err(StatusCode::SERVICE_UNAVAILABLE, "records_unavailable", "records-service недоступний"),
    }
}

/// Синхронізація ChromaDB через оркестратор. Помилка — 503: записи в records не змінюються.
async fn kb_sync(st: &AppState, payload: &Value) -> Result<(), Response> {
    match st.upstream.send(Method::POST, "/internal/v1/kb/sync", Some(payload)).await {
        Ok(UpstreamReply { status: 200, .. }) => Ok(()),
        _ => Err(api_err(StatusCode::SERVICE_UNAVAILABLE, "index_unavailable", "ChromaDB недоступний; нічого не змінено")),
    }
}

/// GET /admin/v1/kb/articles — статті з текстом і станом індексації (з маскуванням, як усі адмін-читання).
async fn kb_articles(State(st): State<AppState>) -> Response {
    forward(&st, "/internal/v1/kb/articles", String::new()).await
}

/// GET /admin/v1/kb/articles/{id}
async fn kb_article(State(st): State<AppState>, Path(id): Path<String>) -> Response {
    if !safe_token(&id) {
        return api_err(StatusCode::BAD_REQUEST, "invalid_article_id", "article_id має відповідати ^[A-Za-z0-9_.-]{1,64}$");
    }
    forward(&st, &format!("/internal/v1/kb/articles/{id}"), String::new()).await
}

/// POST /admin/v1/kb/articles — нова стаття (ідентифікатор дає records).
async fn kb_create(State(st): State<AppState>, body: Bytes) -> Response {
    match kb_write_body(&body) {
        Ok(v) => kb_records(&st, Method::POST, "/internal/v1/kb/articles", Some(&v)).await,
        Err(r) => r,
    }
}

/// PUT /admin/v1/kb/articles/{id} — зміна; expected_version обов'язковий (конфлікт → 409). ChromaDB не чіпається до переіндексації.
async fn kb_update(State(st): State<AppState>, Path(id): Path<String>, body: Bytes) -> Response {
    if !safe_token(&id) {
        return api_err(StatusCode::BAD_REQUEST, "invalid_article_id", "article_id має відповідати ^[A-Za-z0-9_.-]{1,64}$");
    }
    match kb_write_body(&body) {
        Ok(v) => kb_records(&st, Method::PUT, &format!("/internal/v1/kb/articles/{id}"), Some(&v)).await,
        Err(r) => r,
    }
}

/// POST /admin/v1/kb/articles/{id}/delete — спершу прибираємо з ChromaDB, потім з records (повтор безпечний).
async fn kb_delete(State(st): State<AppState>, Path(id): Path<String>, body: Bytes) -> Response {
    if !safe_token(&id) {
        return api_err(StatusCode::BAD_REQUEST, "invalid_article_id", "article_id має відповідати ^[A-Za-z0-9_.-]{1,64}$");
    }
    let v = match kb_write_body(&body) {
        Ok(v) => v,
        Err(r) => return r,
    };
    if let Err(r) = kb_sync(&st, &json!({"upsert": [], "delete": [id], "replace": false})).await {
        return r;
    }
    kb_records(&st, Method::POST, &format!("/internal/v1/kb/articles/{id}/delete"), Some(&v)).await
}

/// POST /admin/v1/kb/articles/{id}/reindex — копіює поточну версію статті в ChromaDB і позначає її проіндексованою.
async fn kb_reindex(State(st): State<AppState>, Path(id): Path<String>, body: Bytes) -> Response {
    if !safe_token(&id) {
        return api_err(StatusCode::BAD_REQUEST, "invalid_article_id", "article_id має відповідати ^[A-Za-z0-9_.-]{1,64}$");
    }
    let v = match kb_write_body(&body) {
        Ok(v) => v,
        Err(r) => return r,
    };
    let article = match st.records.send(Method::GET, &format!("/internal/v1/kb/articles/{id}"), None).await {
        Ok(UpstreamReply { status: 200, body }) => body,
        Ok(UpstreamReply { status: 404, .. }) => return api_err(StatusCode::NOT_FOUND, "article_not_found", "статтю не знайдено"),
        _ => return api_err(StatusCode::SERVICE_UNAVAILABLE, "records_unavailable", "records-service недоступний"),
    };
    let version = article["version"].clone();
    if let Err(r) = kb_sync(&st, &json!({"upsert": [{"id": id, "text": article["body"]}], "delete": [], "replace": false})).await {
        return r;
    }
    let mark = json!({"actor_id": v["actor_id"], "reason": v["reason"], "action": "reindex", "items": [{"id": id, "version": version}]});
    kb_records(&st, Method::POST, "/internal/v1/kb/indexed", Some(&mark)).await
}

/// POST /admin/v1/kb/reindex-all — повна заміна колекції текстом зі статей у records.
async fn kb_reindex_all(State(st): State<AppState>, body: Bytes) -> Response {
    let v = match kb_write_body(&body) {
        Ok(v) => v,
        Err(r) => return r,
    };
    let list = match st.records.send(Method::GET, "/internal/v1/kb/articles", None).await {
        Ok(UpstreamReply { status: 200, body }) => body,
        _ => return api_err(StatusCode::SERVICE_UNAVAILABLE, "records_unavailable", "records-service недоступний"),
    };
    let articles = list["articles"].as_array().cloned().unwrap_or_default();
    if articles.is_empty() {
        // Порожня заміна зняла б усі документи з індексу: відмовляємо.
        return api_err(StatusCode::CONFLICT, "empty_library", "у records немає статей; повна переіндексація скасована");
    }
    let docs: Vec<Value> = articles.iter().map(|a| json!({"id": a["id"], "text": a["body"]})).collect();
    let items: Vec<Value> = articles.iter().map(|a| json!({"id": a["id"], "version": a["version"]})).collect();
    if let Err(r) = kb_sync(&st, &json!({"upsert": docs, "delete": [], "replace": true})).await {
        return r;
    }
    let mark = json!({"actor_id": v["actor_id"], "reason": v["reason"], "action": "reindex_all", "items": items});
    kb_records(&st, Method::POST, "/internal/v1/kb/indexed", Some(&mark)).await
}

/// GET /admin/v1/feedback?limit=&offset= — відгуки з оцінками з feedback-service (тільки читання).
async fn feedback(State(st): State<AppState>, Query(q): Query<HashMap<String, String>>) -> Response {
    let qs = match query_string(&q, &[], &["limit", "offset"]) {
        Ok(qs) => qs,
        Err(resp) => return resp,
    };
    let path = if qs.is_empty() { "/internal/v1/feedback".to_string() } else { format!("/internal/v1/feedback?{qs}") };
    match st.feedback.send(Method::GET, &path, None).await {
        Ok(UpstreamReply { status: 200, body: mut data }) => {
            let mut found = Vec::new();
            mask_json(&mut data, &mut found);
            (StatusCode::OK, Json::<Value>(data)).into_response()
        }
        _ => api_err(StatusCode::SERVICE_UNAVAILABLE, "feedback_unavailable", "сервіс відгуків недоступний"),
    }
}

/// GET /admin/v1/health — останній стан, аптайм за 30 днів і поминутна шкала 60 хв по кожному компоненту (records).
async fn health(State(st): State<AppState>) -> Response {
    forward(&st, "/internal/v1/health/overview", String::new()).await
}

/// Читання з оркестратора (траєкторії агентів). Недоступність і відмова оркестратора → 503 з кодом `orchestrator_unavailable`.
async fn relay_orchestrator(st: &AppState, path: &str) -> Response {
    match st.upstream.send(Method::GET, path, None).await {
        Ok(UpstreamReply { status: 200, body: mut data }) => {
            let mut found = Vec::new();
            mask_json(&mut data, &mut found);
            (StatusCode::OK, Json::<Value>(data)).into_response()
        }
        _ => api_err(StatusCode::SERVICE_UNAVAILABLE, "orchestrator_unavailable", "оркестратор недоступний"),
    }
}

/// GET /admin/v1/agents — статистика агентів за 24 години (запуски, успішність, затримки, причини завершення).
async fn agents(State(st): State<AppState>) -> Response {
    relay_orchestrator(&st, "/internal/v1/agents/stats?hours=24").await
}

/// GET /admin/v1/agents/{id}/actions?limit= — останні запуски агента, від старіших до новіших.
async fn agent_actions(State(st): State<AppState>, Path(id): Path<String>, Query(q): Query<HashMap<String, String>>) -> Response {
    if !safe_token(&id) {
        return api_err(StatusCode::BAD_REQUEST, "invalid_agent_id", "agent_id має відповідати ^[A-Za-z0-9_.-]{1,64}$");
    }
    let qs = match query_string(&q, &[], &["limit"]) {
        Ok(qs) => qs,
        Err(resp) => return resp,
    };
    let path = if qs.is_empty() { format!("/internal/v1/agents/{id}/actions") } else { format!("/internal/v1/agents/{id}/actions?{qs}") };
    relay_orchestrator(&st, &path).await
}

// Ролі, права і користувачі консолі (records — джерело правди). Не маскуємо: це службові дані, не PII клієнтів.
// Статус і код records передаємо як є, щоб консоль показувала точну причину (наприклад, last_manager або invalid_mfa).

fn console_body(body: &Bytes) -> Result<Value, Response> {
    serde_json::from_slice(body).map_err(|_| api_err(StatusCode::BAD_REQUEST, "invalid_body", "очікується JSON"))
}

async fn console_passthrough(st: &AppState, method: Method, path: &str, payload: Option<&Value>) -> Response {
    match st.records.send(method, path, payload).await {
        Ok(UpstreamReply { status, body }) => {
            (StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY), Json::<Value>(body)).into_response()
        }
        Err(_) => api_err(StatusCode::SERVICE_UNAVAILABLE, "records_unavailable", "records-service недоступний"),
    }
}

fn console_id(id: &str) -> Result<(), Response> {
    if safe_token(id) { Ok(()) } else { Err(api_err(StatusCode::BAD_REQUEST, "invalid_body", "некоректний ідентифікатор")) }
}

/// GET /admin/v1/console/roles
async fn console_roles(State(st): State<AppState>) -> Response {
    console_passthrough(&st, Method::GET, "/internal/v1/console/roles", None).await
}

/// POST /admin/v1/console/roles — нова роль (id дає records).
async fn console_role_create(State(st): State<AppState>, body: Bytes) -> Response {
    match console_body(&body) {
        Ok(v) => console_passthrough(&st, Method::POST, "/internal/v1/console/roles", Some(&v)).await,
        Err(r) => r,
    }
}

/// PUT /admin/v1/console/roles/{id}
async fn console_role_update(State(st): State<AppState>, Path(id): Path<String>, body: Bytes) -> Response {
    if let Err(r) = console_id(&id) {
        return r;
    }
    match console_body(&body) {
        Ok(v) => console_passthrough(&st, Method::PUT, &format!("/internal/v1/console/roles/{id}"), Some(&v)).await,
        Err(r) => r,
    }
}

/// POST /admin/v1/console/roles/{id}/delete
async fn console_role_delete(State(st): State<AppState>, Path(id): Path<String>, body: Bytes) -> Response {
    if let Err(r) = console_id(&id) {
        return r;
    }
    match console_body(&body) {
        Ok(v) => console_passthrough(&st, Method::POST, &format!("/internal/v1/console/roles/{id}/delete"), Some(&v)).await,
        Err(r) => r,
    }
}

/// GET /admin/v1/console/users
async fn console_users(State(st): State<AppState>) -> Response {
    console_passthrough(&st, Method::GET, "/internal/v1/console/users", None).await
}

/// GET /admin/v1/console/users/{id}
async fn console_user(State(st): State<AppState>, Path(id): Path<String>) -> Response {
    if let Err(r) = console_id(&id) {
        return r;
    }
    console_passthrough(&st, Method::GET, &format!("/internal/v1/console/users/{id}"), None).await
}

/// POST /admin/v1/console/users/{id}/access — роль і окремі права (виконавець перевіряється в records).
async fn console_user_access(State(st): State<AppState>, Path(id): Path<String>, body: Bytes) -> Response {
    if let Err(r) = console_id(&id) {
        return r;
    }
    match console_body(&body) {
        Ok(v) => console_passthrough(&st, Method::POST, &format!("/internal/v1/console/users/{id}/access"), Some(&v)).await,
        Err(r) => r,
    }
}

/// POST /admin/v1/console/users/{id}/password — зміна власного пароля (хеші SHA-256, відкритих значень немає).
async fn console_user_password(State(st): State<AppState>, Path(id): Path<String>, body: Bytes) -> Response {
    if let Err(r) = console_id(&id) {
        return r;
    }
    match console_body(&body) {
        Ok(v) => console_passthrough(&st, Method::POST, &format!("/internal/v1/console/users/{id}/password"), Some(&v)).await,
        Err(r) => r,
    }
}

/// POST /admin/v1/auth/login — вхід у консоль: email, SHA-256 пароля і коду другого фактора.
async fn console_login(State(st): State<AppState>, body: Bytes) -> Response {
    match console_body(&body) {
        Ok(v) => console_passthrough(&st, Method::POST, "/internal/v1/console/login", Some(&v)).await,
        Err(r) => r,
    }
}
