//! feedback-service (K-08, TZ §3, S4): зберігає відгук, публікує подію, оцінює якість через crew-agents.

use std::{error::Error, pin::Pin, future::Future, sync::Arc, time::Duration};

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
};
use fp_shared::{auth::bearer_ok, bus::EventSink, envelope::Envelope};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use uuid::Uuid;

pub const MAX_TEXT_CHARS: usize = 5000;

/// Результат оцінки крю (TZ §5: quality_score 1–5, пояснення, прапорець маніпуляції).
#[derive(Clone, Debug, PartialEq)]
pub struct Quality {
    pub score: i16,
    pub explanation: String,
    pub injection_suspected: bool,
}

pub type ScoreFuture<'a> = Pin<Box<dyn Future<Output = Result<Quality, Box<dyn Error + Send + Sync>>> + Send + 'a>>;

/// Оцінювач якості. У сервісі — HTTP до crew-agents; у тестах — підміна.
pub trait QualityScorer: Send + Sync {
    fn score<'a>(&'a self, feedback_id: Uuid, text: &'a str) -> ScoreFuture<'a>;
}

/// HTTP-клієнт до `POST /internal/v1/crew/quality` (crew-agents, Bearer SERVICE_TOKEN).
pub struct CrewScorer {
    pub client: reqwest::Client,
    pub base: String,
    pub token: String,
}

impl CrewScorer {
    pub fn new(base: &str, token: &str, timeout_sec: u64) -> Self {
        let client = reqwest::Client::builder().timeout(Duration::from_secs(timeout_sec)).build().expect("http");
        Self { client, base: base.trim_end_matches('/').into(), token: token.into() }
    }
}

impl QualityScorer for CrewScorer {
    fn score<'a>(&'a self, feedback_id: Uuid, text: &'a str) -> ScoreFuture<'a> {
        Box::pin(async move {
            let resp = self
                .client
                .post(format!("{}/internal/v1/crew/quality", self.base))
                .bearer_auth(&self.token)
                .json(&json!({"feedback_id": feedback_id, "text": text}))
                .send()
                .await?;
            if !resp.status().is_success() {
                return Err(format!("crew status {}", resp.status()).into());
            }
            parse_quality(&resp.json::<Value>().await?)
        })
    }
}

/// Перевіряє відповідь крю: score має бути цілим 1–5, пояснення — рядком.
pub fn parse_quality(v: &Value) -> Result<Quality, Box<dyn Error + Send + Sync>> {
    let score = v.get("score").and_then(|s| s.as_i64()).ok_or("немає score")?;
    if !(1..=5).contains(&score) {
        return Err("score поза межами 1–5".into());
    }
    Ok(Quality {
        score: score as i16,
        explanation: v.get("explanation").and_then(|s| s.as_str()).unwrap_or("").to_string(),
        injection_suspected: v.get("injection_suspected").and_then(|b| b.as_bool()).unwrap_or(false),
    })
}

#[derive(Clone)]
pub struct AppState {
    pub pool: PgPool,
    pub token: String,
    pub sink: Arc<dyn EventSink>,
    pub scorer: Arc<dyn QualityScorer>,
}

#[derive(Deserialize)]
struct FeedbackIn {
    #[serde(default)]
    session_id: Option<String>,
    text: String,
}

pub fn app(state: AppState) -> Router {
    Router::new()
        .route("/healthz", get(|| async { Json(json!({"status": "ok"})) }))
        .route("/internal/v1/feedback", get(list).post(submit))
        .route("/internal/v1/feedback/{id}", get(read))
        .with_state(state)
}

/// Q-31/NFR-05: пояснення крю не зберігається і не віддається з PII, навіть якщо модель її повторила.
fn mask_quality(mut q: Quality) -> Quality {
    q.explanation = fp_shared::pii::mask_text(&q.explanation).0;
    q
}

fn err(status: StatusCode, code: &str) -> Response {
    (status, Json(json!({"status": "error", "code": code}))).into_response()
}

fn authorized(st: &AppState, headers: &HeaderMap) -> bool {
    bearer_ok(headers.get("authorization").and_then(|v| v.to_str().ok()), &st.token)
}

async fn set_status(pool: &PgPool, id: Uuid, status: &str) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE feedback SET status = $2 WHERE id = $1").bind(id).bind(status).execute(pool).await.map(|_| ())
}

async fn submit(State(st): State<AppState>, headers: HeaderMap, Json(body): Json<FeedbackIn>) -> Response {
    if !authorized(&st, &headers) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    // NFR-05: відгук зберігається і оцінюється вже з замаскованим текстом (email, телефон, РНОКПП тощо)
    let (text, pii_found) = fp_shared::pii::mask_text(body.text.trim());
    if !pii_found.is_empty() {
        tracing::info!(kinds = ?pii_found, "PII у відгуку замасковано");
    }
    if text.is_empty() || text.chars().count() > MAX_TEXT_CHARS {
        return err(StatusCode::UNPROCESSABLE_ENTITY, "invalid_feedback");
    }
    let id = Uuid::new_v4();
    if sqlx::query("INSERT INTO feedback (id, session_id, text, status) VALUES ($1, $2, $3, 'submitted')")
        .bind(id)
        .bind(body.session_id.as_deref())
        .bind(&text)
        .execute(&st.pool)
        .await
        .is_err()
    {
        return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable");
    }
    let submitted = Envelope::keyed("feedback.submitted", &id.to_string(), json!({"feedback_id": id, "session_id": body.session_id}));
    if st.sink.publish("feedback.submitted", &submitted).await.is_err() {
        let _ = set_status(&st.pool, id, "event_pending").await;
        return (StatusCode::SERVICE_UNAVAILABLE, Json(json!({"status": "error", "code": "event_bus_unavailable",
            "feedback_id": id}))).into_response();
    }

    match st.scorer.score(id, &text).await.map(mask_quality) {
        Ok(q) => {
            let stored = sqlx::query("INSERT INTO quality_scores (feedback_id, score, explanation, injection_suspected) \
                                      VALUES ($1, $2, $3, $4)")
                .bind(id)
                .bind(q.score)
                .bind(&q.explanation)
                .bind(q.injection_suspected)
                .execute(&st.pool)
                .await;
            if stored.is_err() {
                return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable");
            }
            let _ = set_status(&st.pool, id, "scored").await;
            let scored = Envelope::keyed("quality.scored", &id.to_string(), json!({"feedback_id": id, "score": q.score,
                "injection_suspected": q.injection_suspected}));
            if st.sink.publish("quality.scored", &scored).await.is_err() {
                let _ = set_status(&st.pool, id, "event_pending").await;
            }
            Json(json!({"feedback_id": id, "status": "scored", "quality": {
                "score": q.score, "explanation": q.explanation, "injection_suspected": q.injection_suspected}}))
                .into_response()
        }
        Err(e) => {
            tracing::warn!(feedback_id = %id, error = %e, "крю оцінки недоступне, відгук збережено");
            let _ = set_status(&st.pool, id, "quality_pending").await;
            (StatusCode::ACCEPTED, Json(json!({"feedback_id": id, "status": "quality_pending"}))).into_response()
        }
    }
}

#[derive(Deserialize)]
struct ListQuery {
    limit: Option<i64>,
    offset: Option<i64>,
}

/// GET /internal/v1/feedback?limit=&offset= — відгуки від новіших до старіших з оцінкою (для адмін-консолі).
/// Текст уже замаскований при збереженні; пояснення крю не віддається.
async fn list(State(st): State<AppState>, headers: HeaderMap, Query(q): Query<ListQuery>) -> Response {
    if !authorized(&st, &headers) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    let limit = q.limit.unwrap_or(50).clamp(1, 200);
    let offset = q.offset.unwrap_or(0).max(0);
    let rows = match sqlx::query(
        r#"SELECT f.id::text AS id, f.text, f.status, q.score,
                  to_char(f.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at
           FROM feedback f LEFT JOIN quality_scores q ON q.feedback_id = f.id
           ORDER BY f.created_at DESC LIMIT $1 OFFSET $2"#,
    )
    .bind(limit)
    .bind(offset)
    .fetch_all(&st.pool)
    .await
    {
        Ok(r) => r,
        Err(_) => return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    };
    let items: Vec<Value> = rows
        .iter()
        .map(|r| {
            let score: Option<i16> = r.get("score");
            json!({
                "id": r.get::<String, _>("id"),
                "text": r.get::<String, _>("text"),
                "status": r.get::<String, _>("status"),
                "quality": score,
                "created_at": r.get::<String, _>("created_at"),
            })
        })
        .collect();
    Json(json!({"items": items, "limit": limit, "offset": offset})).into_response()
}

async fn read(State(st): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> Response {
    if !authorized(&st, &headers) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    let row = match sqlx::query(
        "SELECT f.status, f.session_id, q.score, q.explanation, q.injection_suspected \
         FROM feedback f LEFT JOIN quality_scores q ON q.feedback_id = f.id WHERE f.id = $1",
    )
    .bind(id)
    .fetch_optional(&st.pool)
    .await
    {
        Ok(Some(r)) => r,
        Ok(None) => return err(StatusCode::NOT_FOUND, "feedback_not_found"),
        Err(_) => return err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    };
    let score: Option<i16> = row.get("score");
    Json(json!({
        "feedback_id": id,
        "status": row.get::<String, _>("status"),
        "session_id": row.get::<Option<String>, _>("session_id"),
        "quality": score.map(|s| json!({"score": s, "explanation": row.get::<Option<String>, _>("explanation"),
            "injection_suspected": row.get::<Option<bool>, _>("injection_suspected")})),
    }))
    .into_response()
}

/// Конект до PostgreSQL зі схемою feedback.
pub async fn connect_pool(host: String, port: u16, db: String, user: String, password: String) -> Result<PgPool, sqlx::Error> {
    use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
    let opts = PgConnectOptions::new()
        .host(&host)
        .port(port)
        .database(&db)
        .username(&user)
        .password(&password)
        .options([("search_path", "feedback")]);
    PgPoolOptions::new().max_connections(5).connect_with(opts).await
}

/// Релей (закриває розрив: статуси event_pending і quality_pending раніше ніхто не переобробляв).
/// Доводить до scored відгуки, що зупинились через шину або crew-agents. Повертає кількість завершених.
/// Відгуки у `submitted` чекаємо 10 хв: живий запит ще може оцінювати (таймаут крю 150 с).
pub async fn redrive(st: &AppState) -> Result<usize, sqlx::Error> {
    let rows = sqlx::query(
        "SELECT f.id, f.text, f.session_id, q.score, q.explanation, q.injection_suspected \
         FROM feedback f LEFT JOIN quality_scores q ON q.feedback_id = f.id \
         WHERE f.status IN ('quality_pending', 'event_pending') \
            OR (f.status = 'submitted' AND f.created_at < now() - interval '10 minutes') \
         ORDER BY f.created_at LIMIT 50",
    )
    .fetch_all(&st.pool)
    .await?;
    let mut done = 0;
    for r in rows {
        let id: Uuid = r.get("id");
        let text: String = r.get("text");
        let session: Option<String> = r.get("session_id");
        let stored = r.get::<Option<i16>, _>("score").map(|score| Quality {
            score,
            explanation: r.get::<Option<String>, _>("explanation").unwrap_or_default(),
            injection_suspected: r.get::<Option<bool>, _>("injection_suspected").unwrap_or(false),
        });
        if settle(st, id, &text, session.as_deref(), stored).await {
            done += 1;
        }
    }
    Ok(done)
}

/// Доводить відгук до scored: публікує feedback.submitted (якщо оцінки ще немає і подія не пішла),
/// оцінює через крю, зберігає оцінку і публікує quality.scored. Кожен збій фіксує статус для наступного проходу.
async fn settle(st: &AppState, id: Uuid, text: &str, session_id: Option<&str>, stored: Option<Quality>) -> bool {
    let quality = match stored {
        Some(q) => q,
        None => {
            let submitted = Envelope::keyed("feedback.submitted", &id.to_string(), json!({"feedback_id": id, "session_id": session_id}));
            if st.sink.publish("feedback.submitted", &submitted).await.is_err() {
                let _ = set_status(&st.pool, id, "event_pending").await;
                return false;
            }
            match st.scorer.score(id, text).await.map(mask_quality) {
                Ok(q) => {
                    let saved = sqlx::query(
                        "INSERT INTO quality_scores (feedback_id, score, explanation, injection_suspected) \
                         VALUES ($1, $2, $3, $4) ON CONFLICT (feedback_id) DO NOTHING",
                    )
                    .bind(id)
                    .bind(q.score)
                    .bind(&q.explanation)
                    .bind(q.injection_suspected)
                    .execute(&st.pool)
                    .await;
                    if saved.is_err() {
                        return false;
                    }
                    q
                }
                Err(e) => {
                    tracing::warn!(feedback_id = %id, error = %e, "крю оцінки ще недоступне, повтор у релеї");
                    let _ = set_status(&st.pool, id, "quality_pending").await;
                    return false;
                }
            }
        }
    };
    let scored = Envelope::keyed("quality.scored", &id.to_string(), json!({"feedback_id": id, "score": quality.score,
        "injection_suspected": quality.injection_suspected}));
    if st.sink.publish("quality.scored", &scored).await.is_err() {
        let _ = set_status(&st.pool, id, "event_pending").await;
        return false;
    }
    set_status(&st.pool, id, "scored").await.is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_valid_quality_and_rejects_out_of_range() {
        let ok = parse_quality(&json!({"score": 4, "explanation": "конкретно", "injection_suspected": false})).unwrap();
        assert_eq!(ok, Quality { score: 4, explanation: "конкретно".into(), injection_suspected: false });
        assert!(parse_quality(&json!({"score": 6, "explanation": "x"})).is_err());
        assert!(parse_quality(&json!({"score": 0, "explanation": "x"})).is_err());
        assert!(parse_quality(&json!({"explanation": "x"})).is_err(), "без score відхиляємо");
    }
}
