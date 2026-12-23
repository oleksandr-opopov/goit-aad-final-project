//! Споживачі NATS JetStream (TZ §8): at-least-once, explicit ack, дедуплікація за event_id,
//! після MAX_DELIVER спроб повідомлення переходить у `<subject>.dead`.

use std::{error::Error, time::Duration};

use async_nats::jetstream::{self, AckKind, consumer::{AckPolicy, pull}};
use futures::StreamExt;
use fp_shared::{bus::{self, BusResult, MAX_DELIVER}, envelope::Envelope};
use sqlx::PgPool;

type ApplyResult = Result<(), Box<dyn Error + Send + Sync>>;

/// Фоновий цикл споживача одного потоку. Повертається лише при збої самого consumer.
pub async fn run(js: jetstream::Context, pool: PgPool, stream: &'static str, subjects: &'static [&'static str],
                 durable: &'static str) -> BusResult<()> {
    let s = js.get_stream(stream).await?;
    let consumer = s
        .get_or_create_consumer(durable, pull::Config {
            durable_name: Some(durable.to_string()),
            filter_subjects: subjects.iter().map(|x| x.to_string()).collect(),
            ack_policy: AckPolicy::Explicit,
            max_deliver: MAX_DELIVER,
            ack_wait: Duration::from_secs(30),
            ..Default::default()
        })
        .await?;
    let mut messages = consumer.messages().await?;
    while let Some(next) = messages.next().await {
        match next {
            Ok(msg) => handle(&js, &pool, msg).await,
            Err(e) => tracing::warn!(error = %e, stream, "помилка отримання повідомлення"),
        }
    }
    Ok(())
}

async fn handle(js: &jetstream::Context, pool: &PgPool, msg: jetstream::Message) {
    let delivered = msg.info().map(|i| i.delivered).unwrap_or(1);
    let subject = msg.subject.to_string();
    let env: Envelope = match serde_json::from_slice(&msg.payload) {
        Ok(e) => e,
        Err(e) => {
            // некоректний конверт не стане коректним від повтору: фіксуємо і підтверджуємо
            tracing::error!(subject = %subject, error = %e, "некоректний конверт, відкинуто");
            let _ = msg.ack().await;
            return;
        }
    };
    match apply(pool, &subject, &env).await {
        Ok(()) => {
            let _ = msg.ack().await;
        }
        Err(e) if delivered >= MAX_DELIVER => {
            tracing::error!(subject = %subject, event_id = %env.event_id, error = %e, "вичерпано спроби, dead-letter");
            if bus::publish_dead(js, &subject, &env).await.is_ok() {
                let _ = msg.ack().await;
            } else {
                let _ = msg.ack_with(AckKind::Nak(None)).await;
            }
        }
        Err(e) => {
            tracing::warn!(subject = %subject, delivered, error = %e, "обробка не вдалася, повтор");
            let _ = msg.ack_with(AckKind::Nak(None)).await;
        }
    }
}

fn str_field<'a>(data: &'a serde_json::Value, key: &str) -> Result<&'a str, Box<dyn Error + Send + Sync>> {
    data.get(key).and_then(|v| v.as_str()).ok_or_else(|| format!("немає поля {key}").into())
}

/// Застосовує подію в одній транзакції разом із позначкою event_id. Повтор тієї самої події — no-op.
pub async fn apply(pool: &PgPool, subject: &str, env: &Envelope) -> ApplyResult {
    let mut tx = pool.begin().await?;
    let seen = sqlx::query("INSERT INTO events_seen (event_id, subject) VALUES ($1, $2) ON CONFLICT (event_id) DO NOTHING")
        .bind(env.event_id)
        .bind(subject)
        .execute(&mut *tx)
        .await?;
    if seen.rows_affected() == 0 {
        tx.commit().await?;
        return Ok(());
    }
    let d = &env.data;
    match subject {
        "booking.requested" => {
            sqlx::query(
                "INSERT INTO bookings (request_id, city, nights, total_cost_eur, status) \
                 VALUES ($1, $2, $3, $4::numeric, 'requested') ON CONFLICT (request_id) DO NOTHING",
            )
            .bind(str_field(d, "request_id")?)
            .bind(str_field(d, "city")?)
            .bind(d.get("nights").and_then(|v| v.as_i64()).ok_or("немає nights")? as i32)
            .bind(format!("{:.2}", d.get("total_cost_eur").and_then(|v| v.as_f64()).ok_or("немає total_cost_eur")?))
            .execute(&mut *tx)
            .await?;
        }
        "booking.confirmed" => {
            sqlx::query(
                "INSERT INTO bookings (request_id, booking_id, city, nights, total_cost_eur, status) \
                 VALUES ($1, $2, $3, $4, $5::numeric, 'confirmed') \
                 ON CONFLICT (request_id) DO UPDATE SET booking_id = EXCLUDED.booking_id, status = 'confirmed', updated_at = now()",
            )
            .bind(str_field(d, "request_id")?)
            .bind(str_field(d, "booking_id")?)
            .bind(str_field(d, "city")?)
            .bind(d.get("nights").and_then(|v| v.as_i64()).ok_or("немає nights")? as i32)
            .bind(format!("{:.2}", d.get("total_cost_eur").and_then(|v| v.as_f64()).ok_or("немає total_cost_eur")?))
            .execute(&mut *tx)
            .await?;
        }
        "payment.status.changed" => {
            sqlx::query("INSERT INTO payments (booking_id, provider_event_id, status, order_status) VALUES ($1, $2, $3, $4) \
                         ON CONFLICT (booking_id, provider_event_id) DO NOTHING")
                .bind(str_field(d, "booking_id")?)
                .bind(str_field(d, "provider_event_id")?)
                .bind(str_field(d, "status")?)
                .bind(d.get("order_status").and_then(|v| v.as_str()))
                .execute(&mut *tx)
                .await?;
        }
        "verification.step.completed" => {
            // NFR-05: тіло відповіді партнера може містити персональні дані; маскуємо значення до запису
            let mut details = d.get("details").cloned().unwrap_or(serde_json::json!({}));
            fp_shared::pii::mask_json(&mut details);
            sqlx::query("INSERT INTO verification_events (booking_id, step, provider_event_id, status, details) \
                         VALUES ($1, $2, $3, $4, $5) ON CONFLICT (booking_id, step, provider_event_id) DO NOTHING")
                .bind(str_field(d, "booking_id")?)
                .bind(str_field(d, "step")?)
                .bind(str_field(d, "provider_event_id")?)
                .bind(str_field(d, "status")?)
                .bind(details)
                .execute(&mut *tx)
                .await?;
        }
        "feedback.submitted" | "quality.scored" => {
            sqlx::query("INSERT INTO quality_events (event_id, event_type, feedback_id, payload) VALUES ($1, $2, $3, $4) \
                         ON CONFLICT (event_id) DO NOTHING")
                .bind(env.event_id)
                .bind(subject)
                .bind(str_field(d, "feedback_id")?)
                .bind(d)
                .execute(&mut *tx)
                .await?;
        }
        "audit.event" => {
            // Аудит: хто (клієнт, агент, погоджувач) що зробив. Деталі маскуються так само, як верифікація (NFR-05).
            let mut details = d.get("details").cloned().unwrap_or(serde_json::json!({}));
            fp_shared::pii::mask_json(&mut details);
            let ts = d.get("ts").and_then(|v| v.as_str()).unwrap_or(&env.produced_at);
            sqlx::query("INSERT INTO audit_events (event_id, ts, actor_type, actor_id, session_id, client_id, action, booking_id, details) \
                         VALUES ($1, $2::timestamptz, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (event_id) DO NOTHING")
                .bind(env.event_id)
                .bind(ts)
                .bind(str_field(d, "actor_type")?)
                .bind(str_field(d, "actor_id")?)
                .bind(d.get("session_id").and_then(|v| v.as_str()))
                .bind(d.get("client_id").and_then(|v| v.as_str()))
                .bind(str_field(d, "action")?)
                .bind(d.get("booking_id").and_then(|v| v.as_str()))
                .bind(details)
                .execute(&mut *tx)
                .await?;
        }
        other => return Err(format!("невідомий subject {other}").into()),
    }
    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::str_field;

    #[test]
    fn str_field_returns_value_and_names_missing_key() {
        let d = serde_json::json!({"city": "Paris"});
        assert_eq!(str_field(&d, "city").unwrap(), "Paris");
        let err = str_field(&d, "booking_id").unwrap_err().to_string();
        assert!(err.contains("booking_id"), "помилка має називати поле: {err}");
    }

    #[test]
    fn str_field_rejects_non_string_value() {
        let d = serde_json::json!({"nights": 2});
        assert!(str_field(&d, "nights").is_err());
    }
}
