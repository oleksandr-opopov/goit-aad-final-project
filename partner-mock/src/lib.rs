//! partner-mock (K-06, TZ §3): детермінований провайдер бронювань. Сценарій обирає клієнт (`scenario`),
//! тож результат відтворюваний. Події `payment.status.changed` публікує сам провайдер (TZ §8).

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

use axum::{
    Json, Router,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use fp_shared::{auth::bearer_ok, bus::EventSink, envelope::Envelope};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

/// Простір імен для детермінованих id: один і той самий request_id завжди дає той самий booking_id.
const NAMESPACE: Uuid = Uuid::from_u128(0x7d1c_0a52_4e3b_4f10_9a7e_5c2d_8b1a_0001);

#[derive(Clone, Debug)]
pub struct Booking {
    pub booking_id: String,
    pub request_id: String,
    pub city: String,
    pub nights: u32,
    pub total_cost_eur: f64,
    pub order: &'static str,
    pub payment: &'static str,
    pub steps: &'static str,
    pub tracking: &'static str,
}

/// (порядок, оплата, післябронювальні кроки, відстеження) для сценарію.
pub fn scenario(name: &str) -> Option<(&'static str, &'static str, &'static str, &'static str)> {
    match name {
        "ok" => Some(("confirmed", "paid", "done", "active")),
        "payment_pending" => Some(("confirmed", "pending", "scheduled", "active")),
        "payment_failed" => Some(("cancelled", "failed", "cancelled", "cancelled")),
        _ => None,
    }
}

/// Стан бронювання для клієнта (mcp-travel): confirmed лише коли порядок підтверджено і оплачено.
pub fn booking_state(b: &Booking) -> &'static str {
    if b.order == "confirmed" && b.payment == "paid" {
        "confirmed"
    } else if b.payment == "pending" {
        "pending"
    } else {
        "failed"
    }
}

#[derive(Default)]
struct Store {
    by_request: HashMap<String, String>,
    by_id: HashMap<String, Booking>,
}

#[derive(Clone)]
struct AppState {
    token: Arc<String>,
    sink: Arc<dyn EventSink>,
    store: Arc<Mutex<Store>>,
}

#[derive(Deserialize)]
struct CreateIn {
    request_id: String,
    city: String,
    nights: u32,
    total_cost_eur: f64,
    #[serde(default = "default_scenario")]
    scenario: String,
}

fn default_scenario() -> String {
    "ok".into()
}

pub fn app(token: &str, sink: Arc<dyn EventSink>) -> Router {
    let st = AppState { token: Arc::new(token.to_string()), sink, store: Arc::new(Mutex::new(Store::default())) };
    Router::new()
        .route("/healthz", get(|| async { Json(json!({"status": "ok"})) }))
        .route("/v1/bookings", post(create))
        .route("/v1/bookings/{id}/order-status", get(order_status))
        .route("/v1/bookings/{id}/payment-status", get(payment_status))
        .route("/v1/bookings/{id}/post-booking-steps", get(post_steps))
        .route("/v1/bookings/{id}/tracking", get(tracking))
        .with_state(st)
}

fn err(status: StatusCode, code: &str) -> Response {
    (status, Json(json!({"status": "error", "code": code}))).into_response()
}

fn authorized(st: &AppState, headers: &HeaderMap) -> bool {
    let auth = headers.get("authorization").and_then(|v| v.to_str().ok());
    bearer_ok(auth, &st.token)
}

fn booking_json(b: &Booking) -> Value {
    json!({
        "booking_id": b.booking_id,
        "request_id": b.request_id,
        "city": b.city,
        "nights": b.nights,
        "total_cost_eur": b.total_cost_eur,
        "order_status": b.order,
        "payment_status": b.payment,
        "state": booking_state(b),
    })
}

async fn create(State(st): State<AppState>, headers: HeaderMap, Json(body): Json<CreateIn>) -> Response {
    if !authorized(&st, &headers) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    let valid = !body.request_id.is_empty()
        && body.request_id.len() <= 128
        && !body.city.trim().is_empty()
        && (1..=30).contains(&body.nights)
        && body.total_cost_eur > 0.0
        && body.total_cost_eur.is_finite();
    if !valid {
        return err(StatusCode::UNPROCESSABLE_ENTITY, "invalid_booking");
    }
    let Some((order, payment, steps, tracking)) = scenario(&body.scenario) else {
        return err(StatusCode::UNPROCESSABLE_ENTITY, "invalid_scenario");
    };
    // ідемпотентність: повтор із тим самим request_id повертає вже створене бронювання без нової події
    if let Some(existing) = {
        let s = st.store.lock().unwrap_or_else(|e| e.into_inner());
        s.by_request.get(&body.request_id).and_then(|id| s.by_id.get(id).cloned())
    } {
        return (StatusCode::OK, Json(booking_json(&existing))).into_response();
    }
    let booking_id = format!(
        "BK-{}",
        &Uuid::new_v5(&NAMESPACE, body.request_id.as_bytes()).simple().to_string()[..8]
    );
    let booking = Booking {
        booking_id: booking_id.clone(),
        request_id: body.request_id.clone(),
        city: body.city.clone(),
        nights: body.nights,
        total_cost_eur: body.total_cost_eur,
        order,
        payment,
        steps,
        tracking,
    };
    // спершу подія, потім стан: якщо шина недоступна, бронювання не створюємо і клієнт повторить запит
    let env = Envelope::new(
        "payment.status.changed",
        json!({"booking_id": booking_id, "provider_event_id": format!("{booking_id}:payment:1"),
               "status": payment, "order_status": order}),
    );
    if st.sink.publish("payment.status.changed", &env).await.is_err() {
        return err(StatusCode::SERVICE_UNAVAILABLE, "event_bus_unavailable");
    }
    {
        let mut s = st.store.lock().unwrap_or_else(|e| e.into_inner());
        s.by_request.insert(body.request_id, booking_id.clone());
        s.by_id.insert(booking_id, booking.clone());
    }
    (StatusCode::CREATED, Json(booking_json(&booking))).into_response()
}

fn find(st: &AppState, id: &str) -> Option<Booking> {
    st.store.lock().unwrap_or_else(|e| e.into_inner()).by_id.get(id).cloned()
}

macro_rules! read_route {
    ($name:ident, $body:expr) => {
        async fn $name(State(st): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> Response {
            if !authorized(&st, &headers) {
                return err(StatusCode::UNAUTHORIZED, "unauthorized");
            }
            match find(&st, &id) {
                Some(b) => {
                    let f: fn(&Booking) -> Value = $body;
                    Json(f(&b)).into_response()
                }
                None => err(StatusCode::NOT_FOUND, "booking_not_found"),
            }
        }
    };
}

read_route!(order_status, |b| json!({"booking_id": b.booking_id, "status": b.order}));
read_route!(payment_status, |b| json!({"booking_id": b.booking_id, "status": b.payment}));
read_route!(post_steps, |b| json!({"booking_id": b.booking_id,
    "steps": [{"name": "voucher", "status": b.steps}, {"name": "checkin_reminder", "status": b.steps}]}));
read_route!(tracking, |b| json!({"booking_id": b.booking_id, "state": b.tracking}));

pub mod test_support {
    use std::sync::Mutex;

    use fp_shared::{bus::{BusResult, EventSink}, envelope::Envelope};

    /// Збирає події в пам'ять; fail=true імітує недоступну шину.
    #[derive(Default)]
    pub struct RecordingSink {
        pub events: Mutex<Vec<(String, Envelope)>>,
        pub fail: bool,
    }

    impl EventSink for RecordingSink {
        fn publish<'a>(
            &'a self,
            subject: &'a str,
            env: &'a Envelope,
        ) -> std::pin::Pin<Box<dyn std::future::Future<Output = BusResult<()>> + Send + 'a>> {
            Box::pin(async move {
                if self.fail {
                    return Err("bus down".into());
                }
                self.events.lock().unwrap().push((subject.to_string(), env.clone()));
                Ok(())
            })
        }
    }
}
