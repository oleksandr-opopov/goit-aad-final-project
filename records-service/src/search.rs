//! Статистика бази знань (журнал пошуків у records) і глобальний пошук у консолі (замовлення і клієнти).
//! Векторний пошук статей робить ChromaDB через mcp-travel; сюди потрапляють лише результати і журнал.

use axum::{
    Json,
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use std::collections::HashMap;

use super::{AppState, authorized, err, like_escape, valid_token};

#[derive(Deserialize)]
pub struct SearchLogIn {
    query: String,
    hits: i32,
    top_distance: Option<f64>,
    doc_ids: Vec<String>,
    source: String,
}

const STATS_TOTALS_SQL: &str = r#"SELECT count(*) AS calls, count(*) FILTER (WHERE hits > 0) AS answered,
       coalesce(avg(top_distance) FILTER (WHERE hits > 0), 0)::float8 AS avg_distance
  FROM kb_search_log
 WHERE source = 'agent' AND searched_at >= now() - CASE $1 WHEN 'day' THEN interval '1 day' WHEN 'week' THEN interval '7 days' ELSE interval '30 days' END"#;

const STATS_DOCS_SQL: &str = r#"SELECT d.doc_id, count(*) AS hits, coalesce(avg(l.top_distance), 0)::float8 AS avg_distance,
       coalesce(max(a.title), d.doc_id) AS title
  FROM kb_search_log l
  CROSS JOIN LATERAL unnest(l.doc_ids) AS d(doc_id)
  LEFT JOIN kb_articles a ON a.id = d.doc_id
 WHERE l.source = 'agent' AND l.searched_at >= now() - CASE $1 WHEN 'day' THEN interval '1 day' WHEN 'week' THEN interval '7 days' ELSE interval '30 days' END
 GROUP BY d.doc_id
 ORDER BY hits DESC, d.doc_id
 LIMIT 10"#;

const STATS_QUERIES_SQL: &str = r#"SELECT l.query, count(*) AS n, bool_or(l.hits > 0) AS answered,
       mode() WITHIN GROUP (ORDER BY l.doc_ids[1]) FILTER (WHERE l.hits > 0) AS doc_id
  FROM kb_search_log l
 WHERE l.source = 'agent' AND l.searched_at >= now() - CASE $1 WHEN 'day' THEN interval '1 day' WHEN 'week' THEN interval '7 days' ELSE interval '30 days' END
 GROUP BY l.query
 ORDER BY n DESC, l.query
 LIMIT 10"#;

const STATS_HOURLY_SQL: &str = r#"SELECT extract(hour FROM searched_at AT TIME ZONE 'UTC')::int AS hour, count(*) AS calls
  FROM kb_search_log
 WHERE source = 'agent' AND searched_at >= now() - CASE $1 WHEN 'day' THEN interval '1 day' WHEN 'week' THEN interval '7 days' ELSE interval '30 days' END
 GROUP BY 1 ORDER BY 1"#;

const DOCS_TOTAL_SQL: &str = "SELECT count(*) AS n FROM kb_articles";
const TITLE_SQL: &str = "SELECT title FROM kb_articles WHERE id = $1";
const INSERT_LOG_SQL: &str = r#"INSERT INTO kb_search_log (query, hits, top_distance, doc_ids, source) VALUES ($1, $2, $3, $4, $5)"#;
const BOOKINGS_SEARCH_SQL: &str = r#"SELECT booking_id, city, status FROM bookings
 WHERE booking_id ILIKE $1 ESCAPE '\' OR city ILIKE $1 ESCAPE '\' OR status ILIKE $1 ESCAPE '\'
 ORDER BY updated_at DESC LIMIT 8"#;
const CUSTOMERS_SEARCH_SQL: &str = r#"SELECT id, name, city FROM customers
 WHERE id ILIKE $1 ESCAPE '\' OR name ILIKE $1 ESCAPE '\'
 ORDER BY id LIMIT 8"#;

fn range_of(q: &HashMap<String, String>) -> Option<&'static str> {
    match q.get("range").map(String::as_str).unwrap_or("day") {
        "day" => Some("day"),
        "week" => Some("week"),
        "month" => Some("month"),
        _ => None,
    }
}

/// Імʼя клієнта в пошуку лише з першим словом: повне ім'я й контакти — тільки через розкриття з причиною.
fn masked_name(name: &str) -> String {
    format!("{} ••••", name.split_whitespace().next().unwrap_or(""))
}

/// POST /internal/v1/kb/searches — запис одного пошуку (викликає mcp-travel).
pub async fn kb_search_log(State(st): State<AppState>, headers: HeaderMap, Json(body): Json<SearchLogIn>) -> Response {
    if !authorized(&headers, &st) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    let valid = (2..=300).contains(&body.query.chars().count())
        && (0..=10).contains(&body.hits)
        && matches!(body.source.as_str(), "agent" | "console")
        && body.doc_ids.len() <= 10
        && body.doc_ids.iter().all(|d| valid_token(d));
    if !valid {
        return err(StatusCode::BAD_REQUEST, "invalid_body");
    }
    match sqlx::query(INSERT_LOG_SQL)
        .bind(&body.query)
        .bind(body.hits)
        .bind(body.top_distance)
        .bind(&body.doc_ids)
        .bind(&body.source)
        .execute(&st.pool)
        .await
    {
        Ok(_) => (StatusCode::CREATED, Json(json!({"logged": true}))).into_response(),
        Err(_) => err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable"),
    }
}

/// GET /internal/v1/kb/stats?range=day|week|month — показники звернень агентів до бази знань з журналу.
pub async fn kb_stats(State(st): State<AppState>, headers: HeaderMap, Query(q): Query<HashMap<String, String>>) -> Response {
    if !authorized(&headers, &st) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    let Some(range) = range_of(&q) else {
        return err(StatusCode::BAD_REQUEST, "invalid_range");
    };
    let db = |_| err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable");
    let totals = match sqlx::query(STATS_TOTALS_SQL).bind(range).fetch_one(&st.pool).await {
        Ok(r) => r,
        Err(e) => return db(e),
    };
    let calls: i64 = totals.get("calls");
    let answered: i64 = totals.get("answered");
    let docs = match sqlx::query(STATS_DOCS_SQL).bind(range).fetch_all(&st.pool).await {
        Ok(r) => r,
        Err(e) => return db(e),
    };
    let queries = match sqlx::query(STATS_QUERIES_SQL).bind(range).fetch_all(&st.pool).await {
        Ok(r) => r,
        Err(e) => return db(e),
    };
    let hourly = match sqlx::query(STATS_HOURLY_SQL).bind(range).fetch_all(&st.pool).await {
        Ok(r) => r,
        Err(e) => return db(e),
    };
    let total_docs: i64 = match sqlx::query(DOCS_TOTAL_SQL).fetch_one(&st.pool).await {
        Ok(r) => r.get("n"),
        Err(e) => return db(e),
    };
    let top_docs: Vec<Value> = docs
        .iter()
        .map(|r| {
            let hits: i64 = r.get("hits");
            json!({
                "doc_id": r.get::<String, _>("doc_id"),
                "title": r.get::<String, _>("title"),
                "hits": hits,
                "share": if answered > 0 { hits as f64 / answered as f64 } else { 0.0 },
                "avg_distance": r.get::<f64, _>("avg_distance"),
            })
        })
        .collect();
    let mut top_queries = Vec::with_capacity(queries.len());
    for r in &queries {
        let doc_id: Option<String> = r.get("doc_id");
        let doc_title: Option<String> = match &doc_id {
            Some(id) => sqlx::query(TITLE_SQL).bind(id).fetch_optional(&st.pool).await.ok().flatten().map(|t| t.get("title")),
            None => None,
        };
        top_queries.push(json!({
            "query": r.get::<String, _>("query"),
            "count": r.get::<i64, _>("n"),
            "answered": r.get::<bool, _>("answered"),
            "doc_id": doc_id,
            "doc_title": doc_title,
        }));
    }
    let mut buckets = [0_i64; 24];
    for r in &hourly {
        let h: i32 = r.get("hour");
        if (0..24).contains(&h) {
            buckets[h as usize] = r.get("calls");
        }
    }
    let hourly_json: Vec<Value> = buckets.iter().enumerate().map(|(h, c)| json!({"hour": format!("{h:02}:00"), "calls": c})).collect();
    let used: std::collections::HashSet<String> = docs.iter().map(|r| r.get::<String, _>("doc_id")).collect();
    (
        StatusCode::OK,
        Json(json!({
            "range": range,
            "calls": calls,
            "answered": answered,
            "unanswered": calls - answered,
            "answered_share": if calls > 0 { answered as f64 / calls as f64 } else { 0.0 },
            "avg_distance": totals.get::<f64, _>("avg_distance"),
            "docs_used": used.len(),
            "docs_total": total_docs,
            "top_docs": top_docs,
            "top_queries": top_queries,
            "hourly": hourly_json,
        })),
    )
        .into_response()
}

/// GET /internal/v1/search?q= — замовлення і клієнти (записи). Статті шукає ChromaDB через оркестратор.
pub async fn global_search(State(st): State<AppState>, headers: HeaderMap, Query(q): Query<HashMap<String, String>>) -> Response {
    if !authorized(&headers, &st) {
        return err(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    let term = q.get("q").map(|s| s.trim().to_string()).unwrap_or_default();
    if !(2..=64).contains(&term.chars().count()) {
        return err(StatusCode::BAD_REQUEST, "invalid_query");
    }
    let pattern = format!("%{}%", like_escape(&term));
    let db = |_| err(StatusCode::SERVICE_UNAVAILABLE, "db_unavailable");
    let bookings = match sqlx::query(BOOKINGS_SEARCH_SQL).bind(&pattern).fetch_all(&st.pool).await {
        Ok(r) => r,
        Err(e) => return db(e),
    };
    let customers = match sqlx::query(CUSTOMERS_SEARCH_SQL).bind(&pattern).fetch_all(&st.pool).await {
        Ok(r) => r,
        Err(e) => return db(e),
    };
    let mut hits: Vec<Value> = Vec::new();
    for r in &bookings {
        let id: Option<String> = r.get("booking_id");
        let Some(id) = id else { continue };
        let city: String = r.get("city");
        let status: String = r.get("status");
        hits.push(json!({"kind": "order", "id": id, "title": format!("{id} · {city}"), "subtitle": status, "link": format!("/orders/{id}")}));
    }
    for r in &customers {
        let id: String = r.get("id");
        let name: String = r.get("name");
        let city: String = r.get("city");
        hits.push(json!({"kind": "customer", "id": id, "title": format!("{id} · {}", masked_name(&name)), "subtitle": city, "link": format!("/customers/{id}")}));
    }
    (StatusCode::OK, Json(json!({"hits": hits}))).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn range_is_one_of_three() {
        let mut q = HashMap::new();
        assert_eq!(range_of(&q), Some("day"));
        q.insert("range".to_string(), "week".to_string());
        assert_eq!(range_of(&q), Some("week"));
        q.insert("range".to_string(), "year".to_string());
        assert_eq!(range_of(&q), None);
    }

    #[test]
    fn client_name_is_masked_to_first_word() {
        assert_eq!(masked_name("Оксана Коваль"), "Оксана ••••");
        assert_eq!(masked_name(""), " ••••");
    }
}
