// Аватари: файли лежать у public/assets/avatars/<sha256>.jpg, метаінформація — у Postgres (схема console).
// У браузері кешується історія кожного профілю в localStorage, тож вибір із попередніх фото працює без запиту.
// Без dev-сервера (збірка) ендпоінтів немає: випадковий аватар береться локально з pool.json, завантаження недоступне.

export interface AvatarItem {
  sha256: string;
  url: string;
  source: "pool" | "upload";
  isCurrent: boolean;
  createdAt: string;
  width: number;
  height: number;
}

const STORE_KEY = "fp-console-avatars";

// Старий формат (dataURL-рядки з першої версії) відкидаємо: у ньому немає історії й хешу.
export function readAvatarStore(): Record<string, AvatarItem[]> {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}") as Record<string, unknown>;
    return Object.fromEntries(Object.entries(raw).filter(([, v]) => Array.isArray(v))) as Record<string, AvatarItem[]>;
  } catch {
    return {};
  }
}

export function writeAvatarStore(store: Record<string, AvatarItem[]>): void {
  localStorage.setItem(STORE_KEY, JSON.stringify(store));
}

export const currentOf = (items: AvatarItem[] | undefined): AvatarItem | undefined => items?.find((i) => i.isCurrent);

interface ServerAvatar {
  sha256: string;
  source: "pool" | "upload";
  is_current: boolean;
  created_at: string;
  width: number;
  height: number;
}

// Серверна історія → клієнтський вигляд з URL файлу.
function toItems(list: ServerAvatar[]): AvatarItem[] {
  return list.map((a) => ({
    sha256: a.sha256,
    url: `/assets/avatars/${a.sha256}.jpg`,
    source: a.source,
    isCurrent: a.is_current,
    createdAt: a.created_at,
    width: a.width,
    height: a.height,
  }));
}

async function call(path: string, init?: RequestInit): Promise<{ history: ServerAvatar[] }> {
  const res = await fetch(`/api/avatars${path}`, init);
  const data = (await res.json().catch(() => ({}))) as { history?: ServerAvatar[]; error?: string };
  if (!res.ok || !data.history) throw new Error(data.error ?? `Помилка ${res.status}`);
  return { history: data.history };
}

// Чи доступний dev-сервер з реєстром. У збірці відповідь — HTML або 404, тож повертаємо false.
async function serverAvailable(): Promise<boolean> {
  try {
    const res = await fetch("/api/avatars/pool");
    return res.ok && (res.headers.get("content-type") ?? "").includes("application/json");
  } catch {
    return false;
  }
}

// Локальний випадковий вибір із пулу, коли сервера немає.
async function localRandomPool(): Promise<AvatarItem[]> {
  const pool = (await (await fetch("/assets/avatars/pool.json")).json()) as { items: { sha256: string; width: number; height: number }[] };
  const pick = pool.items[Math.floor(Math.random() * pool.items.length)];
  return [{ sha256: pick.sha256, url: `/assets/avatars/${pick.sha256}.jpg`, source: "pool", isCurrent: true, createdAt: new Date().toISOString(), width: pick.width, height: pick.height }];
}

// Гарантує, що в профілю є поточний аватар: випадковий з пулу, якщо фото ще не було.
export async function ensureProfileAvatar(userId: string): Promise<AvatarItem[]> {
  const store = readAvatarStore();
  if (currentOf(store[userId])) return store[userId];
  let items: AvatarItem[];
  if (await serverAvailable()) {
    items = toItems((await call(`/assign-pool?userId=${encodeURIComponent(userId)}`, { method: "POST" })).history);
  } else {
    items = await localRandomPool();
  }
  store[userId] = items;
  writeAvatarStore(store);
  return items;
}

// Завантаження власного фото: сервер рахує хеш, пише файл і реєструє його в Postgres.
export async function uploadProfileAvatar(userId: string, blob: Blob): Promise<AvatarItem[]> {
  if (!(await serverAvailable())) throw new Error("Завантаження фото потребує запущеного сервера консолі (npm run dev)");
  const res = await fetch(`/api/avatars?userId=${encodeURIComponent(userId)}`, {
    method: "POST",
    headers: { "Content-Type": "image/jpeg" },
    body: blob,
  });
  const data = (await res.json().catch(() => ({}))) as { history?: ServerAvatar[]; error?: string };
  if (!res.ok || !data.history) throw new Error(data.error ?? "Не вдалося завантажити фото");
  const items = toItems(data.history);
  const store = readAvatarStore();
  store[userId] = items;
  writeAvatarStore(store);
  return items;
}

// Вибір із власної історії. Сервер перевіряє, що аватар належить цьому користувачу.
export async function selectProfileAvatar(userId: string, sha256: string): Promise<AvatarItem[]> {
  const store = readAvatarStore();
  const local = (store[userId] ?? []).map((i) => ({ ...i, isCurrent: i.sha256 === sha256 }));
  if (await serverAvailable()) {
    const res = await fetch(`/api/avatars/select?userId=${encodeURIComponent(userId)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sha256 }),
    });
    if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Не вдалося вибрати аватар");
    const data = (await res.json()) as { history: ServerAvatar[] };
    store[userId] = toItems(data.history);
  } else {
    store[userId] = local;
  }
  writeAvatarStore(store);
  return store[userId];
}
