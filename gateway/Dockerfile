# gateway: REST-шлюз (K-01, Rust, Q-10). Збірка і запуск на rust:1.100-slim: runtime має той самий glibc, що й бінарник.
# Відхилення від TZ §4 (debian:bookworm-slim): бінарник, зібраний на trixie, не запускається на bookworm (GLIBC_2.38).
# Перехід на slim-runtime — після того, як базовий образ буде завантажено з дозволу (CONTAINERS §4).
FROM rust:1.100-slim AS build
WORKDIR /src
COPY gateway/Cargo.toml gateway/Cargo.lock ./
COPY gateway/src ./src
RUN cargo build --release --locked --bin gateway

FROM rust:1.100-slim
# Рантайм без curl: healthcheck вбудований (`gateway --healthcheck`), див. CONTAINERS §17.
# Інструменти збірки (gcc/cpp/binutils) тут навмисно НЕ видаляються: широкі шаблони purge ламають essential-бібліотеки
# (перевірено збіркою: gcc-14-base тягне libgcc-s1 і libstdc++6). Справжнє рішення — slim-runtime (debian:trixie-slim)
# після дозволу на завантаження образу.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && apt-get purge -y --auto-remove curl \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --uid 10001 --no-create-home --shell /usr/sbin/nologin app
COPY --from=build /src/target/release/gateway /usr/local/bin/gateway

USER 10001
EXPOSE 8000
ENTRYPOINT ["/usr/local/bin/gateway"]
