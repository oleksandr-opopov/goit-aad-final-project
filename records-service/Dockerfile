# records-service (Rust, Q-10). Контекст — корінь: спільний shared/ потрібен як path-залежність fp-shared.
# Збірка і запуск на rust:1.100-slim (той самий glibc, див. gateway/Dockerfile).
FROM rust:1.100-slim AS build
WORKDIR /build
COPY shared ./shared
COPY records-service ./records-service
WORKDIR /build/records-service
RUN cargo build --release --locked --bin records-service

FROM rust:1.100-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --uid 10001 --no-create-home --shell /usr/sbin/nologin app
COPY --from=build /build/records-service/target/release/records-service /usr/local/bin/records-service

USER 10001
EXPOSE 8500
ENTRYPOINT ["/usr/local/bin/records-service"]
