//! Конверт події. Дедуплікація споживачів іде за `event_id` (TZ §8).

use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Envelope {
    pub event_id: Uuid,
    #[serde(rename = "type")]
    pub event_type: String,
    pub produced_at: String,
    pub data: Value,
}

impl Envelope {
    pub fn new(event_type: &str, data: Value) -> Self {
        Self {
            event_id: Uuid::new_v4(),
            event_type: event_type.to_string(),
            produced_at: chrono::Utc::now().to_rfc3339(),
            data,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_keeps_event_id_and_type() {
        let e = Envelope::new("booking.confirmed", serde_json::json!({"booking_id": "BK-1"}));
        let back: Envelope = serde_json::from_slice(&serde_json::to_vec(&e).unwrap()).unwrap();
        assert_eq!(back, e);
        assert_eq!(back.event_type, "booking.confirmed");
    }
}
