#!/usr/bin/env python3
"""Перевірка здоров'я стеку fp-travel ззовні контейнерів (MON-01, див. docs/MONITORING.md).

Що перевіряється:
  1. Стан контейнерів Docker: running і healthcheck (healthy / unhealthy / немає healthcheck).
  2. Внутрішні endpoints: /healthz кожного HTTP-сервісу, NATS monitor (:8222), heartbeat ChromaDB.
     Виконуються всередині мережі fp-travel_internal в одноразовому контейнері з образу проєкту,
     тому порти сервісів на хості не відкриваються.
  3. Публічний endpoint gateway: http://127.0.0.1:8000/healthz (з хоста).
  4. PostgreSQL: pg_isready у records-db.
  5. Наскрізна перевірка (лише з --smoke): SC-01 через gateway. Викликає LLM, тому вимкнена за замовчуванням.

Результат: JSON у stdout, файли logs/health/<UTC-мітка>.json і logs/health/latest.json.
Коди виходу: 0 — усе справно; 1 — є збій некритичного компонента; 2 — збій критичного шляху.
Опційно: якщо задано ALERT_WEBHOOK_URL, при збої надсилається POST з коротким JSON-звітом
(без секретів). Без змінної алерти нікуди не надсилаються.

Використання:
  scripts/healthcheck.py            # звичайна перевірка
  scripts/healthcheck.py --smoke    # + наскрізний запит через gateway (LLM)
  scripts/healthcheck.py --json     # лише JSON у stdout
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PROJECT = os.getenv("COMPOSE_PROJECT", "fp-travel")
NETWORK = f"{PROJECT}_internal"
PROBE_IMAGE = os.getenv("PROBE_IMAGE", "fp-mcp-travel:dev")  # має python; вже зібраний для проєкту
GATEWAY_URL = "http://127.0.0.1:8000"
RECORDS_DB_CONTAINER = f"{PROJECT}-records-db-1"

# Внутрішні адреси (імена сервісів у мережі compose).
INTERNAL_TARGETS = {
    "orchestrator": "http://orchestrator:8100/healthz",
    "crew-agents": "http://crew-agents:8300/healthz",
    "mcp-travel": "http://mcp-travel:8200/healthz",
    "partner-mock": "http://partner-mock:8400/healthz",
    "records-service": "http://records-service:8500/healthz",
    "feedback-service": "http://feedback-service:8600/healthz",
    "gateway-internal": "http://gateway:8000/healthz",
    "nats": "http://nats:8222/healthz",
    "chroma-db": "http://chroma-db:8000/api/v2/heartbeat",
}

# Контейнери проєкту та їх роль у перевірці. "critical" — збій робить код виходу 2.
CONTAINERS = {
    f"{PROJECT}-gateway-1": {"critical": True},
    f"{PROJECT}-orchestrator-1": {"critical": True},
    f"{PROJECT}-mcp-travel-1": {"critical": True},
    f"{PROJECT}-crew-agents-1": {"critical": False},
    f"{PROJECT}-records-db-1": {"critical": True},
    f"{PROJECT}-nats-1": {"critical": True},
    f"{PROJECT}-chroma-db-1": {"critical": True},
    f"{PROJECT}-feedback-service-1": {"critical": False},
    f"{PROJECT}-records-service-1": {"critical": False},
    f"{PROJECT}-partner-mock-1": {"critical": False},
}

# Той самий код, що виконується в контейнері з мережею internal; вхід через stdin.
PROBE = r'''
import json, urllib.request
import sys
TARGETS = json.loads(sys.stdin.read())
out = {}
for name, url in TARGETS.items():
    try:
        with urllib.request.urlopen(url, timeout=5) as r:
            out[name] = {"ok": r.status == 200, "http": r.status}
    except Exception as exc:
        out[name] = {"ok": False, "error": type(exc).__name__}
print(json.dumps(out))
'''


def now_utc() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")


def run(cmd: list[str], stdin: str | None = None, timeout: int = 120) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, input=stdin, capture_output=True, text=True, timeout=timeout)


def env_value(key: str) -> str:
    """Читає значення з .env без виведення в лог. Повертає "" якщо немає."""
    path = ROOT / ".env"
    if not path.exists():
        return ""
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.startswith(f"{key}="):
            return line.split("=", 1)[1].strip()
    return ""


def check_containers() -> list[dict]:
    results = []
    for name, meta in CONTAINERS.items():
        res = run(["docker", "inspect", "-f",
                   "{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}|{{.RestartCount}}",
                   name])
        if res.returncode != 0:
            results.append({"name": name, "kind": "container", "critical": meta["critical"],
                            "ok": False, "detail": "контейнер не знайдено"})
            continue
        state, health, restarts = res.stdout.strip().split("|")
        ok = state == "running" and health in ("healthy", "none")
        results.append({"name": name, "kind": "container", "critical": meta["critical"], "ok": ok,
                        "detail": f"state={state}, health={health}, restarts={restarts}"})
    return results


def check_internal() -> list[dict]:
    payload = json.dumps(INTERNAL_TARGETS)  # список адрес подається через stdin; код probe — через -c
    res = run(["docker", "run", "--rm", "-i", "--network", NETWORK, "--entrypoint", "python",
               PROBE_IMAGE, "-c", PROBE], stdin=payload, timeout=180)
    if res.returncode != 0:
        return [{"name": "internal-probe", "kind": "probe", "critical": True, "ok": False,
                 "detail": (res.stderr or res.stdout).strip()[-200:]}]
    data = json.loads(res.stdout.strip().splitlines()[-1])
    crit = {"orchestrator", "mcp-travel", "nats", "chroma-db", "gateway-internal"}
    return [{"name": n, "kind": "endpoint", "critical": n in crit, "ok": v["ok"],
             "detail": f"http={v.get('http', '-')}" if v["ok"] else f"error={v.get('error', '-')}"}
            for n, v in data.items()]


def check_public() -> dict:
    try:
        with urllib.request.urlopen(f"{GATEWAY_URL}/healthz", timeout=5) as r:
            return {"name": "gateway-public", "kind": "endpoint", "critical": True,
                    "ok": r.status == 200, "detail": f"http={r.status}"}
    except (urllib.error.URLError, OSError) as exc:
        return {"name": "gateway-public", "kind": "endpoint", "critical": True, "ok": False,
                "detail": f"error={type(exc).__name__}"}


def check_postgres() -> dict:
    res = run(["docker", "exec", RECORDS_DB_CONTAINER, "sh", "-c",
               'pg_isready -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'])
    return {"name": "postgres", "kind": "database", "critical": True, "ok": res.returncode == 0,
            "detail": res.stdout.strip() or "немає відповіді"}


def check_smoke() -> dict:
    key = env_value("GATEWAY_API_KEYS").split(",")[0].strip()
    if not key:
        return {"name": "smoke-sc01", "kind": "e2e", "critical": True, "ok": False,
                "detail": "GATEWAY_API_KEYS не задано в .env"}
    session = f"hc-{int(dt.datetime.now().timestamp())}"
    body = json.dumps({"message": "Яка погода в Парижі на 2 дні?"}).encode()
    req = urllib.request.Request(f"{GATEWAY_URL}/v1/sessions/{session}/messages", data=body, method="POST",
                                 headers={"X-API-Key": key, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=150) as r:
            data = json.loads(r.read())
    except (urllib.error.URLError, OSError, ValueError) as exc:
        return {"name": "smoke-sc01", "kind": "e2e", "critical": True, "ok": False,
                "detail": f"error={type(exc).__name__}"}
    ok = data.get("status") == "completed" and "get_weather" in data.get("tools_called", [])
    return {"name": "smoke-sc01", "kind": "e2e", "critical": True, "ok": ok,
            "detail": f"status={data.get('status')}, tools={data.get('tools_called')}, "
                      f"latency_ms={data.get('latency_ms')}"}


def overall(checks: list[dict]) -> tuple[str, int]:
    if any(not c["ok"] and c["critical"] for c in checks):
        return "critical", 2
    if any(not c["ok"] for c in checks):
        return "degraded", 1
    return "ok", 0


def send_alert(report: dict) -> str:
    url = os.getenv("ALERT_WEBHOOK_URL", "").strip() or env_value("ALERT_WEBHOOK_URL")
    if not url:
        return "not_configured"
    summary = {"project": PROJECT, "status": report["status"], "checked_at": report["checked_at"],
               "failed": [c["name"] for c in report["checks"] if not c["ok"]]}
    req = urllib.request.Request(url, data=json.dumps(summary).encode(), method="POST",
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return f"sent http={r.status}"
    except (urllib.error.URLError, OSError) as exc:
        return f"failed {type(exc).__name__}"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--smoke", action="store_true", help="додати наскрізний запит через gateway (LLM)")
    ap.add_argument("--json", action="store_true", help="вивести лише JSON")
    args = ap.parse_args()

    checks: list[dict] = []
    checks += check_containers()
    checks += check_internal()
    checks.append(check_public())
    checks.append(check_postgres())
    if args.smoke:
        checks.append(check_smoke())

    status, code = overall(checks)
    report = {"project": PROJECT, "checked_at": now_utc(), "status": status, "exit_code": code,
              "checks": checks}

    out_dir = ROOT / "logs" / "health"
    out_dir.mkdir(parents=True, exist_ok=True)
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    text = json.dumps(report, ensure_ascii=False, indent=2)
    (out_dir / f"{stamp}.json").write_text(text, encoding="utf-8")
    (out_dir / "latest.json").write_text(text, encoding="utf-8")

    if code != 0:
        report["alert"] = send_alert(report)
        (out_dir / "latest.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    if args.json:
        print(json.dumps(report, ensure_ascii=False))
    else:
        print(f"status: {status} (exit {code}), checked {report['checked_at']}")
        for c in checks:
            mark = "OK  " if c["ok"] else "FAIL"
            crit = "critical" if c["critical"] else "optional"
            print(f"  {mark} {c['name']:<18} {c['kind']:<10} {crit:<9} {c['detail']}")
        if "alert" in report:
            print(f"alert webhook: {report['alert']}")
    return code


if __name__ == "__main__":
    sys.exit(main())
