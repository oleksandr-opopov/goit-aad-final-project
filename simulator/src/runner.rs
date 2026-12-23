//! Планувальник (20–25 замовлень за хвилину) і 100 клієнтів, які тримають сесії онлайн.
//!
//! Схема: планувальник раз на хвилину рахує N ∈ [rate_min, rate_max] і розкидує N замовлень
//! рівномірно по хвилині. Замовлення потрапляє в спільну чергу. Вільний клієнт його забирає,
//! надсилає через gateway, за потреби отримує погодження і лишається онлайн для наступних.

use crate::config::Args;
use crate::events::{Tx, emit};
use crate::gateway::{Backend, CallError, RunResult};
use crate::scenario::{Generator, Scenario};
use rand::Rng;
use serde_json::json;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{Mutex, mpsc, watch};
use tokio::time::{self, Instant};

/// Частка рішень approve. Решта — reject.
const APPROVE_SHARE: f64 = 0.85;
/// Погоджувачі — реальні логіни консолі з правом approvals:decide (console/src/auth/users.ts): оператори й адміністратори.
/// Їхні ідентифікатори потрапляють в аудит, тож адміністратор бачить, хто погоджував.
const APPROVER_IDS: [&str; 6] = ["u-op", "u-op2", "u-op3", "u-admin", "u-admin2", "u-admin3"];

pub struct Job {
    pub seq: u64,
    pub scenario: Scenario,
    pub queued_at: Instant,
}

struct ClientCtx {
    id: u32,
    session: Option<String>,
    orders: u32,
}

pub async fn run(args: Args, backend: Arc<Backend>, tx: Tx, shutdown: watch::Receiver<bool>, shutdown_tx: watch::Sender<bool>) {
    let args = Arc::new(args);
    let (job_tx, job_rx) = mpsc::channel::<Job>(10_000);
    let job_rx = Arc::new(Mutex::new(job_rx));

    let mut clients = Vec::with_capacity(args.clients);
    for id in 1..=args.clients as u32 {
        clients.push(tokio::spawn(client_loop(id, args.clone(), backend.clone(), job_rx.clone(), tx.clone())));
    }
    drop(job_rx);

    if args.duration_min > 0 {
        let stop = shutdown_tx.clone();
        let mins = args.duration_min;
        tokio::spawn(async move {
            time::sleep(Duration::from_secs(mins * 60)).await;
            let _ = stop.send(true);
        });
    }

    let sched = tokio::spawn(scheduler(args.clone(), job_tx, tx.clone(), shutdown));
    drop(tx);
    let _ = sched.await;

    // Планувальник закрив чергу: клієнти доробляють поточні замовлення і виходять.
    let aborts: Vec<_> = clients.iter().map(|h| h.abort_handle()).collect();
    let all = async {
        for h in clients {
            let _ = h.await;
        }
    };
    if time::timeout(Duration::from_secs(90), all).await.is_err() {
        for a in aborts {
            a.abort();
        }
    }
}

/// Чекає до `until` або зупинки. Повертає false, якщо треба зупинитися.
async fn sleep_or_stop(until: Instant, shutdown: &mut watch::Receiver<bool>) -> bool {
    if *shutdown.borrow() {
        return false;
    }
    tokio::select! {
        _ = time::sleep_until(until) => true,
        _ = wait_stop(shutdown) => false,
    }
}

async fn wait_stop(shutdown: &mut watch::Receiver<bool>) {
    loop {
        if *shutdown.borrow_and_update() {
            return;
        }
        if shutdown.changed().await.is_err() {
            return;
        }
    }
}

async fn scheduler(args: Arc<Args>, job_tx: mpsc::Sender<Job>, tx: Tx, mut shutdown: watch::Receiver<bool>) {
    let mut scen_gen = Generator::new(args.seed);
    let t0 = Instant::now();
    let mut seq: u64 = 0;
    let mut minute: u64 = 0;
    loop {
        let minute_start = t0 + Duration::from_secs(60 * minute);
        let planned = scen_gen.rng().random_range(args.rate_min..=args.rate_max);
        let mut offsets: Vec<u64> = (0..planned).map(|_| scen_gen.rng().random_range(0..60_000u64)).collect();
        offsets.sort_unstable();
        emit(
            &tx,
            "minute_plan",
            None,
            None,
            format!("хвилина {}: заплановано {planned} замовлень", minute + 1),
            json!({"minute": minute + 1, "planned": planned}),
        );
        for off in offsets {
            if !sleep_or_stop(minute_start + Duration::from_millis(off), &mut shutdown).await {
                return;
            }
            if args.max_orders > 0 && seq >= args.max_orders {
                emit(&tx, "stop", None, None, format!("досягнуто ліміт {} замовлень", args.max_orders), json!({}));
                return;
            }
            seq += 1;
            let scenario = scen_gen.next_scenario();
            if job_tx.send(Job { seq, scenario, queued_at: Instant::now() }).await.is_err() {
                return;
            }
        }
        minute += 1;
        if !sleep_or_stop(t0 + Duration::from_secs(60 * minute), &mut shutdown).await {
            return;
        }
    }
}

async fn client_loop(id: u32, args: Arc<Args>, backend: Arc<Backend>, jobs: Arc<Mutex<mpsc::Receiver<Job>>>, tx: Tx) {
    let mut ctx = ClientCtx { id, session: None, orders: 0 };
    emit(&tx, "client_online", Some(id), None, "клієнт онлайн", json!({}));
    // Клієнт онлайн з відкритою сесією від старту, а не з першим замовленням.
    open_session(&mut ctx, &backend, &tx, None).await;
    loop {
        let job = {
            let mut rx = jobs.lock().await;
            rx.recv().await
        };
        let Some(job) = job else { break };
        handle_job(&mut ctx, job, &args, &backend, &tx).await;
    }
    emit(&tx, "client_offline", Some(id), None, "клієнт офлайн", json!({}));
}

/// Відкриває нову сесію клієнта. Повертає false, якщо сесію створити не вдалося.
async fn open_session(ctx: &mut ClientCtx, backend: &Backend, tx: &Tx, seq: Option<u64>) -> bool {
    match backend.create_session().await {
        Ok(sid) => {
            emit(tx, "session_opened", Some(ctx.id), seq, format!("сесія {sid}"), json!({"session": sid}));
            ctx.session = Some(sid);
            ctx.orders = 0;
            true
        }
        Err(e) => {
            emit(tx, "order_error", Some(ctx.id), seq, format!("сесія не створена: {e}"), json!({"kind": "session"}));
            false
        }
    }
}

async fn handle_job(ctx: &mut ClientCtx, job: Job, args: &Args, backend: &Backend, tx: &Tx) {
    let seq = job.seq;
    let cid = ctx.id;
    if (ctx.session.is_none() || ctx.orders >= args.session_orders) && !open_session(ctx, backend, tx, Some(seq)).await {
        return;
    }
    let Some(sid) = ctx.session.clone() else { return };
    ctx.orders += 1;

    let sc = job.scenario;
    let queue_ms = job.queued_at.elapsed().as_millis() as u64;
    emit(
        tx,
        "order_sent",
        Some(cid),
        Some(seq),
        format!("→ {}", sc.preview()),
        json!({
            "fingerprint": sc.fingerprint,
            "city": sc.city,
            "nights": sc.nights,
            "party": sc.party,
            "budget": sc.budget,
            "queue_ms": queue_ms,
            "session": sid,
        }),
    );

    let t0 = Instant::now();
    // client_id — картка клієнта з records (міграція 0003_customers.sql): C-0001…C-0500.
    let client = format!("C-{cid:04}");
    match backend.post_message(&sid, &sc.text, &client).await {
        Ok(rr) => handle_run(cid, seq, &sid, rr, t0, args, backend, tx).await,
        Err(e) => emit_error(tx, cid, seq, &e),
    }
}

#[allow(clippy::too_many_arguments)]
async fn handle_run(cid: u32, seq: u64, sid: &str, rr: RunResult, t0: Instant, args: &Args, backend: &Backend, tx: &Tx) {
    if rr.status != "awaiting_approval" {
        finish(cid, seq, rr, t0, tx);
        return;
    }
    let pa = rr.pending_approval.clone().unwrap_or_default();
    emit(
        tx,
        "approval_requested",
        Some(cid),
        Some(seq),
        format!("чекає погодження: {}", pa.tool),
        json!({"tool": pa.tool, "args": pa.args}),
    );
    let pending_since = Instant::now();

    // Випадкові значення беруться до першого await: ThreadRng не можна тримати через await.
    let (delay_s, approve_roll, approver_idx) = {
        let span = (args.approval_delay_max - args.approval_delay_min).max(0.0);
        let delay = args.approval_delay_min + rand::random::<f64>() * span;
        let idx = ((rand::random::<f64>() * APPROVER_IDS.len() as f64) as usize).min(APPROVER_IDS.len() - 1);
        (delay, rand::random::<f64>(), idx)
    };
    tokio::time::sleep(Duration::from_secs_f64(delay_s)).await;

    let approve = approve_roll < APPROVE_SHARE;
    let decision = if approve { "approve" } else { "reject" };
    let approver = APPROVER_IDS[approver_idx];
    let reason = if approve { "" } else { "симулятор: відхилено оператором" };
    match backend.post_approval(sid, decision, &approver, reason).await {
        Ok(final_rr) => {
            let wait_ms = pending_since.elapsed().as_millis() as u64;
            emit(
                tx,
                "approval_decided",
                Some(cid),
                Some(seq),
                format!("{decision} від {approver} за {:.1}с", wait_ms as f64 / 1000.0),
                json!({"decision": decision, "approver": approver, "wait_ms": wait_ms}),
            );
            finish(cid, seq, final_rr, t0, tx);
        }
        Err(e) => emit_error(tx, cid, seq, &e),
    }
}

fn finish(cid: u32, seq: u64, rr: RunResult, t0: Instant, tx: &Tx) {
    let latency_ms = t0.elapsed().as_millis() as u64;
    let stop = rr.stop_reason.clone().unwrap_or_default();
    let agents = rr.agents_used.join(",");
    let data = json!({
        "status": rr.status,
        "latency_ms": latency_ms,
        "agents": rr.agents_used,
        "tools": rr.tools_called,
        "stop_reason": stop,
        "reason": rr.reason,
        "answer": rr.answer.as_deref().map(|a| a.chars().take(300).collect::<String>()),
    });
    let secs = latency_ms as f64 / 1000.0;
    match rr.status.as_str() {
        "completed" => emit(tx, "order_completed", Some(cid), Some(seq), format!("готово за {secs:.1}с · {stop} · агенти: {agents}"), data),
        "blocked" => emit(tx, "order_blocked", Some(cid), Some(seq), format!("заблоковано: {}", rr.reason.clone().unwrap_or_default()), data),
        "rate_limited" => emit(tx, "order_rate_limited", Some(cid), Some(seq), "ліміт запитів gateway", data),
        other => emit(tx, "order_error", Some(cid), Some(seq), format!("статус {other} за {secs:.1}с"), data),
    }
}

fn emit_error(tx: &Tx, cid: u32, seq: u64, e: &CallError) {
    let kind = match e {
        CallError::Timeout => "timeout",
        _ => "http",
    };
    emit(tx, "order_error", Some(cid), Some(seq), e.to_string(), json!({"kind": kind}));
}
