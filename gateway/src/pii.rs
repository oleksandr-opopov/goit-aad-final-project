//! Output guard (SEC-02): маскування PII. Порт `guardrails.mask_pii` / `mask_value`.

use fancy_regex::Regex;
use serde_json::Value;
use std::sync::LazyLock;

static EMAIL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+").unwrap());
static IBAN_UA: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?<![A-Z0-9])UA\d{27}(?!\d)").unwrap());
static CARD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?<!\d)(?:\d[ -]?){15}\d(?!\d)").unwrap());
static PHONE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?<!\d)(?:\+380\d{9}|0\d{9})(?!\d)").unwrap());
static IPN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?<!\d)\d{10}(?!\d)").unwrap());
static PASSPORT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?<![A-ZА-ЯІЇЄҐ])[A-ZА-ЯІЇЄҐ]{2}\d{6}(?!\d)").unwrap());

fn luhn_ok(digits: &str) -> bool {
    let mut total = 0u32;
    for (i, ch) in digits.chars().rev().enumerate() {
        let mut d = ch.to_digit(10).unwrap_or(0);
        if i % 2 == 1 {
            d *= 2;
            if d > 9 {
                d -= 9;
            }
        }
        total += d;
    }
    total % 10 == 0
}

fn ipn_ok(digits: &str) -> bool {
    const WEIGHTS: [i32; 9] = [-1, 5, 7, 9, 4, 6, 10, 5, 7];
    let d: Vec<i32> = digits.chars().map(|c| c.to_digit(10).unwrap_or(0) as i32).collect();
    if d.len() != 10 {
        return false;
    }
    let sum: i32 = d.iter().zip(WEIGHTS.iter()).map(|(x, w)| x * w).sum();
    (sum.rem_euclid(11) % 10) == d[9]
}

/// Замінює збіги `re` на `[KIND_REDACTED]`, якщо `valid` підтверджує збіг. Non-overlapping, як `re.sub`.
fn sub(re: &Regex, kind: &'static str, text: &str, found: &mut Vec<&'static str>, valid: impl Fn(&str) -> bool) -> String {
    let mut out = String::with_capacity(text.len());
    let mut last = 0;
    for m in re.find_iter(text).flatten() {
        if !valid(m.as_str()) {
            continue;
        }
        out.push_str(&text[last..m.start()]);
        out.push_str(&format!("[{kind}_REDACTED]"));
        found.push(kind);
        last = m.end();
    }
    out.push_str(&text[last..]);
    out
}

fn digits_only(s: &str) -> String {
    s.chars().filter(|c| c.is_ascii_digit()).collect()
}

/// Повертає (текст без PII, знайдені типи) у тому самому порядку, що й Python-версія.
pub fn mask_pii(text: &str) -> (String, Vec<&'static str>) {
    let mut found = Vec::new();
    let t = sub(&EMAIL, "EMAIL", text, &mut found, |_| true);
    let t = sub(&IBAN_UA, "IBAN_UA", &t, &mut found, |_| true);
    let t = sub(&CARD, "CARD", &t, &mut found, |m| luhn_ok(&digits_only(m)));
    let t = sub(&PHONE, "PHONE", &t, &mut found, |_| true);
    let t = sub(&IPN, "IPN", &t, &mut found, ipn_ok);
    let t = sub(&PASSPORT, "PASSPORT", &t, &mut found, |_| true);
    (t, found)
}

/// Рекурсивно маскує всі рядки у JSON (для відповіді клієнту).
pub fn mask_json(value: &mut Value, found: &mut Vec<&'static str>) {
    match value {
        Value::String(s) => {
            let (masked, kinds) = mask_pii(s);
            *s = masked;
            found.extend(kinds);
        }
        Value::Array(items) => items.iter_mut().for_each(|v| mask_json(v, found)),
        Value::Object(map) => map.values_mut().for_each(|v| mask_json(v, found)),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_email_card_phone_and_keeps_order() {
        let (out, kinds) = mask_pii("пошта ivan@example.com, картка 4111 1111 1111 1111, тел +380671234567");
        assert!(!out.contains("ivan@example.com") && !out.contains("4111"));
        assert_eq!(kinds, vec!["EMAIL", "CARD", "PHONE"]);
    }

    #[test]
    fn card_without_luhn_is_kept() {
        let (out, kinds) = mask_pii("номер 1234 5678 9012 3456");
        assert_eq!(out, "номер 1234 5678 9012 3456");
        assert!(kinds.is_empty());
    }

    #[test]
    fn mask_json_recurses() {
        let mut v = serde_json::json!({"answer": "x@y.io", "args": {"note": ["тел 0671234567"]}});
        let mut found = Vec::new();
        mask_json(&mut v, &mut found);
        assert_eq!(v["answer"], "[EMAIL_REDACTED]");
        assert_eq!(found, vec!["EMAIL", "PHONE"]);
    }
}
