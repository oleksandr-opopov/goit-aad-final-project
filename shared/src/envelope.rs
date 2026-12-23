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

    /// Детермінований `event_id` (UUID v5) за типом події і бізнес-ключем.
    /// Повторна публікація тієї самої події після збою дає той самий ID, тож дедуплікація в records відсіює дубль (RES-14).
    pub fn keyed(event_type: &str, business_key: &str, data: Value) -> Self {
        let namespace = Uuid::new_v5(&Uuid::NAMESPACE_URL, b"fp-travel.events");
        Self {
            event_id: Uuid::new_v5(&namespace, format!("{event_type}:{business_key}").as_bytes()),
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
    fn keyed_event_id_is_stable_per_business_key() {
        let a = Envelope::keyed("feedback.submitted", "f-1", serde_json::json!({}));
        let b = Envelope::keyed("feedback.submitted", "f-1", serde_json::json!({}));
        let c = Envelope::keyed("quality.scored", "f-1", serde_json::json!({}));
        assert_eq!(a.event_id, b.event_id);
        assert_ne!(a.event_id, c.event_id);
    }

    #[test]
    fn roundtrip_keeps_event_id_and_type() {
        let e = Envelope::new("booking.confirmed", serde_json::json!({"booking_id": "BK-1"}));
        let back: Envelope = serde_json::from_slice(&serde_json::to_vec(&e).unwrap()).unwrap();
        assert_eq!(back, e);
        assert_eq!(back.event_type, "booking.confirmed");
    }
}
