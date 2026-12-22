import { BASE_ROLES, LOCKED_ROLE, PERMISSIONS, type Permission, type RoleDef, type RoleId } from "./roles";
import { SEED_USERS } from "./users";

// Сховище доступів (мок): базові ролі з коду + зміни адміністратора в localStorage.
// У продукті ті самі правила живуть на сервері; тут вони однакові, щоб інтерфейс поводився так само.

interface RoleOverride {
  title?: string;
  duties?: string;
  permissions?: Permission[];
  mfa?: boolean;
}
interface Grants {
  add: Permission[];
  remove: Permission[];
}
interface Stored {
  overrides: Record<RoleId, RoleOverride>; // зміни базових ролей
  custom: RoleDef[]; // ролі, створені адміністратором
  userRoles: Record<string, RoleId>; // призначення користувачів (інакше — з засіву)
  grants: Record<string, Grants>; // окремі права користувача поверх ролі
}

const KEY = "fp-console-access";
const EMPTY: Stored = { overrides: {}, custom: [], userRoles: {}, grants: {} };

function load(): Stored {
  try {
    const raw = JSON.parse(storage?.getItem(KEY) ?? "null") as Partial<Stored> | null;
    return raw && typeof raw === "object" ? { ...EMPTY, ...raw } : EMPTY;
  } catch {
    return EMPTY;
  }
}

const storage: Storage | null = typeof localStorage !== "undefined" ? localStorage : null;

let state: Stored = load();
let version = 0;
const listeners = new Set<() => void>();

function commit(next: Stored): void {
  state = next;
  version += 1;
  storage?.setItem(KEY, JSON.stringify(state));
  listeners.forEach((l) => l());
}

export const subscribeAccess = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const accessVersion = () => version;

export type Result = { ok: true; id?: RoleId } | { ok: false; error: string };
const fail = (error: string): Result => ({ ok: false, error });

function mergeRole(base: RoleDef): RoleDef {
  const o = state.overrides[base.id];
  if (!o) return base;
  const permissions = base.id === LOCKED_ROLE ? PERMISSIONS : (o.permissions ?? base.permissions);
  return { ...base, title: o.title ?? base.title, duties: o.duties ?? base.duties, mfa: o.mfa ?? base.mfa, permissions };
}

export function listRoles(): RoleDef[] {
  return [...BASE_ROLES.map(mergeRole), ...state.custom];
}

export function getRole(id: RoleId): RoleDef | undefined {
  return listRoles().find((r) => r.id === id);
}

export function roleTitle(id: RoleId): string {
  return getRole(id)?.title ?? "Без ролі";
}

export function roleOfUser(userId: string): RoleId {
  const seed = SEED_USERS.find((u) => u.id === userId);
  return state.userRoles[userId] ?? seed?.role ?? "";
}

export function grantsOf(userId: string): Grants {
  return state.grants[userId] ?? { add: [], remove: [] };
}

// Ефективні права: права ролі + окремі додані − окремі забрані. Адміністратор має все.
export function effectivePermissions(userId: string): Permission[] {
  const role = getRole(roleOfUser(userId));
  if (!role) return [];
  if (role.id === LOCKED_ROLE) return [...PERMISSIONS];
  const g = grantsOf(userId);
  const set = new Set<Permission>([...role.permissions, ...g.add]);
  for (const p of g.remove) set.delete(p);
  return PERMISSIONS.filter((p) => set.has(p));
}

export function canUser(userId: string | undefined, perm: Permission): boolean {
  return !!userId && effectivePermissions(userId).includes(perm);
}

export function roleMfa(id: RoleId): boolean {
  return getRole(id)?.mfa ?? false;
}

export function usersWithRole(id: RoleId): string[] {
  return SEED_USERS.filter((u) => roleOfUser(u.id) === id).map((u) => u.id);
}

// Захист від блокування: після будь-якої зміни має лишитися хоча б один користувач, що керує доступами.
function keepsAnAdmin(prev: Stored): Result | null {
  const left = SEED_USERS.some((u) => effectivePermissions(u.id).includes("users:manage"));
  if (left) return null;
  commit(prev);
  return fail("Має лишитися щонайменше один користувач з правом керувати доступами");
}

export interface RoleInput {
  id?: RoleId; // порожньо — нова роль
  title: string;
  duties: string;
  permissions: Permission[];
  mfa: boolean;
}

export function saveRole(input: RoleInput): Result {
  const title = input.title.trim();
  if (title.length < 3) return fail("Назва ролі — щонайменше 3 символи");
  if (input.duties.trim().length < 10) return fail("Опишіть, що має робити роль (щонайменше 10 символів)");
  if (input.id === LOCKED_ROLE) return fail("Роль адміністратора незмінна: вона завжди має всі права");
  const permissions = PERMISSIONS.filter((p) => input.permissions.includes(p));
  const prev = state;
  const duties = input.duties.trim();

  if (input.id && BASE_ROLES.some((b) => b.id === input.id)) {
    commit({ ...state, overrides: { ...state.overrides, [input.id]: { title, duties, permissions, mfa: input.mfa } } });
    return keepsAnAdmin(prev) ?? { ok: true, id: input.id };
  }
  if (input.id) {
    const i = state.custom.findIndex((r) => r.id === input.id);
    if (i < 0) return fail("Роль не знайдено");
    const custom = state.custom.map((r, k) => (k === i ? { ...r, title, duties, permissions, mfa: input.mfa } : r));
    commit({ ...state, custom });
    return keepsAnAdmin(prev) ?? { ok: true, id: input.id };
  }
  const id = `custom-${title.toLowerCase().replace(/[^a-z0-9а-яіїєґ]+/gi, "-").slice(0, 24)}-${Date.now().toString(36)}`;
  commit({ ...state, custom: [...state.custom, { id, title, duties, permissions, mfa: input.mfa, builtIn: false }] });
  return { ok: true, id };
}

export function deleteRole(id: RoleId): Result {
  if (BASE_ROLES.some((b) => b.id === id)) return fail("Базові ролі не видаляються");
  const n = usersWithRole(id).length;
  if (n > 0) return fail(`Роль призначено користувачам: ${n}. Спершу переведіть їх на іншу роль`);
  commit({ ...state, custom: state.custom.filter((r) => r.id !== id) });
  return { ok: true, id };
}

export function setUserRole(userId: string, roleId: RoleId): Result {
  if (!getRole(roleId)) return fail("Роль не знайдено");
  const prev = state;
  commit({ ...state, userRoles: { ...state.userRoles, [userId]: roleId } });
  return keepsAnAdmin(prev) ?? { ok: true };
}

export function setUserGrants(userId: string, add: Permission[], remove: Permission[]): Result {
  const a = PERMISSIONS.filter((p) => add.includes(p));
  const r = PERMISSIONS.filter((p) => remove.includes(p) && !add.includes(p));
  const prev = state;
  commit({ ...state, grants: { ...state.grants, [userId]: { add: a, remove: r } } });
  return keepsAnAdmin(prev) ?? { ok: true };
}

// Для тестів і скидання мока.
export function resetAccess(): void {
  commit(EMPTY);
}
