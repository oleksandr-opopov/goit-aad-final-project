//! Події симулятора. Кожна дія клієнта, агента-погоджувача і планувальника — одна подія.

use serde::Serialize;
use serde_json::Value;
use tokio::sync::mpsc::UnboundedSender;

pub type Tx = UnboundedSender<Event>;

#[derive(Debug, Clone, Serialize)]
pub struct Event {
    pub ts: String,
    pub kind: &'static str,
    pub client: Option<u32>,
    pub seq: Option<u64>,
    pub msg: String,
    pub data: Value,
}

pub fn emit(tx: &Tx, kind: &'static str, client: Option<u32>, seq: Option<u64>, msg: impl Into<String>, data: Value) {
    let _ = tx.send(Event {
        ts: chrono::Local::now().format("%H:%M:%S%.3f").to_string(),
        kind,
        client,
        seq,
        msg: msg.into(),
        data,
    });
}
