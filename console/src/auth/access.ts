import { fetchConsoleRoles, fetchConsoleUsers, registerUserNames, type ConsoleRole, type ConsoleUser } from "../api/admin";
import { PERMISSIONS, type Permission, type RoleDef, type RoleId } from "./roles";

// Сховище доступів: дзеркало ролей і користувачів з records (джерело правди, таблиці console_roles і console_users).
// Браузер ролі не зберігає: після перезапуску або зміни браузера роль береться з сервера.
// Читання синхронне з кешу; зміни йдуть через API (api/mock.ts → api/admin.ts), після чого кеш перечитується.

interface Store {
  roles: RoleDef[];
  users: ConsoleUser[];
  loaded: boolean;
  error: string | null;
}

let state: Store = { roles: [], users: [], loaded: false, error: null };
let version = 0;
const listeners = new Set<() => void>();

function commit(next: Partial<Store>): void {
  state = { ...state, ...next };
  version += 1;
  listeners.forEach((l) => l());
}

export const subscribeAccess = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const accessVersion = () => version;

const isPermission = (p: string): p is Permission => (PERMISSIONS as string[]).includes(p);

export function toRoleDef(r: ConsoleRole): RoleDef {
  return { id: r.id, title: r.title, duties: r.duties, permissions: r.permissions.filter(isPermission), mfa: r.mfa, builtIn: r.builtin };
}

/** Перечитує ролі й користувачів з records. Помилка лишається в error, кеш не очищується. */
export async function loadAccess(): Promise<void> {
  try {
    const [roles, users] = await Promise.all([fetchConsoleRoles(), fetchConsoleUsers()]);
    registerUserNames(users);
    commit({ roles: roles.map(toRoleDef), users, loaded: true, error: null });
  } catch (e) {
    commit({ loaded: true, error: (e as Error).message });
  }
}

export const accessLoaded = () => state.loaded;
export const accessError = () => state.error;

export function listRoles(): RoleDef[] {
  return state.roles;
}

export function getRole(id: RoleId): RoleDef | undefined {
  return state.roles.find((r) => r.id === id);
}

export function roleTitle(id: RoleId): string {
  return getRole(id)?.title ?? "Без ролі";
}

export function listUsers(): ConsoleUser[] {
  return state.users;
}

export function userById(userId: string): ConsoleUser | undefined {
  return state.users.find((u) => u.id === userId);
}

export function roleOfUser(userId: string): RoleId {
  return userById(userId)?.role_id ?? "";
}

export function grantsOf(userId: string): { add: Permission[]; remove: Permission[] } {
  const g = userById(userId)?.grants;
  return { add: (g?.add ?? []).filter(isPermission), remove: (g?.remove ?? []).filter(isPermission) };
}

/** Ефективні права, як їх порахував сервер: права ролі + окремо додані − окремо забрані; адміністратор — усі. */
export function effectivePermissions(userId: string): Permission[] {
  return (userById(userId)?.permissions ?? []).filter(isPermission);
}

export function canUser(userId: string | undefined, perm: Permission): boolean {
  return !!userId && effectivePermissions(userId).includes(perm);
}

export function roleMfa(id: RoleId): boolean {
  return getRole(id)?.mfa ?? false;
}

export function usersWithRole(id: RoleId): string[] {
  return state.users.filter((u) => u.role_id === id).map((u) => u.id);
}

/** Для тестів: очищає кеш. */
export function resetAccess(): void {
  state = { roles: [], users: [], loaded: false, error: null };
  version += 1;
  listeners.forEach((l) => l());
}

/** Для тестів: підставляє відповідь сервера без мережі. */
export function setAccessForTest(roles: ConsoleRole[], users: ConsoleUser[]): void {
  commit({ roles: roles.map(toRoleDef), users, loaded: true, error: null });
}
