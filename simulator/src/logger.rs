//! Єдиний споживач подій: друк у консоль, JSONL-файл і рядок статистики раз на N секунд.

use crate::config::Args;
use crate::events::Event;
use crate::stats::Stats;
use std::fs::File;
use std::io::{BufWriter, IsTerminal, Write};
use std::time::{Duration, Instant};
use tokio::sync::mpsc::UnboundedReceiver;

pub async fn run(mut rx: UnboundedReceiver<Event>, args: Args, started: Instant) {
    let color = std::io::stdout().is_terminal();
    let mut jsonl: Option<BufWriter<File>> = args.jsonl.as_ref().and_then(|p| {
        if let Some(dir) = p.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        File::create(p).ok().map(BufWriter::new)
    });
    let mut stats = Stats::new(started, args.clients, (args.rate_min, args.rate_max));
    let mut tick = tokio::time::interval(Duration::from_secs(args.stats_every_sec.max(1)));
    tick.tick().await;

    loop {
        tokio::select! {
            ev = rx.recv() => match ev {
                Some(ev) => {
                    print_event(&ev, color);
                    stats.update(&ev);
                    if let Some(w) = jsonl.as_mut() {
                        let _ = serde_json::to_writer(&mut *w, &ev);
                        let _ = writeln!(w);
                    }
                }
                None => break,
            },
            _ = tick.tick() => {
                let line = stats.line(false);
                println!("{}", paint(&line, "\x1b[1m", color));
            }
        }
    }

    let summary = stats.line(true);
    println!("{}", paint(&summary, "\x1b[1m", color));
    if let Some(mut w) = jsonl {
        let _ = w.flush();
    }
}

fn print_event(ev: &Event, color: bool) {
    let client = ev.client.map(|c| format!("c{c:03}")).unwrap_or_else(|| "----".into());
    let seq = ev.seq.map(|s| format!("#{s}")).unwrap_or_default();
    let kind = paint(&format!("{:<18}", ev.kind), code(ev.kind), color);
    println!("{} {client:<5} {seq:<7} {kind} {}", ev.ts, ev.msg);
}

fn code(kind: &str) -> &'static str {
    match kind {
        "order_sent" => "\x1b[36m",
        "order_completed" => "\x1b[32m",
        "approval_requested" | "approval_decided" => "\x1b[33m",
        "order_blocked" | "order_rate_limited" | "order_error" => "\x1b[31m",
        "minute_plan" | "stop" => "\x1b[35;1m",
        _ => "\x1b[90m",
    }
}

fn paint(text: &str, code: &str, color: bool) -> String {
    if color { format!("{code}{text}\x1b[0m") } else { text.to_string() }
}
