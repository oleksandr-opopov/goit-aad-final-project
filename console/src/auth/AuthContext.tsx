import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Permission, RoleId } from "./roles";
import { accessVersion, canUser, roleMfa, roleOfUser, subscribeAccess } from "./access";
import { SEED_USERS, type SeedUser } from "./users";
import { sha256Hex } from "./hash";
import { LOCK_MS, MAX_ATTEMPTS, lockRemainingMs } from "./validation";
import { currentOf, ensureProfileAvatar, readAvatarStore, selectProfileAvatar, uploadProfileAvatar, type AvatarItem } from "../lib/avatars";

export interface Session {
  userId: string;
  name: string;
  email: string;
  role: RoleId; // роль на момент входу; поточні права завжди рахуються з сховища доступів
  signedInAt: number;
}

export type LoginResult =
  | { ok: true; needsMfa: false }
  | { ok: true; needsMfa: true }
  | { ok: false; error: string };

export type ChangePasswordResult = { ok: true } | { ok: false; error: string };

interface AuthState {
  session: Session | null;
  pendingMfa: SeedUser | null;
  lockedUntil: number | null;
  login: (email: string, password: string) => Promise<LoginResult>;
  verifyMfa: (code: string) => Promise<LoginResult>;
  cancelMfa: () => void;
  logout: (reason?: "manual" | "idle") => void;
  can: (p: Permission) => boolean;
  // Профіль: аватар (свій або стандартний з /avatars) і зміна пароля поточного користувача.
  avatarOf: (userId: string) => string | undefined;
  avatarHistory: (userId: string) => AvatarItem[];
  uploadAvatar: (photo: Blob) => Promise<void>;
  selectAvatar: (sha256: string) => Promise<void>;
  changePassword: (current: string, next: string) => Promise<ChangePasswordResult>;
}

const KEY = "fp-console-session";
const IDLE_MS = 30 * 60 * 1000;
const LOCK_KEY = "fp-console-lock";
const PASS_KEY = "fp-console-passwords"; // {userId: sha256} — зміна пароля в межах браузера (мок)
const Ctx = createContext<AuthState | null>(null);

function readMap(key: string): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}

// Актуальний хеш пароля: після зміни — збережений, інакше — з засіву.
function currentHash(user: SeedUser): string {
  return readMap(PASS_KEY)[user.id] ?? user.passwordSha256;
}



function readSession(): Session | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as Session;
    return s.userId && s.role ? s : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(readSession);
  // Зміни ролей і прав адміністратором одразу відображаються в інтерфейсі без перезавантаження.
  const accessVer = useSyncExternalStore(subscribeAccess, accessVersion);
  const [pendingMfa, setPendingMfa] = useState<SeedUser | null>(null);
  const [lockedUntil, setLockedUntil] = useState<number | null>(() => {
    const v = Number(localStorage.getItem(LOCK_KEY) ?? 0);
    return v > Date.now() ? v : null;
  });
  const [avatars, setAvatars] = useState<Record<string, AvatarItem[]>>(readAvatarStore);
  const failures = useRef(0);
  const lastActivity = useRef(Date.now());

  const logout = useCallback((reason: "manual" | "idle" = "manual") => {
    sessionStorage.removeItem(KEY);
    setSession(null);
    setPendingMfa(null);
    if (reason === "idle") sessionStorage.setItem("fp-console-notice", "Сесію завершено через неактивність");
  }, []);

  // Таймаут простоя: 30 хв без дій. Лічильник оновлюється на кожну подію миші й клавіатури.
  useEffect(() => {
    const touch = () => (lastActivity.current = Date.now());
    const events = ["mousemove", "keydown", "click", "scroll"] as const;
    events.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    const timer = setInterval(() => {
      if (session && Date.now() - lastActivity.current > IDLE_MS) logout("idle");
    }, 15_000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, touch));
      clearInterval(timer);
    };
  }, [session, logout]);

  const finish = (user: SeedUser) => {
    const s: Session = { userId: user.id, name: user.name, email: user.email, role: roleOfUser(user.id), signedInAt: Date.now() };
    sessionStorage.setItem(KEY, JSON.stringify(s));
    lastActivity.current = Date.now();
    setSession(s);
    setPendingMfa(null);
  };

  const registerFailure = useCallback(() => {
    failures.current += 1;
    if (failures.current >= MAX_ATTEMPTS) {
      const until = Date.now() + LOCK_MS;
      localStorage.setItem(LOCK_KEY, String(until));
      setLockedUntil(until);
      failures.current = 0;
    }
  }, []);

  const login = useCallback<AuthState["login"]>(async (email, password) => {
    if (lockRemainingMs(lockedUntil, Date.now()) > 0) return { ok: false, error: "Забагато спроб. Спробуйте пізніше." };
    const user = SEED_USERS.find((u) => u.email === email.trim().toLowerCase());
    const hash = await sha256Hex(password);
    // Однакова відповідь для невірного email і пароля: не даємо перелічувати користувачів.
    if (!user || currentHash(user) !== hash) {
      registerFailure();
      return { ok: false, error: "Невірний email або пароль" };
    }
    failures.current = 0;
    if (roleMfa(roleOfUser(user.id))) {
      setPendingMfa(user);
      return { ok: true, needsMfa: true };
    }
    finish(user);
    return { ok: true, needsMfa: false };
  }, [lockedUntil, registerFailure]);

  const verifyMfa = useCallback<AuthState["verifyMfa"]>(async (code) => {
    if (!pendingMfa) return { ok: false, error: "Спершу введіть email і пароль" };
    if (code.trim() !== pendingMfa.mfaCode) {
      registerFailure();
      return { ok: false, error: "Невірний код підтвердження" };
    }
    finish(pendingMfa);
    return { ok: true, needsMfa: false };
  }, [pendingMfa, registerFailure]);

  // Кожен профіль отримує випадковий аватар з пулу, якщо фото ще не було. Далі — своя історія.
  const userId = session?.userId;
  useEffect(() => {
    if (!userId) return;
    ensureProfileAvatar(userId).then((items) => setAvatars((prev) => ({ ...prev, [userId]: items }))).catch(() => undefined);
  }, [userId]);

  const uploadAvatar = useCallback<AuthState["uploadAvatar"]>(async (photo) => {
    if (!userId) return;
    const items = await uploadProfileAvatar(userId, photo);
    setAvatars((prev) => ({ ...prev, [userId]: items }));
  }, [userId]);

  const selectAvatar = useCallback<AuthState["selectAvatar"]>(async (sha256) => {
    if (!userId) return;
    const items = await selectProfileAvatar(userId, sha256);
    setAvatars((prev) => ({ ...prev, [userId]: items }));
  }, [userId]);

  const changePassword = useCallback<AuthState["changePassword"]>(async (current, next) => {
    const user = session && SEED_USERS.find((u) => u.id === session.userId);
    if (!user) return { ok: false, error: "Сесію не знайдено. Увійдіть знову." };
    if ((await sha256Hex(current)) !== currentHash(user)) return { ok: false, error: "Поточний пароль невірний" };
    if (current === next) return { ok: false, error: "Новий пароль має відрізнятися від поточного" };
    localStorage.setItem(PASS_KEY, JSON.stringify({ ...readMap(PASS_KEY), [user.id]: await sha256Hex(next) }));
    return { ok: true };
  }, [session]);

  const value = useMemo<AuthState>(() => ({
    session,
    pendingMfa,
    lockedUntil,
    login,
    verifyMfa,
    cancelMfa: () => setPendingMfa(null),
    logout,
    can: (p) => canUser(session?.userId, p),
    avatarOf: (id) => currentOf(avatars[id])?.url,
    avatarHistory: (id) => avatars[id] ?? [],
    uploadAvatar,
    selectAvatar,
    changePassword,
  }), [session, pendingMfa, lockedUntil, login, verifyMfa, logout, avatars, uploadAvatar, selectAvatar, changePassword, accessVer]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth поза AuthProvider");
  return v;
}
