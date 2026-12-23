//! Параметри запуску симулятора (CLI) і перевірки безпеки.

use clap::Parser;
use std::path::{Path, PathBuf};

#[derive(Parser, Debug, Clone)]
#[command(name = "fp-simulator", about = "Симулятор клієнтів і замовлень для FinalProject (100 онлайн, 20–25 замовлень/хв)")]
pub struct Args {
    /// Адреса gateway. За замовчуванням лише localhost (див. --allow-remote).
    #[arg(long, default_value = "http://127.0.0.1:8000")]
    pub base_url: String,

    /// .env з GATEWAY_API_KEYS (береться перший ключ). Змінна середовища GATEWAY_API_KEY має пріоритет. Ключ не виводиться.
    #[arg(long, default_value = concat!(env!("CARGO_MANIFEST_DIR"), "/../.env"))]
    pub env_file: PathBuf,

    /// Скільки клієнтів постійно онлайн.
    #[arg(long, default_value_t = 500)]
    pub clients: usize,

    /// Нижня межа замовлень за хвилину.
    #[arg(long, default_value_t = 20)]
    pub rate_min: u32,

    /// Верхня межа замовлень за хвилину.
    #[arg(long, default_value_t = 25)]
    pub rate_max: u32,

    /// Замовлень у сесії до ротації сесії (клієнт лишається онлайн).
    #[arg(long, default_value_t = 15)]
    pub session_orders: u32,

    /// Тривалість прогону, хв (0 = до Ctrl+C).
    #[arg(long, default_value_t = 0)]
    pub duration_min: u64,

    /// Зупинити після N замовлень (0 = без ліміту). Запобіжник бюджету LLM.
    #[arg(long, default_value_t = 0)]
    pub max_orders: u64,

    /// Насіння генератора сценаріїв (той самий seed дає ті самі сценарії в тому самому порядку).
    #[arg(long, default_value_t = 42)]
    pub seed: u64,

    /// Без HTTP: синтетичні відповіді. Перевіряє темп і логування без витрат LLM.
    #[arg(long)]
    pub dry_run: bool,

    /// Додатково писати кожну подію в JSONL-файл.
    #[arg(long)]
    pub jsonl: Option<PathBuf>,

    /// Тайм-аут одного HTTP-запиту, с.
    #[arg(long, default_value_t = 180)]
    pub request_timeout_sec: u64,

    /// Мінімальна затримка погоджувача, с.
    #[arg(long, default_value_t = 2.0)]
    pub approval_delay_min: f64,

    /// Максимальна затримка погоджувача, с.
    #[arg(long, default_value_t = 12.0)]
    pub approval_delay_max: f64,

    /// Дозволити адреси, відмінні від localhost.
    #[arg(long)]
    pub allow_remote: bool,

    /// Період рядка статистики, с.
    #[arg(long, default_value_t = 10)]
    pub stats_every_sec: u64,
}

impl Args {
    pub fn validate(&self) -> Result<(), String> {
        if self.clients == 0 || self.clients > 500 {
            return Err("--clients має бути від 1 до 500: клієнти відповідають картках C-0001…C-0500 у records".into());
        }
        if self.rate_min == 0 || self.rate_min > self.rate_max {
            return Err("потрібно 0 < --rate-min <= --rate-max".into());
        }
        if self.approval_delay_min < 0.0 || self.approval_delay_min > self.approval_delay_max {
            return Err("потрібно 0 <= --approval-delay-min <= --approval-delay-max".into());
        }
        let url = reqwest::Url::parse(&self.base_url).map_err(|e| format!("--base-url: {e}"))?;
        let host = url.host_str().unwrap_or_default();
        let local = matches!(host, "127.0.0.1" | "localhost" | "[::1]");
        if !local && !self.allow_remote && !self.dry_run {
            return Err(format!("адреса {host} не локальна; додайте --allow-remote, якщо це стейджинг"));
        }
        Ok(())
    }
}

/// Перший ключ з GATEWAY_API_KEYS. Спочатку змінна середовища, потім .env.
pub fn read_api_key(env_file: &Path) -> Result<String, String> {
    if let Ok(k) = std::env::var("GATEWAY_API_KEY") {
        if !k.trim().is_empty() {
            return Ok(k.trim().to_string());
        }
    }
    let text = std::fs::read_to_string(env_file)
        .map_err(|e| format!("не вдалося прочитати {}: {e}", env_file.display()))?;
    parse_first_key(&text).ok_or_else(|| "GATEWAY_API_KEYS не знайдено або порожній у .env".to_string())
}

fn parse_first_key(text: &str) -> Option<String> {
    let line = text.lines().map(str::trim).find(|l| l.starts_with("GATEWAY_API_KEYS="))?;
    let value = line.trim_start_matches("GATEWAY_API_KEYS=");
    value
        .split(',')
        .map(|s| s.trim().trim_matches(|c| c == '"' || c == '\'').trim())
        .find(|s| !s.is_empty())
        .map(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base() -> Args {
        Args::parse_from(["fp-simulator"])
    }

    #[test]
    fn parses_first_key_from_env_text() {
        let env = "OTHER=1\nGATEWAY_API_KEYS=\"k1, k2\"\n";
        assert_eq!(parse_first_key(env).as_deref(), Some("k1"));
        assert_eq!(parse_first_key("GATEWAY_API_KEYS=\n"), None);
        assert_eq!(parse_first_key("NOTHING=1"), None);
    }

    #[test]
    fn defaults_match_spec() {
        let a = base();
        assert_eq!((a.clients, a.rate_min, a.rate_max), (500, 20, 25));
        assert!(a.validate().is_ok());
    }

    #[test]
    fn refuses_remote_host_without_flag() {
        let mut a = base();
        a.base_url = "https://staging.example.com".into();
        assert!(a.validate().is_err());
        a.allow_remote = true;
        assert!(a.validate().is_ok());
    }

    #[test]
    fn rejects_bad_rate_band() {
        let mut a = base();
        a.rate_min = 30;
        a.rate_max = 25;
        assert!(a.validate().is_err());
    }
}
