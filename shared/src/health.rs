//! Вбудований healthcheck (`<service> --healthcheck`): образ без curl (Chainguard glibc-dynamic, Q-25).

use std::{
    io::{Read, Write},
    net::{TcpStream, ToSocketAddrs},
    time::Duration,
};

/// Перевіряє `GET /healthz` на `addr` (host:port). Повертає true лише за відповіддю 200.
pub fn probe_healthz(addr: &str) -> bool {
    let Some(sock) = addr.to_socket_addrs().ok().and_then(|mut it| it.next()) else {
        return false;
    };
    let Ok(mut stream) = TcpStream::connect_timeout(&sock, Duration::from_secs(3)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(3)));
    if stream.write_all(b"GET /healthz HTTP/1.0\r\nHost: localhost\r\n\r\n").is_err() {
        return false;
    }
    let mut head = [0u8; 64];
    let n = stream.read(&mut head).unwrap_or(0);
    let text = String::from_utf8_lossy(&head[..n]);
    text.starts_with("HTTP/1.1 200") || text.starts_with("HTTP/1.0 200")
}

/// Для `<bin> --healthcheck`: перевіряє порт із `BIND` (за замовчуванням `default_bind`). Повертає код виходу.
pub fn healthcheck_exit_code(default_bind: &str) -> i32 {
    let bind = std::env::var("BIND").unwrap_or_else(|_| default_bind.to_string());
    let port = bind.rsplit(':').next().unwrap_or("0");
    if probe_healthz(&format!("127.0.0.1:{port}")) { 0 } else { 1 }
}

#[cfg(test)]
mod tests {
    use super::probe_healthz;
    use std::{io::Write, net::TcpListener, thread};

    #[test]
    fn probe_is_true_only_for_200() {
        let ok = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = ok.local_addr().unwrap().to_string();
        thread::spawn(move || {
            if let Ok((mut s, _)) = ok.accept() {
                let _ = s.write_all(b"HTTP/1.1 200 OK\r\ncontent-length: 0\r\n\r\n");
            }
        });
        assert!(probe_healthz(&addr));

        let bad = TcpListener::bind("127.0.0.1:0").unwrap();
        let bad_addr = bad.local_addr().unwrap().to_string();
        thread::spawn(move || {
            if let Ok((mut s, _)) = bad.accept() {
                let _ = s.write_all(b"HTTP/1.1 503 Service Unavailable\r\n\r\n");
            }
        });
        assert!(!probe_healthz(&bad_addr));
    }
}
