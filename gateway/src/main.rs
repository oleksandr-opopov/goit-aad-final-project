use gateway::{config::Config, routes};
use tokio::signal::unix::{SignalKind, signal};

#[tokio::main]
async fn main() {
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
    let app = routes::router(routes::AppState::new(cfg));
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
