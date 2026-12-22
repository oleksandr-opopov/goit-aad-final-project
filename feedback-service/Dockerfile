# feedback-service (Rust, Q-10). Контекст — корінь: спільний shared/ потрібен як path-залежність fp-shared.
# Збірка і запуск на rust:1.100-slim (той самий glibc, див. gateway/Dockerfile).
FROM rust:1.100-slim AS build
WORKDIR /build
COPY shared ./shared
COPY feedback-service ./feedback-service
WORKDIR /build/feedback-service
RUN cargo build --release --locked --bin feedback-service

FROM cgr.dev/chainguard/glibc-dynamic@sha256:8d154854285799e1f29d173513103a977f92d5445dd67477cda6d81c63f6042d
# Chainguard glibc-dynamic (digest закріплено): без curl, shell і apt; healthcheck вбудований (--healthcheck) (Q-25).
COPY --from=build /build/feedback-service/target/release/feedback-service /usr/local/bin/feedback-service

USER 10001
EXPOSE 8600
ENTRYPOINT ["/usr/local/bin/feedback-service"]
