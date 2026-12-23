import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Permission, RoleId } from "./roles";
import { accessVersion, canUser, loadAccess, subscribeAccess } from "./access";
import { changeConsolePassword, consoleLogin, errorCode, fetchConsoleUser, type ConsoleUser } from "../api/admin";
import { sha256Hex } from "./hash";
import { LOCK_MS, MAX_ATTEMPTS, lockRemainingMs } from "./validation";
import { currentOf, ensureProfileAvatar, readAvatarStore, selectProfileAvatar, uploadProfileAvatar, type AvatarItem } from "../lib/avatars";

export interface Session {
  userId: string;
  name: string;
  email: string;
  role: RoleId; // роль з records; оновлюється на кожному старті сесії
  signedInAt: number;
}

export type LoginResult =
  | { ok: true; needsMfa: false }
  | { ok: true; needsMfa: true }
  | { ok: false; error: string };

export type ChangePasswordResult = { ok: true } | { ok: false; error: string };

export interface PendingMfa {
  email: string;
}

interface AuthState {
  session: Session | null;
  pendingMfa: PendingMfa | null;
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

const KEY = "fp-console-session"; // вкладка браузера: після закриття вкладки потрібен новий вхід
const IDLE_MS = 30 * 60 * 1000;
const LOCK_KEY = "fp-console-lock";
const Ctx = createContext<AuthState | null>(null);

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
  const [pendingMfa, setPendingMfa] = useState<PendingMfa | null>(null);
  const [lockedUntil, setLockedUntil] = useState<number | null>(() => {
    const v = Number(localStorage.getItem(LOCK_KEY) ?? 0);
    return v > Date.now() ? v : null;
  });
  const [avatars, setAvatars] = useState<Record<string, AvatarItem[]>>(readAvatarStore);
  const failures = useRef(0);
  const lastActivity = useRef(Date.now());
  // Пароль (його хеш) тримаємо лише в пам'яті між першим і другим кроком входу, нікуди не записуємо.
  const pendingCreds = useRef<{ email: string; passwordSha256: string } | null>(null);

  useEffect(() => {
    void loadAccess();
  }, []);

  const logout = useCallback((reason: "manual" | "idle" = "manual") => {
    sessionStorage.removeItem(KEY);
    setSession(null);
    setPendingMfa(null);
    pendingCreds.current = null;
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

  // На кожному старті сесії роль, ім'я і активність беремо з records. Вимкнений користувач виходить із системи.
  const userId = session?.userId;
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    fetchConsoleUser(userId)
      .then((u) => {
        if (cancelled) return;
        if (!u || !u.active) {
          logout();
          return;
        }
        setSession((prev) => {
          if (!prev || (prev.role === u.role_id && prev.name === u.name)) return prev;
          const next = { ...prev, role: u.role_id, name: u.name, email: u.email };
          sessionStorage.setItem(KEY, JSON.stringify(next));
          return next;
        });
      })
      .catch(() => undefined); // records недоступний: лишаємо сесію як є, щоб не вилогінювати під час збою
    return () => {
      cancelled = true;
    };
  }, [userId, logout]);

  const registerFailure = useCallback(() => {
    failures.current += 1;
    if (failures.current >= MAX_ATTEMPTS) {
      const until = Date.now() + LOCK_MS;
      localStorage.setItem(LOCK_KEY, String(until));
      setLockedUntil(until);
      failures.current = 0;
    }
  }, []);

  const finish = useCallback((user: ConsoleUser) => {
    const s: Session = { userId: user.id, name: user.name, email: user.email, role: user.role_id, signedInAt: Date.now() };
    sessionStorage.setItem(KEY, JSON.stringify(s));
    lastActivity.current = Date.now();
    pendingCreds.current = null;
    setSession(s);
    setPendingMfa(null);
    void loadAccess();
  }, []);

  const login = useCallback<AuthState["login"]>(async (email, password) => {
    if (lockRemainingMs(lockedUntil, Date.now()) > 0) return { ok: false, error: "Забагато спроб. Спробуйте пізніше." };
    const mail = email.trim().toLowerCase();
    const hash = await sha256Hex(password);
    try {
      const user = await consoleLogin(mail, hash);
      failures.current = 0;
      finish(user);
      return { ok: true, needsMfa: false };
    } catch (e) {
      switch (errorCode(e)) {
        case "mfa_required":
          // Пароль вірний, роль вимагає другого фактора: переходимо до другого кроку.
          failures.current = 0;
          pendingCreds.current = { email: mail, passwordSha256: hash };
          setPendingMfa({ email: mail });
          return { ok: true, needsMfa: true };
        case "invalid_credentials":
          // Однакова відповідь для невірного email і пароля: не даємо перелічувати користувачів.
          registerFailure();
          return { ok: false, error: "Невірний email або пароль" };
        case "user_inactive":
          return { ok: false, error: "Обліковий запис вимкнено. Зверніться до адміністратора." };
        case "mfa_not_configured":
          return { ok: false, error: "Для цієї ролі не налаштовано другий фактор. Зверніться до адміністратора." };
        default:
          return { ok: false, error: "Сервіс входу тимчасово недоступний" };
      }
    }
  }, [lockedUntil, registerFailure, finish]);

  const verifyMfa = useCallback<AuthState["verifyMfa"]>(async (code) => {
    const creds = pendingCreds.current;
    if (!creds) return { ok: false, error: "Спершу введіть email і пароль" };
    try {
      const user = await consoleLogin(creds.email, creds.passwordSha256, await sha256Hex(code.trim()));
      failures.current = 0;
      finish(user);
      return { ok: true, needsMfa: false };
    } catch (e) {
      switch (errorCode(e)) {
        case "invalid_mfa":
          registerFailure();
          return { ok: false, error: "Невірний код підтвердження" };
        case "invalid_credentials":
          pendingCreds.current = null;
          setPendingMfa(null);
          return { ok: false, error: "Сесію входу скасовано. Введіть пароль знову." };
        default:
          return { ok: false, error: "Сервіс входу тимчасово недоступний" };
      }
    }
  }, [registerFailure, finish]);

  // Кожен профіль отримує випадковий аватар з пулу, якщо фото ще не було. Далі — своя історія.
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
    if (!userId) return { ok: false, error: "Сесію не знайдено. Увійдіть знову." };
    if (current === next) return { ok: false, error: "Новий пароль має відрізнятися від поточного" };
    try {
      await changeConsolePassword(userId, await sha256Hex(current), await sha256Hex(next));
      return { ok: true };
    } catch (e) {
      if (errorCode(e) === "invalid_credentials") return { ok: false, error: "Поточний пароль невірний" };
      return { ok: false, error: "Не вдалося змінити пароль. Спробуйте пізніше." };
    }
  }, [userId]);

  const value = useMemo<AuthState>(() => ({
    session,
    pendingMfa,
    lockedUntil,
    login,
    verifyMfa,
    cancelMfa: () => {
      pendingCreds.current = null;
      setPendingMfa(null);
    },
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
