//! Клієнт REST gateway (PROTOCOLS §2) і синтетичний бекенд для --dry-run.

use serde::Deserialize;
use serde_json::{Value, json};
use std::time::Duration;
use tokio::time::sleep;

#[derive(Debug, Clone, Deserialize, Default)]
pub struct PendingApproval {
    #[serde(default)]
    pub tool: String,
    #[serde(default)]
    pub args: Value,
}

/// RunResult з PROTOCOLS §2. Невідомі поля ігноруються.
#[derive(Debug, Clone, Deserialize, Default)]
pub struct RunResult {
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub answer: Option<String>,
    #[serde(default)]
    pub pending_approval: Option<PendingApproval>,
    #[serde(default)]
    pub agents_used: Vec<String>,
    #[serde(default)]
    pub tools_called: Vec<String>,
    #[serde(default)]
    pub stop_reason: Option<String>,
    #[serde(default)]
    pub reason: Option<String>,
}

#[derive(Debug)]
pub enum CallError {
    Timeout,
    Transport(String),
    Http { status: u16, body: String },
}

impl std::fmt::Display for CallError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            CallError::Timeout => write!(f, "тайм-аут"),
            CallError::Transport(e) => write!(f, "мережева помилка: {e}"),
            CallError::Http { status, body } => write!(f, "HTTP {status}: {body}"),
        }
    }
}

fn map_reqwest(e: reqwest::Error) -> CallError {
    if e.is_timeout() { CallError::Timeout } else { CallError::Transport(e.to_string()) }
}

pub struct Gateway {
    http: reqwest::Client,
    base: String,
    key: String,
}

impl Gateway {
    pub fn new(base: &str, key: &str, timeout_sec: u64) -> Result<Self, String> {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(timeout_sec))
            .build()
            .map_err(|e| e.to_string())?;
        Ok(Self { http, base: base.trim_end_matches('/').to_string(), key: key.to_string() })
    }

    async fn send(&self, req: reqwest::RequestBuilder) -> Result<(u16, String), CallError> {
        let resp = req.header("x-api-key", self.key.as_str()).send().await.map_err(map_reqwest)?;
        let status = resp.status().as_u16();
        let body = resp.text().await.map_err(map_reqwest)?;
        Ok((status, body))
    }

    pub async fn create_session(&self) -> Result<String, CallError> {
        let req = self.http.post(format!("{}/v1/sessions", self.base));
        let (status, body) = self.send(req).await?;
        if status != 201 && status != 200 {
            return Err(CallError::Http { status, body: clip(&body) });
        }
        let v: Value = serde_json::from_str(&body).map_err(|e| CallError::Transport(e.to_string()))?;
        v["session_id"]
            .as_str()
            .map(str::to_string)
            .ok_or_else(|| CallError::Transport("немає session_id у відповіді".into()))
    }

    pub async fn post_message(&self, sid: &str, text: &str, client_id: &str) -> Result<RunResult, CallError> {
        let req = self
            .http
            .post(format!("{}/v1/sessions/{sid}/messages", self.base))
            .json(&json!({ "message": text, "client_id": client_id }));
        let (status, body) = self.send(req).await?;
        parse_run(status, body)
    }

    pub async fn post_approval(&self, sid: &str, decision: &str, approver: &str, reason: &str) -> Result<RunResult, CallError> {
        let req = self
            .http
            .post(format!("{}/v1/sessions/{sid}/approval", self.base))
            .json(&json!({ "decision": decision, "approver_id": approver, "reason": reason }));
        let (status, body) = self.send(req).await?;
        parse_run(status, body)
    }
}

/// 422 (blocked) і 429 (rate_limited) теж мають тіло RunResult. Їх повертаємо як результат, а не як помилку.
fn parse_run(status: u16, body: String) -> Result<RunResult, CallError> {
    if matches!(status, 200 | 422 | 429) {
        if let Ok(mut rr) = serde_json::from_str::<RunResult>(&body) {
            if !rr.status.is_empty() {
                if status == 429 && rr.status == "error" {
                    rr.status = "rate_limited".into();
                }
                return Ok(rr);
            }
        }
    }
    Err(CallError::Http { status, body: clip(&body) })
}

fn clip(s: &str) -> String {
    s.chars().take(160).collect()
}

/// Бекенд симулятора: справжній gateway або синтетичні відповіді (--dry-run).
pub enum Backend {
    Http(Gateway),
    Dry,
}

impl Backend {
    pub async fn create_session(&self) -> Result<String, CallError> {
        match self {
            Backend::Http(g) => g.create_session().await,
            Backend::Dry => Ok(format!("ses_{:032x}", rand::random::<u128>())),
        }
    }

    pub async fn post_message(&self, sid: &str, text: &str, client_id: &str) -> Result<RunResult, CallError> {
        match self {
            Backend::Http(g) => g.post_message(sid, text, client_id).await,
            Backend::Dry => {
                let (ms, roll) = (300 + (rand::random::<f64>() * 2200.0) as u64, rand::random::<f64>());
                sleep(Duration::from_millis(ms)).await;
                let _ = (text, client_id);
                if roll < 0.85 {
                    Ok(RunResult {
                        status: "completed".into(),
                        answer: Some("dry-run".into()),
                        agents_used: vec!["supervisor".into(), "booker".into()],
                        tools_called: vec!["book_hotel".into()],
                        stop_reason: Some("completed".into()),
                        ..Default::default()
                    })
                } else {
                    Ok(RunResult {
                        status: "awaiting_approval".into(),
                        pending_approval: Some(PendingApproval {
                            tool: "book_hotel".into(),
                            args: json!({"hotel_name": "dry-run", "nights": 3}),
                        }),
                        agents_used: vec!["supervisor".into(), "booker".into()],
                        ..Default::default()
                    })
                }
            }
        }
    }

    pub async fn post_approval(&self, sid: &str, decision: &str, approver: &str, reason: &str) -> Result<RunResult, CallError> {
        match self {
            Backend::Http(g) => g.post_approval(sid, decision, approver, reason).await,
            Backend::Dry => {
                sleep(Duration::from_millis(200)).await;
                let stop = if decision == "reject" { "rejected" } else { "completed" };
                Ok(RunResult {
                    status: "completed".into(),
                    answer: Some("dry-run після погодження".into()),
                    stop_reason: Some(stop.into()),
                    tools_called: vec!["book_hotel".into()],
                    ..Default::default()
                })
            }
        }
    }
}
