import { fileURLToPath } from "node:url";
import { loadEnv, type Plugin } from "vite";

// Dev-проксі адміністративних ендпоінтів: /api/admin/* → gateway /admin/v1/*.
//   GET  — журнал аудиту, бронювання, список погоджень, ролі й користувачі консолі;
//   POST /api/admin/auth/login — вхід (email, SHA-256 пароля, SHA-256 коду другого фактора);
//   POST /api/admin/sessions/{id}/approval — рішення оператора за погодженням;
//   POST /api/admin/customers/{id}/reveal — розкриття персональних даних клієнта (пише аудит на бекенді);
//   база знань (записи): POST /api/admin/kb/articles, PUT /api/admin/kb/articles/{id},
//     POST /api/admin/kb/articles/{id}/delete, POST /api/admin/kb/articles/{id}/reindex, POST /api/admin/kb/reindex-all;
//   ролі і користувачі: POST /api/admin/console/roles, PUT /api/admin/console/roles/{id},
//     POST /api/admin/console/roles/{id}/delete, POST /api/admin/console/users/{id}/access,
//     POST /api/admin/console/users/{id}/password.
// Ключ X-Admin-Key додає сервер Vite з першого значення ADMIN_API_KEYS (кореневий .env); браузер ключа не бачить.
// Працює лише під `vite dev`. Збірка PWA цих ендпоінтів не має: без dev-сервера сторінки покажуть помилку.
// Змінні: GATEWAY_URL (за замовчуванням http://127.0.0.1:8000, порт gateway на хості).
//
// Перевірка прав і виконавця — на сервері (records, console.rs): проксі лише пропускає відомі маршрути і JSON.

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const PREFIX = "/api/admin/";
const ID = "[A-Za-z0-9_.-]{1,64}";
const ROLE_ID = "[a-z0-9_-]{1,40}";

// Записи (метод і шлях). Усе інше, що не GET, відхиляється з 405.
const WRITE_PATHS: { method: string; pattern: RegExp }[] = [
  { method: "POST", pattern: /^auth\/login$/ },
  { method: "POST", pattern: new RegExp(`^sessions\\/${ID}\\/approval$`) },
  { method: "POST", pattern: new RegExp(`^customers\\/${ID}\\/reveal$`) },
  // база знань
  { method: "POST", pattern: /^kb\/articles$/ },
  { method: "PUT", pattern: new RegExp(`^kb\\/articles\\/${ID}$`) },
  { method: "POST", pattern: new RegExp(`^kb\\/articles\\/${ID}\\/(delete|reindex)$`) },
  { method: "POST", pattern: /^kb\/reindex-all$/ },
  // ролі і користувачі консолі
  { method: "POST", pattern: /^console\/roles$/ },
  { method: "PUT", pattern: new RegExp(`^console\\/roles\\/${ROLE_ID}$`) },
  { method: "POST", pattern: new RegExp(`^console\\/roles\\/${ROLE_ID}\\/delete$`) },
  { method: "POST", pattern: new RegExp(`^console\\/users\\/${ID}\\/access$`) },
  { method: "POST", pattern: new RegExp(`^console\\/users\\/${ID}\\/password$`) },
];

function send(res: import("node:http").ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

function readBody(req: import("node:http").IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 16 * 1024) reject(new Error("too_large"));
    });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

export function adminProxy(): Plugin {
  return {
    name: "console-admin-proxy",
    apply: "serve",
    configureServer(server) {
      const env = loadEnv("development", ROOT, "");
      const gateway = (env.GATEWAY_URL ?? process.env.GATEWAY_URL ?? "http://127.0.0.1:8000").replace(/\/$/, "");
      const key = (env.ADMIN_API_KEYS ?? "").split(",").map((s) => s.trim()).find(Boolean) ?? "";

      server.middlewares.use(async (req, res, next) => {
        const url = req.url ?? "/";
        if (!url.startsWith(PREFIX)) return next();
        const path = url.slice(PREFIX.length).split("?")[0];
        const isWrite = WRITE_PATHS.some((w) => w.method === req.method && w.pattern.test(path));
        if (req.method !== "GET" && !isWrite) {
          return send(res, 405, { error: "method_not_allowed" });
        }
        if (!key) {
          return send(res, 503, { error: "admin_key_missing", message: "ADMIN_API_KEYS не задано в .env" });
        }
        let body: string | undefined;
        if (isWrite) {
          try {
            body = await readBody(req);
            JSON.parse(body);
          } catch {
            return send(res, 400, { error: "invalid_body" });
          }
        }
        try {
          const upstream = await fetch(`${gateway}/admin/v1/${url.slice(PREFIX.length)}`, {
            method: req.method,
            headers: { "x-admin-key": key, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
            body,
          });
          res.statusCode = upstream.status;
          res.setHeader("content-type", "application/json");
          res.end(await upstream.text());
        } catch {
          send(res, 503, { error: "gateway_unavailable" });
        }
      });
    },
  };
}
