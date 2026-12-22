//! Спільне для Rust-сервісів W5b: конверт подій (TZ §8), шина NATS JetStream, перевірка Bearer (TB-2).

pub mod auth;
pub mod bus;
pub mod envelope;
pub mod health;
pub mod pii;

pub use async_nats;
