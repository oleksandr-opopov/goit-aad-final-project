//! Тести релея відгуків (закриває розрив «event_pending / quality_pending ніхто не переобробляє»).
//!
//! Потребують PostgreSQL; без неї пропускаються з позначкою `ignored`.
//! Змінні: FEEDBACK_TEST_DB_HOST, FEEDBACK_TEST_DB_PORT, FEEDBACK_TEST_DB_NAME, FEEDBACK_TEST_DB_USER, FEEDBACK_TEST_DB_PASSWORD.
//! Запуск: `cargo test --locked -- --ignored`.

use std::{
    error::Error,
    future::Future,
    pin::Pin,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

use feedback_service::{AppState, Quality, QualityScorer, ScoreFuture, connect_pool, redrive};
use fp_shared::{bus::{BusResult, EventSink}, envelope::Envelope};
use sqlx::postgres::PgPoolOptions;
use uuid::Uuid;

/// Тести ділять одну БД: виконуються по черзі, а таблиці очищаються перед кожним (інакше релей бере чужі рядки).
static DB_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn var(key: &str) -> String {
    std::env::var(key).unwrap_or_else(|_| panic!("немає змінної {key}"))
}

/// Фейкова шина: за прапорцем відмовляє, інакше запам'ятовує subject.
#[derive(Clone, Default)]
struct Sink {
    fail: Arc<AtomicBool>,
    seen: Arc<Mutex<Vec<String>>>,
}

impl EventSink for Sink {
    fn publish<'a>(&'a self, subject: &'a str, _env: &'a Envelope) -> Pin<Box<dyn Future<Output = BusResult<()>> + Send + 'a>> {
        Box::pin(async move {
            if self.fail.load(Ordering::SeqCst) {
                return Err("шина недоступна".into());
            }
            self.seen.lock().unwrap().push(subject.to_string());
            Ok(())
        })
    }
}

/// Фейковий крю: за прапорцем повертає оцінку або помилку.
struct Scorer {
    fail: Arc<AtomicBool>,
}

impl QualityScorer for Scorer {
    fn score<'a>(&'a self, _id: Uuid, _text: &'a str) -> ScoreFuture<'a> {
        Box::pin(async move {
            if self.fail.load(Ordering::SeqCst) {
                return Err::<Quality, Box<dyn Error + Send + Sync>>("крю недоступне".into());
            }
            Ok(Quality { score: 4, explanation: "конкретно".into(), injection_suspected: false })
        })
    }
}

async fn state(sink: Sink, scorer_fail: Arc<AtomicBool>) -> AppState {
    let (host, port, db, user, password) = (
        var("FEEDBACK_TEST_DB_HOST"),
        var("FEEDBACK_TEST_DB_PORT").parse::<u16>().expect("порт"),
        var("FEEDBACK_TEST_DB_NAME"),
        var("FEEDBACK_TEST_DB_USER"),
        var("FEEDBACK_TEST_DB_PASSWORD"),
    );
    let raw = PgPoolOptions::new()
        .max_connections(1)
        .connect(&format!("postgres://{user}:{password}@{host}:{port}/{db}"))
        .await
        .expect("підключення до тестової БД");
    sqlx::query("CREATE SCHEMA IF NOT EXISTS feedback").execute(&raw).await.expect("схема");
    raw.close().await;
    let pool = connect_pool(host, port, db, user, password).await.expect("пул feedback");
    sqlx::migrate!("./migrations").run(&pool).await.expect("міграції");
    sqlx::query("TRUNCATE quality_scores, feedback").execute(&pool).await.expect("очищення");
    AppState {
        pool,
        token: "t".into(),
        sink: Arc::new(sink),
        scorer: Arc::new(Scorer { fail: scorer_fail }),
    }
}

async fn insert(st: &AppState, status: &str) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO feedback (id, session_id, text, status) VALUES ($1, 's', 'текст відгуку', $2)")
        .bind(id)
        .bind(status)
        .execute(&st.pool)
        .await
        .expect("вставка відгуку");
    id
}

async fn status_of(st: &AppState, id: Uuid) -> String {
    sqlx::query_scalar("SELECT status FROM feedback WHERE id = $1").bind(id).fetch_one(&st.pool).await.unwrap()
}

#[tokio::test]
#[ignore = "потрібна PostgreSQL: FEEDBACK_TEST_DB_*"]
async fn quality_pending_is_scored_once_crew_recovers() {
    let _guard = DB_LOCK.lock().await;
    let sink = Sink::default();
    let crew_down = Arc::new(AtomicBool::new(true));
    let st = state(sink.clone(), crew_down.clone()).await;
    let id = insert(&st, "quality_pending").await;

    assert_eq!(redrive(&st).await.unwrap(), 0, "крю ще недоступний — відгук лишається в черзі");
    assert_eq!(status_of(&st, id).await, "quality_pending");

    crew_down.store(false, Ordering::SeqCst);
    assert_eq!(redrive(&st).await.unwrap(), 1);
    assert_eq!(status_of(&st, id).await, "scored");
    assert!(sink.seen.lock().unwrap().contains(&"quality.scored".to_string()));
}

#[tokio::test]
#[ignore = "потрібна PostgreSQL: FEEDBACK_TEST_DB_*"]
async fn event_pending_with_score_publishes_only_quality_scored() {
    let _guard = DB_LOCK.lock().await;
    let sink = Sink::default();
    let st = state(sink.clone(), Arc::new(AtomicBool::new(false))).await;
    let id = insert(&st, "event_pending").await;
    sqlx::query("INSERT INTO quality_scores (feedback_id, score, explanation, injection_suspected) VALUES ($1, 4, 'x', false)")
        .bind(id)
        .execute(&st.pool)
        .await
        .unwrap();

    assert_eq!(redrive(&st).await.unwrap(), 1);
    assert_eq!(status_of(&st, id).await, "scored");
    assert_eq!(*sink.seen.lock().unwrap(), vec!["quality.scored".to_string()], "оцінка вже є — повторно не оцінюємо");
}

#[tokio::test]
#[ignore = "потрібна PostgreSQL: FEEDBACK_TEST_DB_*"]
async fn event_pending_without_score_republishes_submission_then_scores() {
    let _guard = DB_LOCK.lock().await;
    let sink = Sink::default();
    sink.fail.store(true, Ordering::SeqCst);
    let st = state(sink.clone(), Arc::new(AtomicBool::new(false))).await;
    let id = insert(&st, "event_pending").await;

    assert_eq!(redrive(&st).await.unwrap(), 0, "шина ще недоступна");
    assert_eq!(status_of(&st, id).await, "event_pending");

    sink.fail.store(false, Ordering::SeqCst);
    assert_eq!(redrive(&st).await.unwrap(), 1);
    assert_eq!(status_of(&st, id).await, "scored");
    assert_eq!(*sink.seen.lock().unwrap(), vec!["feedback.submitted".to_string(), "quality.scored".to_string()]);
}
