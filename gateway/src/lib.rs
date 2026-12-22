//! gateway: REST-шлюз (P-01). Бібліотека, щоб інтеграційні тести піднімали той самий роутер, що й бінарник.

pub mod config;
pub mod health;
pub mod error;
pub mod guard;
pub mod pii;
pub mod ratelimit;
pub mod routes;
pub mod upstream;
