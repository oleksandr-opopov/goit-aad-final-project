//! NATS JetStream (TZ §8): потоки TRAVEL і QUALITY, публікація з підтвердженням, dead-letter `<subject>.dead`.

use async_nats::jetstream::{self, stream};

use crate::envelope::Envelope;

pub type BusError = Box<dyn std::error::Error + Send + Sync>;
pub type BusResult<T> = Result<T, BusError>;

pub const TRAVEL: &str = "TRAVEL";
pub const QUALITY: &str = "QUALITY";
pub const TRAVEL_SUBJECTS: [&str; 4] = [
    "booking.requested",
    "booking.confirmed",
    "payment.status.changed",
    "verification.step.completed",
];
pub const QUALITY_SUBJECTS: [&str; 2] = ["feedback.submitted", "quality.scored"];
/// Аудит дій клієнтів, агентів і погоджувачів (окремий потік, щоб не міняти TRAVEL).
pub const AUDIT: &str = "AUDIT";
pub const AUDIT_SUBJECTS: [&str; 1] = ["audit.event"];
/// Після стількох доставок повідомлення переходить у `<subject>.dead` (TZ §8).
pub const MAX_DELIVER: i64 = 5;

pub async fn connect(url: &str) -> BusResult<jetstream::Context> {
    let client = async_nats::connect(url).await?;
    Ok(jetstream::new(client))
}

/// Створює (або знаходить) обидва потоки. Конфіг однаковий у всіх сервісах, тож повторний виклик безпечний.
pub async fn ensure_streams(js: &jetstream::Context) -> BusResult<()> {
    for (name, subjects) in [
        (TRAVEL, &TRAVEL_SUBJECTS[..]),
        (QUALITY, &QUALITY_SUBJECTS[..]),
        (AUDIT, &AUDIT_SUBJECTS[..]),
    ] {
        let mut all: Vec<String> = subjects.iter().map(|s| s.to_string()).collect();
        all.extend(subjects.iter().map(|s| format!("{s}.dead")));
        js.get_or_create_stream(stream::Config { name: name.to_string(), subjects: all, ..Default::default() })
            .await?;
    }
    Ok(())
}

/// Публікує й чекає підтвердження сервера JetStream (at-least-once).
pub async fn publish(js: &jetstream::Context, subject: &str, env: &Envelope) -> BusResult<()> {
    let payload = serde_json::to_vec(env)?;
    js.publish(subject.to_string(), payload.into()).await?.await?;
    Ok(())
}

pub async fn publish_dead(js: &jetstream::Context, subject: &str, env: &Envelope) -> BusResult<()> {
    publish(js, &format!("{subject}.dead"), env).await
}

/// Джерело публікації: у сервісах — NATS JetStream, у тестах — запис у пам'ять.
pub trait EventSink: Send + Sync {
    fn publish<'a>(
        &'a self,
        subject: &'a str,
        env: &'a Envelope,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = BusResult<()>> + Send + 'a>>;
}

pub struct NatsSink(pub jetstream::Context);

impl EventSink for NatsSink {
    fn publish<'a>(
        &'a self,
        subject: &'a str,
        env: &'a Envelope,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = BusResult<()>> + Send + 'a>> {
        Box::pin(async move { publish(&self.0, subject, env).await })
    }
}
