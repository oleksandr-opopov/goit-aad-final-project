//! partner-mock: сценарії, ідемпотентність, авторизація, події (S2/S3 на боці провайдера).

use std::sync::Arc;

use axum::{body::Body, http::{Request, StatusCode}};
use http_body_util::BodyExt;
use partner_mock::{app, test_support::RecordingSink};
use serde_json::{Value, json};
use tower::ServiceExt;

const TOKEN: &str = "svc";

async fn call(router: &axum::Router, method: &str, uri: &str, body: Option<Value>) -> (StatusCode, Value) {
    let req = Request::builder().method(method).uri(uri).header("authorization", format!("Bearer {TOKEN}"))
        .header("content-type", "application/json")
        .body(Body::from(body.map(|v| v.to_string()).unwrap_or_default())).unwrap();
    let resp = router.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

fn create_body(request_id: &str, scenario: &str) -> Value {
    json!({"request_id": request_id, "city": "Paris", "nights": 2, "total_cost_eur": 200.0, "scenario": scenario})
}

#[tokio::test]
async fn ok_scenario_confirms_and_publishes_payment_event() {
    let sink = Arc::new(RecordingSink::default());
    let router = app(TOKEN, sink.clone());
    let (s, b) = call(&router, "POST", "/v1/bookings", Some(create_body("req-1", "ok"))).await;
    assert_eq!(s, StatusCode::CREATED);
    assert_eq!(b["state"], "confirmed");
    let id = b["booking_id"].as_str().unwrap().to_string();
    {
        let events = sink.events.lock().unwrap();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].0, "payment.status.changed");
        assert_eq!(events[0].1.data["provider_event_id"], format!("{id}:payment:1"));
    }
    assert_eq!(call(&router, "GET", &format!("/v1/bookings/{id}/tracking"), None).await.1["state"], "active");
    assert_eq!(call(&router, "GET", &format!("/v1/bookings/{id}/post-booking-steps"), None).await.1["steps"][0]["status"], "done");
}

#[tokio::test]
async fn repeated_request_is_idempotent_and_does_not_republish() {
    let sink = Arc::new(RecordingSink::default());
    let router = app(TOKEN, sink.clone());
    let (_, first) = call(&router, "POST", "/v1/bookings", Some(create_body("req-2", "ok"))).await;
    let (s, second) = call(&router, "POST", "/v1/bookings", Some(create_body("req-2", "ok"))).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(first["booking_id"], second["booking_id"]);
    assert_eq!(sink.events.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn pending_and_failed_scenarios_are_not_confirmed() {
    let router = app(TOKEN, Arc::new(RecordingSink::default()));
    let (_, pending) = call(&router, "POST", "/v1/bookings", Some(create_body("req-p", "payment_pending"))).await;
    assert_eq!(pending["state"], "pending");
    let (_, failed) = call(&router, "POST", "/v1/bookings", Some(create_body("req-f", "payment_failed"))).await;
    assert_eq!(failed["state"], "failed");
    assert_eq!(failed["order_status"], "cancelled");
}

#[tokio::test]
async fn auth_validation_and_unknown_booking() {
    let router = app(TOKEN, Arc::new(RecordingSink::default()));
    let req = Request::builder().method("POST").uri("/v1/bookings").header("content-type", "application/json")
        .body(Body::from(create_body("x", "ok").to_string())).unwrap();
    assert_eq!(router.clone().oneshot(req).await.unwrap().status(), StatusCode::UNAUTHORIZED);
    assert_eq!(call(&router, "POST", "/v1/bookings", Some(create_body("x", "bogus"))).await.0, StatusCode::UNPROCESSABLE_ENTITY);
    let mut bad = create_body("y", "ok");
    bad["nights"] = json!(0);
    assert_eq!(call(&router, "POST", "/v1/bookings", Some(bad)).await.0, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(call(&router, "GET", "/v1/bookings/BK-none/order-status", None).await.0, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn bus_down_means_no_booking_so_client_can_retry() {
    let sink = Arc::new(RecordingSink { fail: true, ..Default::default() });
    let router = app(TOKEN, sink);
    let (s, body) = call(&router, "POST", "/v1/bookings", Some(create_body("req-d", "ok"))).await;
    assert_eq!((s, body["code"].as_str()), (StatusCode::SERVICE_UNAVAILABLE, Some("event_bus_unavailable")));
}
