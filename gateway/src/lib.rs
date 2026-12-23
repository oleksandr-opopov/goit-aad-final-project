//! gateway: REST-шлюз (P-01). Бібліотека, щоб інтеграційні тести піднімали той самий роутер, що й бінарник.

pub mod admin;
pub mod config;
pub mod health;
pub mod monitor;
pub mod error;
pub mod guard;
pub mod pii;
pub mod ratelimit;
pub mod routes;
pub mod upstream;
