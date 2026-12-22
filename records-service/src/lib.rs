//! records-service (K-07, TZ §3): записи подорожей, бронювань, оплат і перевірок з подій NATS; внутрішнє читання.

use axum::{
    Json, Router,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
};
use fp_shared::auth::bearer_ok;
use serde_json::json;
use sqlx::{PgPool, Row};

pub mod consumer;

#[derive(Clone)]
pub struct AppState {
    pub pool: PgPool,
    pub token: String,
}

pub fn app(state: AppState) -> Router {
    Router::new()
        .route("/healthz", get(|| async { Json(json!({"status": "ok"})) }))
        .route("/internal/v1/bookings/{booking_id}", get(get_booking))
        .with_state(state)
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
        "SELECT request_id, booking_id, city, nights, total_cost_eur::text AS total, status \
         FROM bookings WHERE booking_id = $1",
    )
    .bind(&booking_id)
    .fetch_optional(&st.pool)
    .await
    {
        Ok(Some(r)) => r,
        Ok(None) => return err(StatusCode::NOT_FOUND, "booking_not_found"),
        Err(_) => return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    };
    let payments = sqlx::query("SELECT status, provider_event_id FROM payments WHERE booking_id = $1 ORDER BY id")
        .bind(&booking_id)
        .fetch_all(&st.pool)
        .await
        .unwrap_or_default();
    let verifications = sqlx::query(
        "SELECT step, status, provider_event_id FROM verification_events WHERE booking_id = $1 ORDER BY id",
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
        "payments": payments.iter().map(|p| json!({"status": p.get::<String, _>("status"),
            "provider_event_id": p.get::<String, _>("provider_event_id")})).collect::<Vec<_>>(),
        "verifications": verifications.iter().map(|v| json!({"step": v.get::<String, _>("step"),
            "status": v.get::<String, _>("status"), "provider_event_id": v.get::<String, _>("provider_event_id")})).collect::<Vec<_>>(),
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
