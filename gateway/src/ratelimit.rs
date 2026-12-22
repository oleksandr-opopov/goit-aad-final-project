//! Rate limit per session_id (SEC-05): не більше `limit` подій за `window`. Порт `guardrails.RateLimiter`.

use std::{
    collections::{HashMap, VecDeque},
    sync::Mutex,
    time::{Duration, Instant},
};

pub struct RateLimiter {
    limit: usize,
    window: Duration,
    // ponytail: один мьютекс на всі сесії; ключі не виселяються. Upgrade: шардування або TTL при великій кількості сесій
    hits: Mutex<HashMap<String, VecDeque<Instant>>>,
}

impl RateLimiter {
    pub fn new(limit: usize, window_sec: u64) -> Self {
        Self { limit, window: Duration::from_secs(window_sec), hits: Mutex::new(HashMap::new()) }
    }

    /// `Ok(())` або `Err(секунд до наступного дозволу)`.
    pub fn check(&self, key: &str, now: Instant) -> Result<(), u64> {
        let mut map = self.hits.lock().unwrap_or_else(|e| e.into_inner());
        let q = map.entry(key.to_string()).or_default();
        while let Some(&front) = q.front() {
            if now.duration_since(front) >= self.window {
                q.pop_front();
            } else {
                break;
            }
        }
        if q.len() >= self.limit {
            let oldest = q.front().copied().unwrap_or(now);
            let wait = self.window.saturating_sub(now.duration_since(oldest));
            return Err(wait.as_secs().max(1));
        }
        q.push_back(now);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_limit_then_blocks_per_session() {
        let rl = RateLimiter::new(2, 60);
        let t0 = Instant::now();
        assert!(rl.check("a", t0).is_ok());
        assert!(rl.check("a", t0).is_ok());
        assert!(rl.check("a", t0).is_err());
        assert!(rl.check("b", t0).is_ok(), "інша сесія має власний лічильник");
        assert!(rl.check("a", t0 + Duration::from_secs(61)).is_ok(), "вікно минуло");
    }
}
