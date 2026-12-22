//! Bearer SERVICE_TOKEN (TB-2): сталий у часі порівняння; порожній токен завжди відхиляється.

use subtle::ConstantTimeEq;

pub fn bearer_ok(authorization: Option<&str>, expected: &str) -> bool {
    if expected.is_empty() {
        return false;
    }
    let token = authorization.and_then(|h| h.strip_prefix("Bearer ")).unwrap_or("");
    bool::from(token.as_bytes().ct_eq(expected.as_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checks_bearer_and_rejects_empty_expected() {
        assert!(bearer_ok(Some("Bearer tok"), "tok"));
        assert!(!bearer_ok(Some("Bearer nope"), "tok"));
        assert!(!bearer_ok(Some("tok"), "tok"), "без префікса Bearer");
        assert!(!bearer_ok(None, "tok"));
        assert!(!bearer_ok(Some("Bearer "), ""), "порожній expected відхиляємо");
    }
}
