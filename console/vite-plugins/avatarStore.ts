import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, rename, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

// Dev-сервер консолі: зберігає аватари в public/assets/avatars/<sha256>.jpg і веде реєстр у Postgres
// (схема console, див. db/migrations/001_avatars.sql). Працює лише під `vite dev`; у збірці ендпоінтів немає.
//
// Доступ до Postgres — через `docker exec` до контейнера records-db, бо його порт не опубліковано на хост.
// Змінні: AVATAR_DB_CONTAINER (за замовчуванням fp-travel-records-db-1), AVATAR_DB_USER і AVATAR_DB_NAME (records).

const AVATAR_DIR = fileURLToPath(new URL("../public/assets/avatars", import.meta.url));
const DB_CONTAINER = process.env.AVATAR_DB_CONTAINER ?? "fp-travel-records-db-1";
const DB_USER = process.env.AVATAR_DB_USER ?? "records";
const DB_NAME = process.env.AVATAR_DB_NAME ?? "records";
const MAX_BYTES = 512 * 1024;
const SHA_RE = /^[0-9a-f]{64}$/;
const USER_RE = /^[A-Za-z0-9_-]{1,64}$/;

interface PoolItem { sha256: string; file: string; bytes: number; width: number; height: number }

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function psql(sql: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("docker", ["exec", "-i", DB_CONTAINER, "psql", "-q", "-X", "-tA", "-v", "ON_ERROR_STOP=1", "-U", DB_USER, "-d", DB_NAME, "-f", "-"]);
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => reject(new HttpError(503, `Postgres недоступний: ${e.message}`)));
    child.on("close", (code) => (code === 0 ? resolve(out) : reject(new HttpError(503, `Postgres недоступний (код ${code}): ${err.trim().slice(0, 200)}`))));
    child.stdin.end(sql);
  });
}

// Розмір JPEG з маркера SOF. Повертає null, якщо файл не JPEG.
function jpegSize(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  try {
    let i = 2;
    while (i < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const m = buf[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7) || m === 0xff) { i += m === 0xff ? 1 : 2; continue; }
      i += 2 + buf.readUInt16BE(i + 2);
    }
  } catch {
    return null;
  }
  return null;
}

function readBody(req: import("node:http").IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BYTES) {
        reject(new HttpError(413, "Файл більший за 512 КБ"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

// json_agg отдає один JSON-масив, але з переносами рядків між елементами: парсимо весь вивід, а не останній рядок.
function parseHistory(out: string): unknown[] {
  const text = out.trim();
  return text ? (JSON.parse(text) as unknown[]) : [];
}

// Історія користувача: усі аватари, новіші першими, з позначкою поточного.
const historySql = (userId: string) => `
  SELECT COALESCE(json_agg(t), '[]'::json) FROM (
    SELECT ua.sha256, ua.source, ua.is_current, ua.created_at, a.width, a.height, a.bytes
    FROM console.user_avatars ua JOIN console.avatar_assets a USING (sha256)
    WHERE ua.user_id = '${userId}'
    ORDER BY ua.created_at DESC
  ) t;`;

async function poolItems(): Promise<PoolItem[]> {
  const raw = await readFile(`${AVATAR_DIR}/pool.json`, "utf8");
  return (JSON.parse(raw) as { items: PoolItem[] }).items;
}

async function ensurePoolAssets(items: PoolItem[]): Promise<void> {
  const values = items.map((i) => `('${i.sha256}', '${i.file}', ${i.bytes}, ${i.width}, ${i.height})`).join(",\n");
  await psql(`INSERT INTO console.avatar_assets (sha256, file_name, bytes, width, height) VALUES ${values}
    ON CONFLICT (sha256) DO UPDATE SET last_checked_at = now();`);
}

async function handle(method: string, path: string, query: URLSearchParams, body: Buffer): Promise<unknown> {
  const userId = query.get("userId") ?? "";
  if (path !== "/api/avatars/pool" && !USER_RE.test(userId)) throw new HttpError(400, "Некоректний userId");

  if (method === "GET" && path === "/api/avatars/history") {
    return { history: parseHistory(await psql(historySql(userId))) };
  }

  if (method === "GET" && path === "/api/avatars/pool") {
    return { items: await poolItems() };
  }

  // Випадковий аватар із пулу для профілю, що ще не має фото. Вже призначений аватар не змінюється.
  if (method === "POST" && path === "/api/avatars/assign-pool") {
    const current = await psql(`SELECT count(*) FROM console.user_avatars WHERE user_id = '${userId}' AND is_current;`);
    if (Number(current.trim()) === 0) {
      const items = await poolItems();
      await ensurePoolAssets(items);
      const pick = items[Math.floor(Math.random() * items.length)];
      await psql(`INSERT INTO console.user_avatars (user_id, sha256, source, is_current)
        VALUES ('${userId}', '${pick.sha256}', 'pool', true)
        ON CONFLICT (user_id, sha256) DO UPDATE SET is_current = true;
        UPDATE console.user_avatars SET is_current = false WHERE user_id = '${userId}' AND sha256 <> '${pick.sha256}' AND is_current;`);
    }
    return { history: parseHistory(await psql(historySql(userId))) };
  }

  // Вибір з власної історії. Чужий аватар вибрати не можна: перевіряємо, що він є в історії цього userId.
  if (method === "POST" && path === "/api/avatars/select") {
    const { sha256 } = JSON.parse(body.toString("utf8") || "{}") as { sha256?: string };
    if (!sha256 || !SHA_RE.test(sha256)) throw new HttpError(400, "Некоректний хеш");
    const owned = await psql(`SELECT count(*) FROM console.user_avatars WHERE user_id = '${userId}' AND sha256 = '${sha256}';`);
    if (Number(owned.trim()) === 0) throw new HttpError(404, "Цього аватара немає в історії користувача");
    await psql(`UPDATE console.user_avatars SET is_current = (sha256 = '${sha256}') WHERE user_id = '${userId}';`);
    return { history: parseHistory(await psql(historySql(userId))) };
  }

  // Завантаження: перевіряємо JPEG, рахуємо sha256, пишемо файл (якщо ще немає) і реєструємо в Postgres.
  if (method === "POST" && path === "/api/avatars") {
    const size = jpegSize(body);
    if (!size) throw new HttpError(415, "Потрібен JPEG-файл");
    if (size.width < 16 || size.height < 16 || size.width > 1024 || size.height > 1024) throw new HttpError(422, "Розмір має бути від 16 до 1024 пікселів");
    const sha = createHash("sha256").update(body).digest("hex");
    const file = `${AVATAR_DIR}/${sha}.jpg`;
    if (!existsSync(file)) {
      const tmp = `${file}.${process.pid}.tmp`;
      await writeFile(tmp, body);
      await rename(tmp, file);
    }
    await psql(`INSERT INTO console.avatar_assets (sha256, file_name, bytes, width, height)
        VALUES ('${sha}', '${sha}.jpg', ${body.length}, ${size.width}, ${size.height})
        ON CONFLICT (sha256) DO UPDATE SET last_checked_at = now();
      UPDATE console.user_avatars SET is_current = false WHERE user_id = '${userId}' AND is_current;
      INSERT INTO console.user_avatars (user_id, sha256, source, is_current)
        VALUES ('${userId}', '${sha}', 'upload', true)
        ON CONFLICT (user_id, sha256) DO UPDATE SET is_current = true;`);
    return { sha256: sha, url: `/assets/avatars/${sha}.jpg`, width: size.width, height: size.height, bytes: body.length, history: parseHistory(await psql(historySql(userId))) };
  }

  throw new HttpError(404, "Немає такого ендпоінта");
}

export function avatarStore(): Plugin {
  return {
    name: "console-avatar-store",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? "/", "http://localhost");
        if (!url.pathname.startsWith("/api/avatars")) return next();
        try {
          const body = req.method === "POST" ? await readBody(req) : Buffer.alloc(0);
          const result = await handle(req.method ?? "GET", url.pathname, url.searchParams, body);
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(result));
        } catch (e) {
          const status = e instanceof HttpError ? e.status : 500;
          res.statusCode = status;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ error: e instanceof Error ? e.message : "Помилка сервера" }));
        }
      });
    },
  };
}
