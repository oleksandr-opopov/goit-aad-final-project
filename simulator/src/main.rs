//! fp-simulator: симулятор 100 клієнтів, що тримають сесії онлайн і створюють 20–25 замовлень на хвилину.
//! Використання і запобіжники: див. simulator/README.md.

mod config;
mod events;
mod gateway;
mod logger;
mod runner;
mod scenario;
mod stats;

use clap::Parser;
use std::sync::Arc;
use std::time::Instant;
use tokio::sync::{mpsc, watch};

#[tokio::main]
async fn main() {
    if let Err(e) = run().await {
        eprintln!("помилка: {e}");
        std::process::exit(1);
    }
}

async fn run() -> Result<(), String> {
    let args = config::Args::parse();
    args.validate()?;

    let backend = Arc::new(if args.dry_run {
        gateway::Backend::Dry
    } else {
        let key = config::read_api_key(&args.env_file)?;
        gateway::Backend::Http(gateway::Gateway::new(&args.base_url, &key, args.request_timeout_sec)?)
    });

    let started = Instant::now();
    let (tx, rx) = mpsc::unbounded_channel();
    let log_task = tokio::spawn(logger::run(rx, args.clone(), started));

    let (shutdown_tx, shutdown_rx) = watch::channel(false);
    {
        let stop = shutdown_tx.clone();
        tokio::spawn(async move {
            if tokio::signal::ctrl_c().await.is_ok() {
                let _ = stop.send(true);
            }
        });
    }

    let mode = if args.dry_run { "dry-run (без LLM)" } else { "HTTP → gateway" };
    println!(
        "fp-simulator · {mode} · клієнтів {} · {}–{} замовлень/хв · seed {} · Ctrl+C для зупинки",
        args.clients, args.rate_min, args.rate_max, args.seed
    );

    runner::run(args, backend, tx, shutdown_rx, shutdown_tx).await;
    let _ = log_task.await;
    Ok(())
}
