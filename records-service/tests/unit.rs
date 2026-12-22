//! Тести records-service без PostgreSQL: healthz і автентифікація (до будь-якого запиту до БД).
//! Пул створюється ліниво (connect_lazy) і не відкриває з'єднання, поки запит не дійде до БД.

use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use http_body_util::BodyExt;
use records_service::{AppState, app};
use tower::ServiceExt;

fn state() -> AppState {
    let pool = sqlx::postgres::PgPoolOptions::new()
        .connect_lazy("postgres://unit:unit@127.0.0.1:1/unit")
        .expect("ленивий пул");
    AppState { pool, token: "secret-token".into() }
}

async fn call(req: Request<Body>) -> (StatusCode, serde_json::Value) {
    let resp = app(state()).oneshot(req).await.expect("відповідь");
    let status = resp.status();
    let bytes = resp.into_body().collect().await.expect("тіло").to_bytes();
    (status, serde_json::from_slice(&bytes).unwrap_or(serde_json::Value::Null))
}

#[tokio::test]
async fn healthz_is_public() {
    let (status, body) = call(Request::get("/healthz").body(Body::empty()).unwrap()).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["status"], "ok");
}

#[tokio::test]
async fn booking_requires_bearer_token() {
    let (status, body) = call(Request::get("/internal/v1/bookings/BK-1").body(Body::empty()).unwrap()).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body["code"], "unauthorized");
}

#[tokio::test]
async fn booking_rejects_wrong_token() {
    let req = Request::get("/internal/v1/bookings/BK-1")
        .header("authorization", "Bearer wrong")
        .body(Body::empty())
        .unwrap();
    let (status, _) = call(req).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}
