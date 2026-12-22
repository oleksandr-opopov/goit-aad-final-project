//! Інтеграційний тест застосування подій (T-512): повтор тієї самої події не змінює БД (ідемпотентність).
//!
//! Потребує PostgreSQL; без неї тест пропускається з явною позначкою `ignored`, а не проходить мовчки.
//! Змінні: RECORDS_TEST_DB_HOST, RECORDS_TEST_DB_PORT, RECORDS_TEST_DB_NAME, RECORDS_TEST_DB_USER, RECORDS_TEST_DB_PASSWORD.
//! Запуск: `cargo test --locked -- --ignored`.

use fp_shared::envelope::Envelope;
use records_service::{connect_pool, consumer::apply};
use serde_json::json;
use sqlx::postgres::PgPoolOptions;
use uuid::Uuid;

fn var(key: &str) -> String {
    std::env::var(key).unwrap_or_else(|_| panic!("немає змінної {key}"))
}

#[tokio::test]
#[ignore = "потрібна PostgreSQL: RECORDS_TEST_DB_*"]
async fn booking_requested_is_applied_once() {
    let (host, port, db, user, password) = (
        var("RECORDS_TEST_DB_HOST"),
        var("RECORDS_TEST_DB_PORT").parse::<u16>().expect("порт"),
        var("RECORDS_TEST_DB_NAME"),
        var("RECORDS_TEST_DB_USER"),
        var("RECORDS_TEST_DB_PASSWORD"),
    );
    // Схема records має існувати до підключення з search_path (сервіс сам її не створює).
    let raw = PgPoolOptions::new()
        .max_connections(1)
        .connect(&format!("postgres://{user}:{password}@{host}:{port}/{db}"))
        .await
        .expect("підключення до тестової БД");
    sqlx::query("CREATE SCHEMA IF NOT EXISTS records").execute(&raw).await.expect("схема");
    raw.close().await;

    let pool = connect_pool(host, port, db, user, password).await.expect("пул records");
    sqlx::migrate!("./migrations").run(&pool).await.expect("міграції");

    let request_id = format!("test-{}", Uuid::new_v4());
    let env = Envelope::new(
        "booking.requested",
        json!({"request_id": request_id, "city": "Paris", "nights": 2, "total_cost_eur": 200.0}),
    );
    apply(&pool, "booking.requested", &env).await.expect("перше застосування");
    // Та сама подія (той самий event_id) вдруге: no-op, без помилки.
    apply(&pool, "booking.requested", &env.clone()).await.expect("повтор має бути no-op");

    let (bookings,): (i64,) = sqlx::query_as("SELECT count(*) FROM bookings WHERE request_id = $1")
        .bind(&request_id)
        .fetch_one(&pool)
        .await
        .expect("count bookings");
    assert_eq!(bookings, 1, "бронювання створено рівно один раз");

    let (seen,): (i64,) = sqlx::query_as("SELECT count(*) FROM events_seen WHERE event_id = $1")
        .bind(env.event_id)
        .fetch_one(&pool)
        .await
        .expect("count events_seen");
    assert_eq!(seen, 1, "event_id зафіксовано рівно один раз");
}
