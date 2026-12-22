//! Клієнт до orchestrator (P-02): внутрішній REST з Bearer SERVICE_TOKEN, тайм-аут на кожен виклик (TB-2).

use serde_json::Value;
use std::time::Duration;

#[derive(Debug)]
pub enum UpstreamError {
    Unavailable,
    Timeout,
}

#[derive(Debug)]
pub struct UpstreamReply {
    pub status: u16,
    pub body: Value,
}

pub struct Upstream {
    client: reqwest::Client,
    base: String,
    token: String,
}

impl Upstream {
    pub fn new(base: &str, token: &str, timeout_sec: u64) -> Self {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(timeout_sec))
            .build()
            .expect("http client");
        Self { client, base: base.trim_end_matches('/').to_string(), token: token.to_string() }
    }

    pub async fn send(&self, method: reqwest::Method, path: &str, body: Option<&Value>) -> Result<UpstreamReply, UpstreamError> {
        let mut req = self.client.request(method, format!("{}{}", self.base, path)).bearer_auth(&self.token);
        if let Some(b) = body {
            req = req.json(b);
        }
        let resp = req.send().await.map_err(|e| {
            if e.is_timeout() {
                UpstreamError::Timeout
            } else {
                UpstreamError::Unavailable
            }
        })?;
        let status = resp.status().as_u16();
        let body = resp.json::<Value>().await.unwrap_or(Value::Null);
        Ok(UpstreamReply { status, body })
    }
}
