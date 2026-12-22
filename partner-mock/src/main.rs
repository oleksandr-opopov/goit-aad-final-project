use std::sync::Arc;

use fp_shared::bus::{self, NatsSink};
use partner_mock::app;
use tokio::signal::unix::{SignalKind, signal};

#[tokio::main]
async fn main() {
    // healthcheck контейнера без curl (Q-25): `partner-mock --healthcheck` перевіряє /healthz на BIND
    if std::env::args().any(|a| a == "--healthcheck") {
        std::process::exit(fp_shared::health::healthcheck_exit_code("0.0.0.0:8400"));
    }
    tracing_subscriber::fmt().json().with_env_filter(tracing_subscriber::EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| "info".into())).init();
    let token = std::env::var("SERVICE_TOKEN").unwrap_or_default();
    if token.is_empty() {
        tracing::error!("SERVICE_TOKEN не задано");
        std::process::exit(2);
    }
    let nats = std::env::var("NATS_URL").unwrap_or_else(|_| "nats://nats:4222".into());
    let js = bus::connect(&nats).await.expect("nats connect");
    bus::ensure_streams(&js).await.expect("streams");
    let bind = std::env::var("BIND").unwrap_or_else(|_| "0.0.0.0:8400".into());
    let listener = tokio::net::TcpListener::bind(&bind).await.expect("bind");
    tracing::info!(bind = %bind, "partner-mock listening");
    let router = app(&token, Arc::new(NatsSink(js)));
    axum::serve(listener, router).with_graceful_shutdown(shutdown()).await.expect("serve");
}

async fn shutdown() {
    let mut term = signal(SignalKind::terminate()).expect("sigterm");
    tokio::select! { _ = tokio::signal::ctrl_c() => {}, _ = term.recv() => {} }
}
