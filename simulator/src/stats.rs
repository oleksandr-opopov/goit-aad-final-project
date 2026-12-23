//! Агрегована статистика з потоку подій: онлайн, темп за хвилину, статуси, затримки, унікальність.

use crate::events::Event;
use std::collections::{HashMap, HashSet, VecDeque};
use std::time::Instant;

const LATENCY_WINDOW: usize = 500;

pub struct Stats {
    started: Instant,
    clients: usize,
    band: (u32, u32),
    pub ordered: u64,
    pub completed: u64,
    pub awaiting: u64,
    pub approved: u64,
    pub rejected: u64,
    pub blocked: u64,
    pub rate_limited: u64,
    pub errors: u64,
    online: HashSet<u32>,
    per_minute: HashMap<u64, u64>,
    planned_last: u64,
    latencies: VecDeque<u64>,
    fingerprints: HashSet<String>,
    duplicates: u64,
}

impl Stats {
    pub fn new(started: Instant, clients: usize, band: (u32, u32)) -> Self {
        Self {
            started,
            clients,
            band,
            ordered: 0,
            completed: 0,
            awaiting: 0,
            approved: 0,
            rejected: 0,
            blocked: 0,
            rate_limited: 0,
            errors: 0,
            online: HashSet::new(),
            per_minute: HashMap::new(),
            planned_last: 0,
            latencies: VecDeque::new(),
            fingerprints: HashSet::new(),
            duplicates: 0,
        }
    }

    pub fn update(&mut self, ev: &Event) {
        match ev.kind {
            "client_online" => {
                if let Some(c) = ev.client {
                    self.online.insert(c);
                }
            }
            "client_offline" => {
                if let Some(c) = ev.client {
                    self.online.remove(&c);
                }
            }
            "minute_plan" => self.planned_last = ev.data["planned"].as_u64().unwrap_or(0),
            "order_sent" => {
                self.ordered += 1;
                let minute = self.started.elapsed().as_secs() / 60;
                *self.per_minute.entry(minute).or_insert(0) += 1;
                if let Some(fp) = ev.data["fingerprint"].as_str() {
                    if !self.fingerprints.insert(fp.to_string()) {
                        self.duplicates += 1;
                    }
                }
            }
            "approval_requested" => self.awaiting += 1,
            "approval_decided" => match ev.data["decision"].as_str() {
                Some("approve") => self.approved += 1,
                _ => self.rejected += 1,
            },
            "order_completed" => {
                self.completed += 1;
                if let Some(ms) = ev.data["latency_ms"].as_u64() {
                    self.latencies.push_back(ms);
                    if self.latencies.len() > LATENCY_WINDOW {
                        self.latencies.pop_front();
                    }
                }
            }
            "order_blocked" => self.blocked += 1,
            "order_rate_limited" => self.rate_limited += 1,
            "order_error" => self.errors += 1,
            _ => {}
        }
    }

    fn percentile(&self, p: f64) -> f64 {
        if self.latencies.is_empty() {
            return 0.0;
        }
        let mut v: Vec<u64> = self.latencies.iter().copied().collect();
        v.sort_unstable();
        let idx = ((v.len() - 1) as f64 * p).round() as usize;
        v[idx] as f64 / 1000.0
    }

    /// Частка унікальних сценаріїв серед усіх замовлень, у відсотках.
    pub fn uniqueness_pct(&self) -> f64 {
        if self.ordered == 0 {
            return 100.0;
        }
        100.0 * (self.ordered - self.duplicates) as f64 / self.ordered as f64
    }

    /// Рядок статистики. `final_` позначає підсумок наприкінці.
    pub fn line(&self, final_: bool) -> String {
        let el = self.started.elapsed().as_secs();
        let (h, m, s) = (el / 3600, (el % 3600) / 60, el % 60);
        let cur = el / 60;
        let last_full = if cur > 0 { self.per_minute.get(&(cur - 1)).copied().unwrap_or(0) } else { 0 };
        let label = if final_ { "підсумок" } else { "стат" };
        format!(
            "[{label} {h:02}:{m:02}:{s:02}] онлайн {}/{} · замовлень {} · хв: план {}, надіслано {} (ціль {}–{}) · завершено {} · погодж. {} (✓{} ✗{}) · блок {} · ліміт {} · помилки {} · p50 {:.1}с p95 {:.1}с · унікальних {:.1}%",
            self.online.len(),
            self.clients,
            self.ordered,
            self.planned_last,
            last_full,
            self.band.0,
            self.band.1,
            self.completed,
            self.awaiting,
            self.approved,
            self.rejected,
            self.blocked,
            self.rate_limited,
            self.errors,
            self.percentile(0.5),
            self.percentile(0.95),
            self.uniqueness_pct(),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn ev(kind: &'static str, client: Option<u32>, data: serde_json::Value) -> Event {
        Event { ts: String::new(), kind, client, seq: None, msg: String::new(), data }
    }

    #[test]
    fn counts_online_clients_and_duplicates() {
        let mut s = Stats::new(Instant::now(), 100, (20, 25));
        s.update(&ev("client_online", Some(1), json!({})));
        s.update(&ev("client_online", Some(2), json!({})));
        s.update(&ev("client_offline", Some(2), json!({})));
        assert_eq!(s.online.len(), 1);
        s.update(&ev("order_sent", Some(1), json!({"fingerprint": "a"})));
        s.update(&ev("order_sent", Some(1), json!({"fingerprint": "a"})));
        assert_eq!(s.ordered, 2);
        assert!((s.uniqueness_pct() - 50.0).abs() < 1e-9);
    }

    #[test]
    fn percentiles_from_latencies() {
        let mut s = Stats::new(Instant::now(), 1, (1, 1));
        for ms in [1000u64, 2000, 3000, 4000, 5000] {
            s.update(&ev("order_completed", Some(1), json!({"latency_ms": ms})));
        }
        assert!((s.percentile(0.5) - 3.0).abs() < 1e-9);
        assert!((s.percentile(0.95) - 5.0).abs() < 1e-9);
    }
}
