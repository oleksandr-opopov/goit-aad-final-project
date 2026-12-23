//! Опитування стану компонентів: раз на хвилину gateway перевіряє healthcheck кожного сервісу і відправляє зразки
//! в records-service (таблиця health_samples). Консоль читає їх через адмін-ендпоінт `GET /admin/v1/health`.
//!
//! Правила статусу: помилка з'єднання, таймаут або відповідь не 2xx → `down`; 2xx за 1000 мс і довше → `degraded`;
//! інакше `ok`. Опитування не блокує запити: воно йде у фоновому завданні з власним клієнтом.

use std::{sync::Arc, time::Duration};

use reqwest::Method;
use serde_json::json;
use tokio::task::JoinSet;

use crate::upstream::Upstream;

/// Поріг, після якого відповідь вважається повільною (degraded), мс.
pub const SLOW_MS: u128 = 1000;
/// Тайм-аут однієї перевірки, с.
const PROBE_TIMEOUT_SEC: u64 = 5;

/// Компоненти і адреси їхнього healthcheck у мережі compose. `port` — порт самого gateway.
pub fn targets(port: &str) -> Vec<(&'static str, String)> {
    vec![
        ("gateway", format!("http://127.0.0.1:{port}/healthz")),
        ("orchestrator", "http://orchestrator:8100/healthz".into()),
        ("crew-agents", "http://crew-agents:8300/healthz".into()),
        ("mcp-travel", "http://mcp-travel:8200/healthz".into()),
        ("partner-mock", "http://partner-mock:8400/healthz".into()),
        ("records-service", "http://records-service:8500/healthz".into()),
        ("feedback-service", "http://feedback-service:8600/healthz".into()),
        ("nats", "http://nats:8222/healthz".into()),
        ("chroma-db", "http://chroma-db:8000/api/v2/heartbeat".into()),
    ]
}

/// Статус за результатом однієї перевірки. Чиста функція, щоб правило тестувалося без мережі.
pub fn classify(success: bool, latency_ms: u128) -> &'static str {
    if !success {
        "down"
    } else if latency_ms >= SLOW_MS {
        "degraded"
    } else {
        "ok"
    }
}

/// Одна перевірка: повертає (статус, затримка мс). Затримка вимірюється до відповіді або до помилки.
async fn probe(client: reqwest::Client, url: String) -> (&'static str, u128) {
    let started = std::time::Instant::now();
    let success = match client.get(&url).timeout(Duration::from_secs(PROBE_TIMEOUT_SEC)).send().await {
        Ok(resp) => resp.status().is_success(),
        Err(_) => false,
    };
    let latency = started.elapsed().as_millis();
    (classify(success, latency), latency)
}

/// Запускає фонове опитування: одразу і далі раз на 60 с. Помилка запису лише попередження в журналі.
pub fn spawn_sampler(records: Arc<Upstream>, port: String) {
    tokio::spawn(async move {
        let client = match reqwest::Client::builder().build() {
            Ok(c) => c,
            Err(e) => {
                tracing::error!(error = %e, "опитування стану не запущено: клієнт HTTP");
                return;
            }
        };
        let mut tick = tokio::time::interval(Duration::from_secs(60));
        loop {
            tick.tick().await;
            let mut set = JoinSet::new();
            for (id, url) in targets(&port) {
                let c = client.clone();
                set.spawn(async move { (id, probe(c, url).await) });
            }
            let mut samples = Vec::new();
            while let Some(res) = set.join_next().await {
                if let Ok((id, (status, latency))) = res {
                    samples.push(json!({"service_id": id, "status": status, "latency_ms": latency as i64}));
                }
            }
            if let Err(e) = records.send(Method::POST, "/internal/v1/health/samples", Some(&json!({"samples": samples}))).await {
                tracing::warn!(error = ?e, "зразки стану не записано в records-service");
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::{classify, targets};

    #[test]
    fn classify_follows_the_documented_thresholds() {
        assert_eq!(classify(false, 10), "down");
        assert_eq!(classify(false, 5000), "down");
        assert_eq!(classify(true, 999), "ok");
        assert_eq!(classify(true, 1000), "degraded");
    }

    #[test]
    fn targets_include_the_gateway_on_its_own_port() {
        let t = targets("8000");
        assert!(t.iter().any(|(id, url)| *id == "gateway" && url == "http://127.0.0.1:8000/healthz"));
        assert_eq!(t.len(), 9);
    }
}
