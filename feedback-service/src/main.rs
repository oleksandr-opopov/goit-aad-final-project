use std::{sync::Arc, time::Duration};

use feedback_service::{AppState, CrewScorer, app, connect_pool};
use fp_shared::bus::{self, NatsSink};
use tokio::signal::unix::{SignalKind, signal};

fn env(key: &str, default: &str) -> String {
    std::env::var(key).unwrap_or_else(|_| default.to_string())
}

#[tokio::main]
async fn main() {
    // healthcheck контейнера без curl (Q-25): `feedback-service --healthcheck` перевіряє /healthz на BIND
    if std::env::args().any(|a| a == "--healthcheck") {
        std::process::exit(fp_shared::health::healthcheck_exit_code("0.0.0.0:8600"));
    }
    tracing_subscriber::fmt().json()
        .with_env_filter(tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();
    let token = env("SERVICE_TOKEN", "");
    let password = env("FEEDBACK_DB_PASSWORD", "");
    if token.is_empty() || password.is_empty() {
        tracing::error!("SERVICE_TOKEN або FEEDBACK_DB_PASSWORD не задано");
        std::process::exit(2);
    }
    let (host, db, user) = (env("FEEDBACK_DB_HOST", "records-db"), env("FEEDBACK_DB_NAME", "fp"),
        env("FEEDBACK_DB_USER", "feedback_svc"));
    let mut pool = None;
    for attempt in 1..=30 {
        match connect_pool(host.clone(), 5432, db.clone(), user.clone(), password.clone()).await {
            Ok(p) => {
                pool = Some(p);
                break;
            }
            Err(e) => {
                tracing::warn!(attempt, error = %e, "БД недоступна, повтор");
                tokio::time::sleep(Duration::from_secs(2)).await;
            }
        }
    }
    let pool = pool.expect("БД недоступна після 30 спроб");
    sqlx::migrate!("./migrations").run(&pool).await.expect("міграції feedback");

    let js = bus::connect(&env("NATS_URL", "nats://nats:4222")).await.expect("nats");
    bus::ensure_streams(&js).await.expect("streams");
    let scorer = CrewScorer::new(&env("CREW_AGENTS_URL", "http://crew-agents:8300"), &token, 150);

    let bind = env("BIND", "0.0.0.0:8600");
    let listener = tokio::net::TcpListener::bind(&bind).await.expect("bind");
    tracing::info!(bind = %bind, "feedback-service listening");
    let state = AppState { pool, token, sink: Arc::new(NatsSink(js)), scorer: Arc::new(scorer) };
    // релей: переобробка відгуків, що зупинились на шині або на крю (закриває розрив без повтору)
    let relay_state = state.clone();
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(10)).await;
            match feedback_service::redrive(&relay_state).await {
                Ok(n) if n > 0 => tracing::info!(completed = n, "релей: відгуки доведено до scored"),
                Ok(_) => {}
                Err(e) => tracing::warn!(error = %e, "релей: помилка БД"),
            }
        }
    });
    axum::serve(listener, app(state)).with_graceful_shutdown(shutdown()).await.expect("serve");
}

async fn shutdown() {
    let mut term = signal(SignalKind::terminate()).expect("sigterm");
    tokio::select! { _ = tokio::signal::ctrl_c() => {}, _ = term.recv() => {} }
}
