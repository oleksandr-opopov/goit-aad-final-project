//! Маскування PII перед записом у БД (SEC-02, NFR-05). Правила ті самі, що в guardrails.py (mask_pii).
//! Regex crate не підтримує lookbehind/lookahead, тому межі збігів перевіряються вручну по сусідніх символах.

use std::sync::LazyLock;

use regex::Regex;
use serde_json::Value;

static EMAIL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+").unwrap());
static IBAN_UA: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"UA\d{27}").unwrap());
static CARD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\d(?:[ -]?\d){15}").unwrap());
static PHONE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\+380\d{9}|0\d{9}").unwrap());
static IPN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\d{10}").unwrap());
static PASSPORT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[A-ZА-ЯІЇЄҐ]{2}\d{6}").unwrap());

/// Ключі, які є ідентифікаторами, а не PII (Q-31): у `mask_json` їх значення не змінюються.
const ID_KEYS: &[&str] = &["session_id", "thread_id", "request_id", "booking_id", "feedback_id", "provider_event_id"];

fn no_bound(_: char) -> bool {
    false
}
fn digit(c: char) -> bool {
    c.is_ascii_digit()
}
fn word_or_dash(c: char) -> bool {
    c.is_alphanumeric() || c == '_' || c == '-'
}
fn upper_or_alnum_ascii(c: char) -> bool {
    c.is_ascii_uppercase() || c.is_ascii_digit()
}
fn upper_cyr(c: char) -> bool {
    matches!(c, 'A'..='Z' | 'А'..='Я' | 'І' | 'Ї' | 'Є' | 'Ґ')
}
fn any(_: &str) -> bool {
    true
}

fn luhn_ok(s: &str) -> bool {
    let digits: Vec<u32> = s.chars().filter_map(|c| c.to_digit(10)).collect();
    let total: u32 = digits.iter().rev().enumerate().map(|(i, &d)| {
        if i % 2 == 1 { let x = d * 2; if x > 9 { x - 9 } else { x } } else { d }
    }).sum();
    total % 10 == 0
}

/// Контрольна сума РНОКПП (ІПН). rem_euclid — як % у Python для від'ємних зважених сум.
fn ipn_ok(s: &str) -> bool {
    const WEIGHTS: [i64; 9] = [-1, 5, 7, 9, 4, 6, 10, 5, 7];
    let digits: Vec<i64> = s.chars().filter_map(|c| c.to_digit(10).map(i64::from)).collect();
    if digits.len() != 10 {
        return false;
    }
    let sum: i64 = digits.iter().zip(WEIGHTS.iter()).map(|(d, w)| d * w).sum();
    (sum.rem_euclid(11) % 10) == digits[9]
}

/// Замінює збіги `re`, якщо символ перед і після збігу не належить до заборонених класів і `valid` згодна.
fn apply(text: &str, re: &Regex, kind: &'static str, before: fn(char) -> bool, after: fn(char) -> bool,
         valid: fn(&str) -> bool, found: &mut Vec<&'static str>) -> String {
    let mut out = String::with_capacity(text.len());
    let mut last = 0;
    for m in re.find_iter(text) {
        let (s, e) = (m.start(), m.end());
        let prev_ok = text[..s].chars().next_back().is_none_or(|c| !before(c));
        let next_ok = text[e..].chars().next().is_none_or(|c| !after(c));
        if prev_ok && next_ok && valid(m.as_str()) {
            out.push_str(&text[last..s]);
            out.push_str(&format!("[{kind}_REDACTED]"));
            found.push(kind);
            last = e;
        }
    }
    out.push_str(&text[last..]);
    out
}

/// Маскує PII у тексті. Повертає (текст, знайдені типи) — той самий порядок правил, що в guardrails.py.
pub fn mask_text(text: &str) -> (String, Vec<&'static str>) {
    let mut found = Vec::new();
    let t = apply(text, &EMAIL, "EMAIL", no_bound, no_bound, any, &mut found);
    let t = apply(&t, &IBAN_UA, "IBAN_UA", upper_or_alnum_ascii, digit, any, &mut found);
    let t = apply(&t, &CARD, "CARD", digit, digit, luhn_ok, &mut found);
    let t = apply(&t, &PHONE, "PHONE", digit, digit, any, &mut found);
    let t = apply(&t, &IPN, "IPN", word_or_dash, word_or_dash, ipn_ok, &mut found);
    let t = apply(&t, &PASSPORT, "PASSPORT", upper_cyr, digit, any, &mut found);
    (t, found)
}

/// Рекурсивно маскує рядкові значення JSON (для тіла відповіді партнера у verification_events.details).
pub fn mask_json(value: &mut Value) {
    match value {
        Value::String(s) => *s = mask_text(s).0,
        Value::Array(items) => items.iter_mut().for_each(mask_json),
        Value::Object(map) => {
            for (k, v) in map.iter_mut() {
                if !ID_KEYS.contains(&k.as_str()) {
                    mask_json(v);
                }
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn email_and_phone_masked() {
        let (t, found) = mask_text("пишіть на user.name+tag@example.co.uk або +380671234567");
        assert!(!t.contains('@') && !t.contains("671234567"));
        assert_eq!(found, vec!["EMAIL", "PHONE"]);
    }

    #[test]
    fn card_masked_only_with_valid_luhn() {
        assert_eq!(mask_text("картка 4111 1111 1111 1111").1, vec!["CARD"]);
        assert!(mask_text("номер 4111 1111 1111 1112").1.is_empty());
    }

    #[test]
    fn ipn_with_valid_checksum_masked() {
        let (t, found) = mask_text("ІПН 1234567899");
        assert_eq!(found, vec!["IPN"]);
        assert_eq!(t, "ІПН [IPN_REDACTED]");
    }

    #[test]
    fn identifier_with_hyphen_not_masked() {
        // Q-31: 10 цифр у складі ідентифікатора не є РНОКПП
        assert_eq!(mask_text("fault-1797945404"), ("fault-1797945404".to_string(), vec![]));
    }

    #[test]
    fn passport_and_iban_masked() {
        assert_eq!(mask_text("паспорт АА123456").1, vec!["PASSPORT"]);
        assert_eq!(mask_text(&format!("рахунок UA{}", "1".repeat(27))).1, vec!["IBAN_UA"]);
    }

    #[test]
    fn json_masks_values_but_not_id_keys() {
        let mut v = serde_json::json!({"booking_id": "1234567899", "details": {"contact": "a@b.co"}, "n": 3});
        mask_json(&mut v);
        assert_eq!(v["booking_id"], "1234567899");
        assert_eq!(v["details"]["contact"], "[EMAIL_REDACTED]");
        assert_eq!(v["n"], 3);
    }
}
