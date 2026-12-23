//! records-service (K-07, TZ §3): записи подорожей, бронювань, оплат і перевірок з подій NATS; внутрішнє читання.

use std::collections::HashMap;

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post, put},
};
use fp_shared::auth::bearer_ok;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgPool, Row};

pub mod consumer;
mod console;
mod search;

#[derive(Clone)]
pub struct AppState {
    pub pool: PgPool,
    pub token: String,
}

pub fn app(state: AppState) -> Router {
    Router::new()
        .route("/healthz", get(|| async { Json(json!({"status": "ok"})) }))
        .route("/internal/v1/bookings", get(list_bookings))
        .route("/internal/v1/bookings/{booking_id}", get(get_booking))
        .route("/internal/v1/audit", get(list_audit))
        .route("/internal/v1/approvals", get(list_approvals))
        .route("/internal/v1/customers", get(list_customers))
        .route("/internal/v1/customers/{id}", get(get_customer))
        .route("/internal/v1/customers/{id}/reveal", post(reveal_customer))
        .route("/internal/v1/health/samples", post(post_health_samples))
        .route("/internal/v1/health/overview", get(health_overview))
        .route("/internal/v1/stats/orders", get(order_stats))
        .route("/internal/v1/kb/articles", get(kb_list).post(kb_create))
        .route("/internal/v1/kb/articles/{id}", get(kb_get).put(kb_update))
        .route("/internal/v1/kb/articles/{id}/delete", post(kb_delete))
        .route("/internal/v1/kb/indexed", post(kb_indexed))
        .route("/internal/v1/console/roles", get(console::roles_list).post(console::roles_create))
        .route("/internal/v1/console/roles/{id}", put(console::roles_update))
        .route("/internal/v1/console/roles/{id}/delete", post(console::roles_delete))
        .route("/internal/v1/console/users", get(console::users_list))
        .route("/internal/v1/console/users/{id}", get(console::user_get))
        .route("/internal/v1/console/users/{id}/access", post(console::access_set))
        .route("/internal/v1/console/users/{id}/password", post(console::password_set))
        .route("/internal/v1/console/login", post(console::login))
        .route("/internal/v1/kb/searches", post(search::kb_search_log))
        .route("/internal/v1/kb/stats", get(search::kb_stats))
        .route("/internal/v1/search", get(search::global_search))
        .with_state(state)
}

fn authorized(headers: &HeaderMap, st: &AppState) -> bool {
    bearer_ok(headers.get("authorization").and_then(|v| v.to_str().ok()), &st.token)
}

/// limit ∈ [1, 500] (за замовчуванням 100), offset ≥ 0.
fn page(q: &HashMap<String, String>) -> (i64, i64) {
    let limit = q.get("limit").and_then(|v| v.parse::<i64>().ok()).unwrap_or(100).clamp(1, 500);
    let offset = q.get("offset").and_then(|v| v.parse::<i64>().ok()).unwrap_or(0).max(0);
    (limit, offset)
}

/// Журнал аудиту з фільтрами session_id, booking_id, actor_id, action (усі необов'язкові).
async fn list_audit(State(st): State<AppState>, headers: HeaderMap, Query(q): Query<HashMap<String, String>>) -> Response {
    if !authorized(&headers, &st) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    let (limit, offset) = page(&q);
    let rows = match sqlx::query(
        r#"SELECT id, event_id::text AS event_id, to_char(ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS ts,
                  actor_type, actor_id, session_id, client_id, action, booking_id, details
           FROM audit_events
           WHERE ($1::text IS NULL OR session_id = $1) AND ($2::text IS NULL OR booking_id = $2)
             AND ($3::text IS NULL OR actor_id = $3) AND ($4::text IS NULL OR action = $4)
           ORDER BY ts DESC, id DESC LIMIT $5 OFFSET $6"#,
    )
    .bind(q.get("session_id").map(|s| s.as_str()))
    .bind(q.get("booking_id").map(|s| s.as_str()))
    .bind(q.get("actor_id").map(|s| s.as_str()))
    .bind(q.get("action").map(|s| s.as_str()))
    .bind(limit)
    .bind(offset)
    .fetch_all(&st.pool)
    .await
    {
        Ok(r) => r,
        Err(_) => return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    };
    let items: Vec<_> = rows
        .iter()
        .map(|r| {
            json!({
                "id": r.get::<i64, _>("id"),
                "event_id": r.get::<String, _>("event_id"),
                "ts": r.get::<String, _>("ts"),
                "actor_type": r.get::<String, _>("actor_type"),
                "actor_id": r.get::<String, _>("actor_id"),
                "session_id": r.get::<Option<String>, _>("session_id"),
                "client_id": r.get::<Option<String>, _>("client_id"),
                "action": r.get::<String, _>("action"),
                "booking_id": r.get::<Option<String>, _>("booking_id"),
                "details": r.get::<serde_json::Value, _>("details"),
            })
        })
        .collect();
    Json(json!({"items": items, "limit": limit, "offset": offset})).into_response()
}

/// Погодження агентів із журналу аудиту: запит `approval.requested` і рішення, що йде після нього до наступного запиту
/// тієї самої сесії. status=pending (за замовчуванням) — лише без рішення; status=all — з рішенням.
/// Джерело істини про очікування — оркестратор; тут це відображення журналу, тож після його збою можливі розбіжності.
async fn list_approvals(State(st): State<AppState>, headers: HeaderMap, Query(q): Query<HashMap<String, String>>) -> Response {
    if !authorized(&headers, &st) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    let (limit, offset) = page(&q);
    let status = if q.get("status").map(|s| s.as_str()) == Some("all") { "all" } else { "pending" };
    let rows = match sqlx::query(
        r#"SELECT r.id, r.session_id, r.client_id,
                  to_char(r.ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS requested_at,
                  r.details->>'tool' AS tool, r.details->'args' AS args,
                  d.action AS decision_action, d.actor_id AS decided_by, d.details->>'reason' AS reason,
                  to_char(d.ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS decided_at
           FROM audit_events r
           LEFT JOIN LATERAL (
               SELECT x.action, x.actor_id, x.details, x.ts
               FROM audit_events x
               WHERE x.session_id = r.session_id
                 AND x.action IN ('approval.approve', 'approval.reject', 'approval.edit')
                 AND x.id > r.id
                 AND x.id < COALESCE(
                     (SELECT min(n.id) FROM audit_events n
                       WHERE n.session_id = r.session_id AND n.action = 'approval.requested' AND n.id > r.id),
                     9223372036854775807)
               ORDER BY x.id LIMIT 1
           ) d ON true
           WHERE r.action = 'approval.requested' AND ($1 = 'all' OR d.action IS NULL)
           ORDER BY r.id DESC LIMIT $2 OFFSET $3"#,
    )
    .bind(status)
    .bind(limit)
    .bind(offset)
    .fetch_all(&st.pool)
    .await
    {
        Ok(r) => r,
        Err(_) => return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    };
    let items: Vec<_> = rows
        .iter()
        .map(|r| {
            let decision = r.get::<Option<String>, _>("decision_action").map(|a| a.trim_start_matches("approval.").to_string());
            json!({
                "id": r.get::<i64, _>("id"),
                "session_id": r.get::<String, _>("session_id"),
                "client_id": r.get::<Option<String>, _>("client_id"),
                "requested_at": r.get::<String, _>("requested_at"),
                "tool": r.get::<Option<String>, _>("tool"),
                "args": r.get::<Option<serde_json::Value>, _>("args").unwrap_or(json!({})),
                "decision": decision,
                "decided_by": r.get::<Option<String>, _>("decided_by"),
                "reason": r.get::<Option<String>, _>("reason"),
                "decided_at": r.get::<Option<String>, _>("decided_at"),
            })
        })
        .collect();
    Json(json!({"items": items, "status": status, "limit": limit, "offset": offset})).into_response()
}

/// Картки клієнтів. Повертає дані як є; маскування PII робить gateway, розкриття — окремий ендпоінт з аудитом.
const CUSTOMER_LIST_SQL: &str = r#"SELECT c.id, c.name, c.email, c.phone, c.city, c.segment, c.notes,
    (SELECT count(DISTINCT a.booking_id) FROM audit_events a WHERE a.action = 'booking.created' AND a.client_id = c.id) AS orders_count
    FROM customers c
    WHERE ($1::text IS NULL OR c.id ILIKE $1 OR c.name ILIKE $1 OR c.city ILIKE $1 OR c.email ILIKE $1)
    ORDER BY c.id LIMIT $2 OFFSET $3"#;

const CUSTOMER_ONE_SQL: &str = r#"SELECT c.id, c.name, c.email, c.phone, c.city, c.segment, c.notes,
    (SELECT count(DISTINCT a.booking_id) FROM audit_events a WHERE a.action = 'booking.created' AND a.client_id = c.id) AS orders_count
    FROM customers c WHERE c.id = $1"#;

fn customer_json(r: &sqlx::postgres::PgRow) -> serde_json::Value {
    json!({
        "id": r.get::<String, _>("id"),
        "name": r.get::<String, _>("name"),
        "email": r.get::<String, _>("email"),
        "phone": r.get::<String, _>("phone"),
        "city": r.get::<String, _>("city"),
        "segment": r.get::<String, _>("segment"),
        "notes": r.get::<String, _>("notes"),
        "orders_count": r.get::<i64, _>("orders_count"),
    })
}

fn like_escape(s: &str) -> String {
    s.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_")
}

/// Список клієнтів з пошуком q (ID, ім'я, email, місто), сортування за ID.
async fn list_customers(State(st): State<AppState>, headers: HeaderMap, Query(q): Query<HashMap<String, String>>) -> Response {
    if !authorized(&headers, &st) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    let (limit, offset) = page(&q);
    let pattern = q
        .get("q")
        .map(|s| s.trim().chars().take(64).collect::<String>())
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{}%", like_escape(&s)));
    match sqlx::query(CUSTOMER_LIST_SQL).bind(pattern).bind(limit).bind(offset).fetch_all(&st.pool).await {
        Ok(rows) => {
            let items: Vec<serde_json::Value> = rows.iter().map(customer_json).collect();
            Json(json!({"items": items, "limit": limit, "offset": offset})).into_response()
        }
        Err(_) => err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    }
}

async fn get_customer(State(st): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> Response {
    if !authorized(&headers, &st) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    match sqlx::query(CUSTOMER_ONE_SQL).bind(&id).fetch_optional(&st.pool).await {
        Ok(Some(r)) => Json(customer_json(&r)).into_response(),
        Ok(None) => err(StatusCode::NOT_FOUND, "customer_not_found"),
        Err(_) => err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    }
}

#[derive(serde::Deserialize)]
struct RevealIn {
    actor_id: String,
    reason: String,
}

/// Розкриття персональних даних. Спершу пишеться рядок аудиту `customer.pii_reveal` з причиною і логіном;
/// якщо запис не вдався, дані не віддаються.
async fn reveal_customer(State(st): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Json(body): Json<RevealIn>) -> Response {
    if !authorized(&headers, &st) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    let reason = body.reason.trim().to_string();
    if body.actor_id.is_empty() || body.actor_id.len() > 64 || reason.chars().count() < 8 || reason.chars().count() > 200 {
        return err(StatusCode::BAD_REQUEST, "invalid_body");
    }
    let customer = match sqlx::query(CUSTOMER_ONE_SQL).bind(&id).fetch_optional(&st.pool).await {
        Ok(Some(r)) => customer_json(&r),
        Ok(None) => return err(StatusCode::NOT_FOUND, "customer_not_found"),
        Err(_) => return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    };
    let written = sqlx::query(
        "INSERT INTO audit_events (event_id, ts, actor_type, actor_id, client_id, action, details)
         VALUES (gen_random_uuid(), now(), 'console_user', $1, $2, 'customer.pii_reveal', jsonb_build_object('customer_id', $2::text, 'reason', $3::text))",
    )
    .bind(&body.actor_id)
    .bind(&id)
    .bind(&reason)
    .execute(&st.pool)
    .await;
    if written.is_err() {
        return err(StatusCode::SERVICE_UNAVAILABLE, "audit_unavailable");
    }
    let mut out = customer;
    out["revealed"] = json!(true);
    Json(out).into_response()
}

/// Бронювання з фільтром status (необов'язковий), новіші зверху.
async fn list_bookings(State(st): State<AppState>, headers: HeaderMap, Query(q): Query<HashMap<String, String>>) -> Response {
    if !authorized(&headers, &st) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    let (limit, offset) = page(&q);
    let rows = match sqlx::query(
        // client_id — з рядка аудиту booking.created (старіші бронювання без нього лишаються NULL);
        // payment_status — останній платіж; post_booking_done — чи пройшли післябронювальні кроки зі статусом ok.
        r#"SELECT b.request_id, b.booking_id, b.city, b.nights, b.total_cost_eur::text AS total, b.status,
                  to_char(b.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at,
                  (SELECT a.client_id FROM audit_events a WHERE a.booking_id = b.booking_id AND a.action = 'booking.created' ORDER BY a.id LIMIT 1) AS client_id,
                  (SELECT p.status FROM payments p WHERE p.booking_id = b.booking_id ORDER BY p.id DESC LIMIT 1) AS payment_status,
                  EXISTS (SELECT 1 FROM verification_events v WHERE v.booking_id = b.booking_id AND v.step = 'post_booking' AND v.status = 'ok') AS post_booking_done
           FROM bookings b WHERE ($1::text IS NULL OR b.status = $1)
           ORDER BY b.updated_at DESC LIMIT $2 OFFSET $3"#,
    )
    .bind(q.get("status").map(|s| s.as_str()))
    .bind(limit)
    .bind(offset)
    .fetch_all(&st.pool)
    .await
    {
        Ok(r) => r,
        Err(_) => return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    };
    let items: Vec<_> = rows
        .iter()
        .map(|r| {
            json!({
                "request_id": r.get::<String, _>("request_id"),
                "booking_id": r.get::<Option<String>, _>("booking_id"),
                "city": r.get::<String, _>("city"),
                "nights": r.get::<i32, _>("nights"),
                "total_cost_eur": r.get::<String, _>("total"),
                "status": r.get::<String, _>("status"),
                "updated_at": r.get::<String, _>("updated_at"),
                "client_id": r.get::<Option<String>, _>("client_id"),
                "payment_status": r.get::<Option<String>, _>("payment_status"),
                "post_booking_done": r.get::<bool, _>("post_booking_done"),
            })
        })
        .collect();
    Json(json!({"items": items, "limit": limit, "offset": offset})).into_response()
}

fn err(status: StatusCode, code: &str) -> Response {
    (status, Json(json!({"status": "error", "code": code}))).into_response()
}

async fn get_booking(State(st): State<AppState>, headers: HeaderMap, Path(booking_id): Path<String>) -> Response {
    let auth = headers.get("authorization").and_then(|v| v.to_str().ok());
    if !bearer_ok(auth, &st.token) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    let row = match sqlx::query(
        r#"SELECT request_id, booking_id, city, nights, total_cost_eur::text AS total, status,
                  (SELECT a.client_id FROM audit_events a WHERE a.booking_id = bookings.booking_id AND a.action = 'booking.created' ORDER BY a.id LIMIT 1) AS client_id
           FROM bookings WHERE booking_id = $1"#,
    )
    .bind(&booking_id)
    .fetch_optional(&st.pool)
    .await
    {
        Ok(Some(r)) => r,
        Ok(None) => return err(StatusCode::NOT_FOUND, "booking_not_found"),
        Err(_) => return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    };
    let payments = sqlx::query(
        r#"SELECT status, provider_event_id,
                  to_char(received_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS received_at
           FROM payments WHERE booking_id = $1 ORDER BY id"#,
    )
    .bind(&booking_id)
    .fetch_all(&st.pool)
    .await
    .unwrap_or_default();
    let verifications = sqlx::query(
        r#"SELECT step, status, provider_event_id,
                  to_char(received_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS received_at
           FROM verification_events WHERE booking_id = $1 ORDER BY id"#,
    )
    .bind(&booking_id)
    .fetch_all(&st.pool)
    .await
    .unwrap_or_default();
    Json(json!({
        "request_id": row.get::<String, _>("request_id"),
        "booking_id": row.get::<Option<String>, _>("booking_id"),
        "city": row.get::<String, _>("city"),
        "nights": row.get::<i32, _>("nights"),
        "total_cost_eur": row.get::<String, _>("total"),
        "status": row.get::<String, _>("status"),
        "client_id": row.get::<Option<String>, _>("client_id"),
        "payments": payments.iter().map(|p| json!({"status": p.get::<String, _>("status"),
            "provider_event_id": p.get::<String, _>("provider_event_id"),
            "received_at": p.get::<String, _>("received_at")})).collect::<Vec<_>>(),
        "verifications": verifications.iter().map(|v| json!({"step": v.get::<String, _>("step"),
            "status": v.get::<String, _>("status"), "provider_event_id": v.get::<String, _>("provider_event_id"),
            "received_at": v.get::<String, _>("received_at")})).collect::<Vec<_>>(),
    }))
    .into_response()
}

/// Конект до PostgreSQL зі схемою records (search_path).
pub async fn connect_pool(host: String, port: u16, db: String, user: String, password: String) -> Result<PgPool, sqlx::Error> {
    use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
    let opts = PgConnectOptions::new()
        .host(&host)
        .port(port)
        .database(&db)
        .username(&user)
        .password(&password)
        .options([("search_path", "records")]);
    PgPoolOptions::new().max_connections(5).connect_with(opts).await
}

// ---- Стан компонентів: зразки від gateway і читання для адмін-консолі ----

#[derive(Deserialize)]
struct HealthIn {
    samples: Vec<SampleIn>,
}

#[derive(Deserialize)]
struct SampleIn {
    service_id: String,
    status: String,
    latency_ms: i64,
}

/// Один зразок: ідентифікатор сервісу (латиниця, цифри, `-`, `_`), статус ok/degraded/down, затримка 0…600000 мс.
fn valid_sample(s: &SampleIn) -> bool {
    !s.service_id.is_empty()
        && s.service_id.len() <= 64
        && s.service_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        && matches!(s.status.as_str(), "ok" | "degraded" | "down")
        && (0..=600_000).contains(&s.latency_ms)
}

// clock_timestamp() дає кожному рядку свій час: сервіс не може мати два зразки з однаковим ts.
const HEALTH_INSERT_SQL: &str = r#"INSERT INTO health_samples (ts, service_id, status, latency_ms)
    SELECT clock_timestamp(), u.service_id, u.status, u.latency_ms
    FROM UNNEST($1::text[], $2::text[], $3::int[]) AS u(service_id, status, latency_ms)"#;
const HEALTH_PRUNE_SQL: &str = "DELETE FROM health_samples WHERE ts < now() - interval '31 days'";

/// POST /internal/v1/health/samples — пакет зразків від gateway (до 100 за раз). Час зразка — час запису.
async fn post_health_samples(State(st): State<AppState>, headers: HeaderMap, Json(body): Json<HealthIn>) -> Response {
    if !authorized(&headers, &st) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    if body.samples.is_empty() || body.samples.len() > 100 || !body.samples.iter().all(valid_sample) {
        return err(StatusCode::BAD_REQUEST, "invalid_samples");
    }
    let ids: Vec<String> = body.samples.iter().map(|s| s.service_id.clone()).collect();
    let statuses: Vec<String> = body.samples.iter().map(|s| s.status.clone()).collect();
    let latencies: Vec<i32> = body.samples.iter().map(|s| s.latency_ms as i32).collect();
    if sqlx::query(HEALTH_INSERT_SQL).bind(ids).bind(statuses).bind(latencies).execute(&st.pool).await.is_err() {
        return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable");
    }
    // Прибирання старих зразків не має впливати на відповідь: помилка тут не є помилкою запису.
    let _ = sqlx::query(HEALTH_PRUNE_SQL).execute(&st.pool).await;
    (StatusCode::ACCEPTED, Json(json!({"stored": body.samples.len()}))).into_response()
}

const HEALTH_LATEST_SQL: &str = r#"SELECT DISTINCT ON (service_id) service_id, status, latency_ms,
    to_char(ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS last_ts
    FROM health_samples ORDER BY service_id, ts DESC"#;
const HEALTH_UPTIME_SQL: &str = r#"SELECT service_id, count(*) AS samples, count(*) FILTER (WHERE status <> 'down') AS up
    FROM health_samples WHERE ts >= now() - interval '30 days' GROUP BY service_id"#;
// 60 хвилин до поточної: для кожного сервісу рівно 60 слотів; хвилина без зразків дає level = NULL.
const HEALTH_MINUTES_SQL: &str = r#"WITH slots AS (
    SELECT generate_series(date_trunc('minute', now()) - interval '59 minutes', date_trunc('minute', now()), interval '1 minute') AS m),
  agg AS (
    SELECT service_id, date_trunc('minute', ts) AS m,
           CASE WHEN bool_or(status = 'down') THEN 'down' WHEN bool_or(status = 'degraded') THEN 'degraded' ELSE 'ok' END AS level,
           round(avg(latency_ms))::int AS latency_ms
    FROM health_samples WHERE ts >= date_trunc('minute', now()) - interval '59 minutes'
    GROUP BY service_id, date_trunc('minute', ts))
SELECT s.service_id, to_char(slots.m AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS ts,
       agg.level, COALESCE(agg.latency_ms, 0) AS latency_ms
FROM (SELECT DISTINCT service_id FROM health_samples) s
CROSS JOIN slots
LEFT JOIN agg ON agg.service_id = s.service_id AND agg.m = slots.m
ORDER BY s.service_id, slots.m"#;

/// GET /internal/v1/health/overview — останній стан, аптайм за 30 днів і 60 поминутних слотів кожного сервісу.
async fn health_overview(State(st): State<AppState>, headers: HeaderMap) -> Response {
    if !authorized(&headers, &st) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    let (latest, uptime, minutes) = match tokio::try_join!(
        sqlx::query(HEALTH_LATEST_SQL).fetch_all(&st.pool),
        sqlx::query(HEALTH_UPTIME_SQL).fetch_all(&st.pool),
        sqlx::query(HEALTH_MINUTES_SQL).fetch_all(&st.pool),
    ) {
        Ok(rows) => rows,
        Err(_) => return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    };
    let uptime_by: HashMap<String, (i64, i64)> = uptime
        .iter()
        .map(|r| (r.get::<String, _>("service_id"), (r.get::<i64, _>("samples"), r.get::<i64, _>("up"))))
        .collect();
    let mut minutes_by: HashMap<String, Vec<Value>> = HashMap::new();
    for r in &minutes {
        let level: Option<String> = r.get("level");
        minutes_by.entry(r.get::<String, _>("service_id")).or_default().push(json!({
            "ts": r.get::<String, _>("ts"),
            "level": level.unwrap_or_else(|| "nodata".into()),
            "latency_ms": r.get::<i32, _>("latency_ms"),
        }));
    }
    let services: Vec<Value> = latest
        .iter()
        .map(|r| {
            let id = r.get::<String, _>("service_id");
            let (samples, up) = uptime_by.get(&id).copied().unwrap_or((0, 0));
            // Аптайм — частка зразків, де сервіс не був недоступний (down). Без зразків за 30 днів — 100.
            let uptime30d = if samples == 0 { 100.0 } else { (up as f64 * 10000.0 / samples as f64).round() / 100.0 };
            json!({
                "service_id": id,
                "status": r.get::<String, _>("status"),
                "latency_ms": r.get::<i32, _>("latency_ms"),
                "last_ts": r.get::<String, _>("last_ts"),
                "uptime30d": uptime30d,
                "samples30d": samples,
                "minutes": minutes_by.remove(&id).unwrap_or_default(),
            })
        })
        .collect();
    Json(json!({"services": services})).into_response()
}

/// Вікно, крок точок і одиниця групування для статистики замовлень (UTC). Невідомий період — None.
fn order_stats_window(range: &str) -> Option<(&'static str, &'static str, &'static str)> {
    match range {
        "day" => Some(("24 hours", "hour", "1 hour")),
        "week" => Some(("7 days", "day", "1 day")),
        "month" => Some(("30 days", "day", "1 day")),
        _ => None,
    }
}

// bookings не має created_at: момент створення — перша перевірка замовлення. Точки без замовлень лишаються з нулями.
const ORDER_STATS_SQL: &str = r#"
    WITH created AS (
        SELECT booking_id, min(received_at) AS at FROM verification_events GROUP BY booking_id
    ), win AS (
        SELECT b.status, b.total_cost_eur, date_trunc($2::text, c.at AT TIME ZONE 'UTC') AS bucket
        FROM created c JOIN bookings b ON b.booking_id = c.booking_id
        WHERE c.at >= now() - $1::interval
    ), buckets AS (
        SELECT generate_series(date_trunc($2::text, (now() - $1::interval) AT TIME ZONE 'UTC'),
                               date_trunc($2::text, now() AT TIME ZONE 'UTC'), $3::interval) AS bucket
    )
    SELECT to_char(k.bucket, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS bucket,
           count(w.bucket) AS orders,
           count(w.bucket) FILTER (WHERE w.status = 'confirmed') AS confirmed,
           coalesce(sum(w.total_cost_eur), 0)::float8 AS budget_eur
    FROM buckets k LEFT JOIN win w ON w.bucket = k.bucket
    GROUP BY k.bucket ORDER BY k.bucket
"#;

/// GET /internal/v1/stats/orders?range=day|week|month — замовлення за період у точках часу (UTC).
async fn order_stats(State(st): State<AppState>, headers: HeaderMap, Query(q): Query<HashMap<String, String>>) -> Response {
    if !authorized(&headers, &st) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    let range = q.get("range").map(String::as_str).unwrap_or("day");
    let Some((window, bucket, step)) = order_stats_window(range) else {
        return err(StatusCode::BAD_REQUEST, "invalid_range");
    };
    let rows = match sqlx::query(ORDER_STATS_SQL)
        .bind(window)
        .bind(bucket)
        .bind(step)
        .fetch_all(&st.pool)
        .await
    {
        Ok(r) => r,
        Err(_) => return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    };
    let orders: i64 = rows.iter().map(|r| r.get::<i64, _>("orders")).sum();
    let confirmed: i64 = rows.iter().map(|r| r.get::<i64, _>("confirmed")).sum();
    let budget_eur: f64 = rows.iter().map(|r| r.get::<f64, _>("budget_eur")).sum();
    let trend: Vec<_> = rows
        .iter()
        .map(|r| {
            json!({
                "bucket": r.get::<String, _>("bucket"),
                "orders": r.get::<i64, _>("orders"),
                "confirmed": r.get::<i64, _>("confirmed"),
                "budget_eur": r.get::<f64, _>("budget_eur"),
            })
        })
        .collect();
    (StatusCode::OK, Json(json!({"range": range, "orders": orders, "confirmed": confirmed, "budget_eur": budget_eur, "trend": trend}))).into_response()
}

// ---- База знань: статті (kb_articles) — джерело правди; ChromaDB отримує текст переіндексацією. ----
// Кожна зміна пишеться в аудит тією ж транзакцією, що й сама зміна.

const KB_CATEGORIES: [&str; 6] = ["visa", "booking", "money", "travel", "health", "transport"];

fn valid_token(s: &str) -> bool {
    (1..=64).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
}

fn valid_actor(actor: &str, reason: &str) -> bool {
    valid_token(actor) && (8..=200).contains(&reason.trim().chars().count())
}

fn valid_article(title: &str, category: &str, body: &str) -> bool {
    (3..=120).contains(&title.trim().chars().count())
        && KB_CATEGORIES.contains(&category)
        && (10..=8000).contains(&body.trim().chars().count())
}

#[derive(Deserialize)]
struct KbArticleIn {
    actor_id: String,
    reason: String,
    title: String,
    category: String,
    body: String,
    expected_version: Option<i32>,
}

#[derive(Deserialize)]
struct KbActorIn {
    actor_id: String,
    reason: String,
}

#[derive(Deserialize)]
struct KbIndexedItem {
    id: String,
    version: i32,
}

#[derive(Deserialize)]
struct KbIndexedIn {
    actor_id: String,
    reason: String,
    action: String,
    items: Vec<KbIndexedItem>,
}

const KB_LIST_SQL: &str = r#"SELECT id, title, category, body, version, indexed_version,
       to_char(indexed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS indexed_at,
       to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at,
       updated_by
  FROM kb_articles ORDER BY id"#;

const KB_ONE_SQL: &str = r#"SELECT id, title, category, body, version, indexed_version,
       to_char(indexed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS indexed_at,
       to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at,
       updated_by
  FROM kb_articles WHERE id = $1"#;

const KB_CREATE_SQL: &str = r#"INSERT INTO kb_articles (id, title, category, body, updated_by)
  VALUES ('kb-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10), $1, $2, $3, $4)
  RETURNING id, title, category, body, version, indexed_version,
       to_char(indexed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS indexed_at,
       to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at,
       updated_by"#;

const KB_UPDATE_SQL: &str = r#"UPDATE kb_articles
     SET title = $2, category = $3, body = $4, version = version + 1, updated_at = now(), updated_by = $5
   WHERE id = $1 AND version = $6
  RETURNING id, title, category, body, version, indexed_version,
       to_char(indexed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS indexed_at,
       to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at,
       updated_by"#;

const KB_DELETE_SQL: &str = "DELETE FROM kb_articles WHERE id = $1 RETURNING id";

// Позначка «проіндексовано» лише для тієї версії, що пішла в ChromaDB: змінену за цей час статтю не позначаємо.
const KB_INDEXED_SQL: &str = r#"UPDATE kb_articles a
     SET indexed_version = u.v, indexed_at = now()
    FROM UNNEST($1::text[], $2::int[]) AS u(id, v)
   WHERE a.id = u.id AND a.version = u.v"#;

const KB_AUDIT_SQL: &str = r#"INSERT INTO audit_events (event_id, ts, actor_type, actor_id, action, details)
  VALUES (gen_random_uuid(), now(), 'console_user', $1, $2,
          jsonb_build_object('article_id', $3::text, 'reason', $4::text, 'version', $5::int))"#;

const KB_AUDIT_INDEXED_SQL: &str = r#"INSERT INTO audit_events (event_id, ts, actor_type, actor_id, action, details)
  VALUES (gen_random_uuid(), now(), 'console_user', $1, $2,
          jsonb_build_object('reason', $3::text, 'articles', $4::int, 'ids', $5::text[]))"#;

fn kb_json(r: &sqlx::postgres::PgRow) -> Value {
    json!({
        "id": r.get::<String, _>("id"),
        "title": r.get::<String, _>("title"),
        "category": r.get::<String, _>("category"),
        "body": r.get::<String, _>("body"),
        "version": r.get::<i32, _>("version"),
        "indexed_version": r.get::<i32, _>("indexed_version"),
        "indexed_at": r.get::<Option<String>, _>("indexed_at"),
        "updated_at": r.get::<String, _>("updated_at"),
        "updated_by": r.get::<String, _>("updated_by"),
    })
}

async fn kb_list(State(st): State<AppState>, headers: HeaderMap) -> Response {
    if !authorized(&headers, &st) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    match sqlx::query(KB_LIST_SQL).fetch_all(&st.pool).await {
        Ok(rows) => (StatusCode::OK, Json(json!({"articles": rows.iter().map(kb_json).collect::<Vec<_>>()}))).into_response(),
        Err(_) => err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    }
}

async fn kb_get(State(st): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> Response {
    if !authorized(&headers, &st) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    if !valid_token(&id) {
        return err(StatusCode::BAD_REQUEST, "invalid_article_id");
    }
    match sqlx::query(KB_ONE_SQL).bind(&id).fetch_optional(&st.pool).await {
        Ok(Some(r)) => (StatusCode::OK, Json(kb_json(&r))).into_response(),
        Ok(None) => err(StatusCode::NOT_FOUND, "article_not_found"),
        Err(_) => err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    }
}

async fn kb_create(State(st): State<AppState>, headers: HeaderMap, Json(body): Json<KbArticleIn>) -> Response {
    if !authorized(&headers, &st) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    if !valid_actor(&body.actor_id, &body.reason) || !valid_article(&body.title, &body.category, &body.body) {
        return err(StatusCode::BAD_REQUEST, "invalid_body");
    }
    let Ok(mut tx) = st.pool.begin().await else {
        return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable");
    };
    let row = match sqlx::query(KB_CREATE_SQL)
        .bind(body.title.trim())
        .bind(&body.category)
        .bind(body.body.trim())
        .bind(&body.actor_id)
        .fetch_one(&mut *tx)
        .await
    {
        Ok(r) => r,
        Err(_) => return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    };
    let id: String = row.get("id");
    if sqlx::query(KB_AUDIT_SQL)
        .bind(&body.actor_id)
        .bind("kb.article.create")
        .bind(&id)
        .bind(body.reason.trim())
        .bind(1_i32)
        .execute(&mut *tx)
        .await
        .is_err()
        || tx.commit().await.is_err()
    {
        return err(StatusCode::SERVICE_UNAVAILABLE, "audit_unavailable");
    }
    (StatusCode::CREATED, Json(kb_json(&row))).into_response()
}

async fn kb_update(State(st): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Json(body): Json<KbArticleIn>) -> Response {
    if !authorized(&headers, &st) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    let Some(expected) = body.expected_version else {
        return err(StatusCode::BAD_REQUEST, "invalid_body");
    };
    if !valid_token(&id) || !valid_actor(&body.actor_id, &body.reason) || !valid_article(&body.title, &body.category, &body.body) {
        return err(StatusCode::BAD_REQUEST, "invalid_body");
    }
    let Ok(mut tx) = st.pool.begin().await else {
        return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable");
    };
    let row = match sqlx::query(KB_UPDATE_SQL)
        .bind(&id)
        .bind(body.title.trim())
        .bind(&body.category)
        .bind(body.body.trim())
        .bind(&body.actor_id)
        .bind(expected)
        .fetch_optional(&mut *tx)
        .await
    {
        Ok(Some(r)) => r,
        Ok(None) => {
            // Немає рядка з такою версією: або статті немає, або її змінили після того, як консоль прочитала
            let exists = sqlx::query(KB_ONE_SQL).bind(&id).fetch_optional(&mut *tx).await;
            return match exists {
                Ok(Some(_)) => err(StatusCode::CONFLICT, "version_conflict"),
                Ok(None) => err(StatusCode::NOT_FOUND, "article_not_found"),
                Err(_) => err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
            };
        }
        Err(_) => return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    };
    let version: i32 = row.get("version");
    if sqlx::query(KB_AUDIT_SQL)
        .bind(&body.actor_id)
        .bind("kb.article.update")
        .bind(&id)
        .bind(body.reason.trim())
        .bind(version)
        .execute(&mut *tx)
        .await
        .is_err()
        || tx.commit().await.is_err()
    {
        return err(StatusCode::SERVICE_UNAVAILABLE, "audit_unavailable");
    }
    (StatusCode::OK, Json(kb_json(&row))).into_response()
}

async fn kb_delete(State(st): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Json(body): Json<KbActorIn>) -> Response {
    if !authorized(&headers, &st) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    if !valid_token(&id) || !valid_actor(&body.actor_id, &body.reason) {
        return err(StatusCode::BAD_REQUEST, "invalid_body");
    }
    let Ok(mut tx) = st.pool.begin().await else {
        return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable");
    };
    match sqlx::query(KB_DELETE_SQL).bind(&id).fetch_optional(&mut *tx).await {
        Ok(Some(_)) => {}
        Ok(None) => return err(StatusCode::NOT_FOUND, "article_not_found"),
        Err(_) => return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    }
    if sqlx::query(KB_AUDIT_SQL)
        .bind(&body.actor_id)
        .bind("kb.article.delete")
        .bind(&id)
        .bind(body.reason.trim())
        .bind(0_i32)
        .execute(&mut *tx)
        .await
        .is_err()
        || tx.commit().await.is_err()
    {
        return err(StatusCode::SERVICE_UNAVAILABLE, "audit_unavailable");
    }
    (StatusCode::OK, Json(json!({"id": id, "deleted": true}))).into_response()
}

/// POST /internal/v1/kb/indexed — позначає статті, що пішли в ChromaDB (action: reindex | reindex_all).
async fn kb_indexed(State(st): State<AppState>, headers: HeaderMap, Json(body): Json<KbIndexedIn>) -> Response {
    if !authorized(&headers, &st) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    let single = body.action == "reindex";
    let full = body.action == "reindex_all";
    if !(single || full) || !valid_actor(&body.actor_id, &body.reason) || body.items.is_empty() || body.items.len() > 500 {
        return err(StatusCode::BAD_REQUEST, "invalid_body");
    }
    if single && body.items.len() != 1 {
        return err(StatusCode::BAD_REQUEST, "invalid_body");
    }
    if body.items.iter().any(|i| !valid_token(&i.id)) {
        return err(StatusCode::BAD_REQUEST, "invalid_article_id");
    }
    let ids: Vec<String> = body.items.iter().map(|i| i.id.clone()).collect();
    let versions: Vec<i32> = body.items.iter().map(|i| i.version).collect();
    let Ok(mut tx) = st.pool.begin().await else {
        return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable");
    };
    let marked = match sqlx::query(KB_INDEXED_SQL).bind(&ids).bind(&versions).execute(&mut *tx).await {
        Ok(r) => r.rows_affected(),
        Err(_) => return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    };
    let action = if single { "kb.article.reindex" } else { "kb.reindex_all" };
    if sqlx::query(KB_AUDIT_INDEXED_SQL)
        .bind(&body.actor_id)
        .bind(action)
        .bind(body.reason.trim())
        .bind(ids.len() as i32)
        .bind(&ids)
        .execute(&mut *tx)
        .await
        .is_err()
        || tx.commit().await.is_err()
    {
        return err(StatusCode::SERVICE_UNAVAILABLE, "audit_unavailable");
    }
    (StatusCode::OK, Json(json!({"marked": marked, "requested": ids.len()}))).into_response()
}

#[cfg(test)]
mod kb_tests {
    use super::{valid_actor, valid_article, valid_token};

    #[test]
    fn ids_and_actors_are_safe_tokens() {
        assert!(valid_token("kb-1a2b3c4d5e") && valid_token("visa-free"));
        assert!(!valid_token("") && !valid_token("a b") && !valid_token("x/../y") && !valid_token(&"a".repeat(65)));
        assert!(valid_actor("admin_fp.test", "оновлення тексту статті"));
        assert!(!valid_actor("admin", "коротко"));
    }

    #[test]
    fn article_fields_are_checked() {
        assert!(valid_article("Страхування", "health", "Schengen entry requires insurance."));
        assert!(!valid_article("ab", "health", "Schengen entry requires insurance."));
        assert!(!valid_article("Страхування", "unknown", "Schengen entry requires insurance."));
        assert!(!valid_article("Страхування", "health", "short"));
    }
}

#[cfg(test)]
mod health_tests {
    use super::*;

    fn sample(id: &str, status: &str, latency: i64) -> SampleIn {
        SampleIn { service_id: id.into(), status: status.into(), latency_ms: latency }
    }

    #[test]
    fn accepts_known_statuses_and_safe_ids() {
        assert!(valid_sample(&sample("orchestrator", "ok", 12)));
        assert!(valid_sample(&sample("chroma-db", "degraded", 180)));
        assert!(valid_sample(&sample("nats", "down", 0)));
    }

    #[test]
    fn rejects_unknown_status_bad_id_and_latency() {
        assert!(!valid_sample(&sample("x", "unknown", 1)));
        assert!(!valid_sample(&sample("x; DROP", "ok", 1)));
        assert!(!valid_sample(&sample("", "ok", 1)));
        assert!(!valid_sample(&sample("x", "ok", -1)));
        assert!(!valid_sample(&sample("x", "ok", 600_001)));
    }
}
