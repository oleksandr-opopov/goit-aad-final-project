# gateway: REST-шлюз (K-01, Rust, Q-10). Збірка на rust:1.100-slim; рантайм на debian:trixie-slim (та сама версія Debian і glibc).
# Відхилення від TZ §4 (debian:bookworm-slim): бінарник, зібраний на trixie, не запускається на bookworm (GLIBC_2.38).
FROM rust:1.100-slim AS build
WORKDIR /src
COPY gateway/Cargo.toml gateway/Cargo.lock ./
COPY gateway/src ./src
RUN cargo build --release --locked --bin gateway

# Рантайм: debian:trixie-slim (той самий glibc 2.41, що й у збірки). Без компіляторів, без curl:
# healthcheck вбудований (`gateway --healthcheck`). CONTAINERS §17: скан gateway до переходу — 1046 знахідок.
FROM cgr.dev/chainguard/glibc-dynamic@sha256:8d154854285799e1f29d173513103a977f92d5445dd67477cda6d81c63f6042d
# Chainguard glibc-dynamic (digest закріплено): лише glibc, libgcc і системні CA, які читає reqwest; без shell і apt (Q-25).
COPY --from=build /src/target/release/gateway /usr/local/bin/gateway

USER 10001
EXPOSE 8000
ENTRYPOINT ["/usr/local/bin/gateway"]
