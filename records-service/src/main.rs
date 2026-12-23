use std::time::Duration;

use fp_shared::bus::{self, AUDIT, AUDIT_SUBJECTS, QUALITY, QUALITY_SUBJECTS, TRAVEL, TRAVEL_SUBJECTS};
use records_service::{AppState, app, connect_pool, consumer};
use tokio::signal::unix::{SignalKind, signal};

fn env(key: &str, default: &str) -> String {
    std::env::var(key).unwrap_or_else(|_| default.to_string())
}

#[tokio::main]
async fn main() {
    // healthcheck контейнера без curl (Q-25): `records-service --healthcheck` перевіряє /healthz на BIND
    if std::env::args().any(|a| a == "--healthcheck") {
        std::process::exit(fp_shared::health::healthcheck_exit_code("0.0.0.0:8500"));
    }
    tracing_subscriber::fmt().json()
        .with_env_filter(tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();
    let token = env("SERVICE_TOKEN", "");
    let password = env("RECORDS_DB_PASSWORD", "");
    if token.is_empty() || password.is_empty() {
        tracing::error!("SERVICE_TOKEN або RECORDS_DB_PASSWORD не задано");
        std::process::exit(2);
    }
    let (host, db, user) = (env("RECORDS_DB_HOST", "records-db"), env("RECORDS_DB_NAME", "fp"), env("RECORDS_DB_USER", "records_svc"));
    let pool = connect_retry(|| connect_pool(host.clone(), 5432, db.clone(), user.clone(), password.clone())).await;
    sqlx::migrate!("./migrations").run(&pool).await.expect("міграції records");

    let js = bus::connect(&env("NATS_URL", "nats://nats:4222")).await.expect("nats");
    bus::ensure_streams(&js).await.expect("streams");
    tokio::spawn(consumer::run(js.clone(), pool.clone(), TRAVEL, &TRAVEL_SUBJECTS, "records-travel"));
    tokio::spawn(consumer::run(js.clone(), pool.clone(), QUALITY, &QUALITY_SUBJECTS, "records-quality"));
    tokio::spawn(consumer::run(js.clone(), pool.clone(), AUDIT, &AUDIT_SUBJECTS, "records-audit"));

    let bind = env("BIND", "0.0.0.0:8500");
    let listener = tokio::net::TcpListener::bind(&bind).await.expect("bind");
    tracing::info!(bind = %bind, "records-service listening");
    let router = app(AppState { pool, token });
    axum::serve(listener, router).with_graceful_shutdown(shutdown()).await.expect("serve");
}

/// БД може стартувати повільніше за сервіс: повторюємо спроби з паузою.
async fn connect_retry<F, Fut>(mut f: F) -> sqlx::PgPool
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = Result<sqlx::PgPool, sqlx::Error>>,
{
    for attempt in 1..=30 {
        match f().await {
            Ok(p) => return p,
            Err(e) => {
                tracing::warn!(attempt, error = %e, "БД недоступна, повтор");
                tokio::time::sleep(Duration::from_secs(2)).await;
            }
        }
    }
    panic!("БД недоступна після 30 спроб");
}

async fn shutdown() {
    let mut term = signal(SignalKind::terminate()).expect("sigterm");
    tokio::select! { _ = tokio::signal::ctrl_c() => {}, _ = term.recv() => {} }
}
