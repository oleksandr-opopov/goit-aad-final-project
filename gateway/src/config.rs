//! Конфігурація gateway лише з змінних середовища (TZ §4). Секрети не мають значень за замовчуванням.

use std::env;

#[derive(Debug, Clone)]
pub struct Config {
    pub api_keys: Vec<String>,
    pub service_token: String,
    pub orchestrator_url: String,
    pub feedback_service_url: String,
    pub records_service_url: String,
    /// Ключі адміністратора (X-Admin-Key) для читання аудиту. Порожній список — адмін-ендпоінти закриті.
    pub admin_api_keys: Vec<String>,
    pub rate_limit_max: usize,
    pub rate_limit_window_sec: u64,
    pub max_message_chars: usize,
    pub upstream_timeout_sec: u64,
    pub bind: String,
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        Self::from_lookup(|k| env::var(k).ok())
    }

    /// Окремо від os-середовища: тести передають власний словник.
    pub fn from_lookup(get: impl Fn(&str) -> Option<String>) -> Result<Self, String> {
        let api_keys: Vec<String> = get("GATEWAY_API_KEYS")
            .unwrap_or_default()
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        if api_keys.is_empty() {
            return Err("GATEWAY_API_KEYS порожній".into());
        }
        let service_token = get("SERVICE_TOKEN").unwrap_or_default();
        if service_token.is_empty() {
            return Err("SERVICE_TOKEN не задано".into());
        }
        let admin_api_keys: Vec<String> = get("ADMIN_API_KEYS")
            .unwrap_or_default()
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        Ok(Self {
            api_keys,
            service_token,
            orchestrator_url: get("ORCHESTRATOR_URL").unwrap_or_else(|| "http://orchestrator:8100".into()),
            feedback_service_url: get("FEEDBACK_SERVICE_URL").unwrap_or_else(|| "http://feedback-service:8600".into()),
            records_service_url: get("RECORDS_SERVICE_URL").unwrap_or_else(|| "http://records-service:8500".into()),
            admin_api_keys,
            rate_limit_max: num(&get, "RATE_LIMIT_MAX", 30)?,
            rate_limit_window_sec: num(&get, "RATE_LIMIT_WINDOW_SEC", 60)?,
            max_message_chars: num(&get, "MAX_MESSAGE_CHARS", 5000)?,
            upstream_timeout_sec: num(&get, "UPSTREAM_TIMEOUT_SEC", 150)?,
            bind: get("GATEWAY_BIND").unwrap_or_else(|| "0.0.0.0:8000".into()),
        })
    }
}

fn num<T: std::str::FromStr>(get: &impl Fn(&str) -> Option<String>, key: &str, default: T) -> Result<T, String> {
    match get(key) {
        None => Ok(default),
        Some(v) => v.parse::<T>().map_err(|_| format!("{key} має бути числом")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requires_keys_and_token() {
        assert!(Config::from_lookup(|_| None).is_err());
        let only_keys = |k: &str| (k == "GATEWAY_API_KEYS").then(|| "a,b".to_string());
        assert!(Config::from_lookup(only_keys).is_err());
    }

    #[test]
    fn parses_defaults_and_keys() {
        let env = |k: &str| match k {
            "GATEWAY_API_KEYS" => Some(" k1 , ,k2 ".to_string()),
            "SERVICE_TOKEN" => Some("tok".to_string()),
            _ => None,
        };
        let c = Config::from_lookup(env).unwrap();
        assert_eq!(c.api_keys, vec!["k1", "k2"]);
        assert_eq!((c.rate_limit_max, c.rate_limit_window_sec, c.max_message_chars), (30, 60, 5000));
    }
}
