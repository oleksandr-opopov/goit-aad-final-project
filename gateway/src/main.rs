use gateway::{config::Config, routes};
use tokio::signal::unix::{SignalKind, signal};

#[tokio::main]
async fn main() {
    // healthcheck контейнера без curl: `gateway --healthcheck` перевіряє /healthz на GATEWAY_BIND
    if std::env::args().any(|a| a == "--healthcheck") {
        let bind = std::env::var("GATEWAY_BIND").unwrap_or_else(|_| "127.0.0.1:8000".into());
        let port = bind.rsplit(':').next().unwrap_or("8000");
        std::process::exit(if gateway::health::probe_healthz(&format!("127.0.0.1:{port}")) { 0 } else { 1 });
    }
    tracing_subscriber::fmt()
        .json()
        .with_env_filter(tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();

    let cfg = match Config::from_env() {
        Ok(c) => c,
        Err(e) => {
            tracing::error!(error = %e, "invalid configuration");
            std::process::exit(2);
        }
    };
    let bind = cfg.bind.clone();
    let port = bind.rsplit(':').next().unwrap_or("8000").to_string();
    let state = routes::AppState::new(cfg);
    gateway::monitor::spawn_sampler(state.records.clone(), port);
    let app = routes::router(state);
    let listener = tokio::net::TcpListener::bind(&bind).await.expect("bind gateway port");
    tracing::info!(bind = %bind, "gateway listening");
    axum::serve(listener, app).with_graceful_shutdown(shutdown()).await.expect("serve");
}

/// Graceful shutdown: SIGINT і SIGTERM (compose надсилає SIGTERM).
async fn shutdown() {
    let mut term = signal(SignalKind::terminate()).expect("sigterm handler");
    tokio::select! {
        _ = tokio::signal::ctrl_c() => {}
        _ = term.recv() => {}
    }
    tracing::info!("shutting down");
}
