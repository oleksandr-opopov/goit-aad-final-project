import { afterEach, describe, expect, it } from "vitest";
import { deleteRole, effectivePermissions, resetAccess, roleOfUser, saveRole, setUserGrants, setUserRole } from "./access";
import { BASE_ROLES, PERMISSION_CATALOG, PERMISSIONS, can, type Permission } from "./roles";

afterEach(() => resetAccess());

const perms = (id: string) => BASE_ROLES.find((r) => r.id === id)!.permissions;

describe("межі базових ролей", () => {
  it("куратор KB бачить лише агентів з KB, а не всіх", () => {
    expect(can("kb_curator", "agents:kb")).toBe(true);
    expect(can("kb_curator", "agents:read")).toBe(false);
  });

  it("підтримка не бачить погоджень агентів", () => {
    expect(can("support", "approvals:read")).toBe(false);
    expect(can("support", "customers:pii_reveal")).toBe(true);
  });

  it("технічна підтримка перезапускає і бекапить, але не відновлює і не бачить клієнтів", () => {
    expect(can("tech_support", "services:restart")).toBe(true);
    expect(can("tech_support", "kb:reindex_all")).toBe(true);
    expect(can("tech_support", "backups:create")).toBe(true);
    expect(can("tech_support", "backups:restore")).toBe(false);
    expect(can("tech_support", "customers:read")).toBe(false);
    expect(can("tech_support", "approvals:decide")).toBe(false);
  });

  it("відновлювати бекап може лише адміністратор", () => {
    const holders = BASE_ROLES.filter((r) => r.permissions.includes("backups:restore")).map((r) => r.id);
    expect(holders).toEqual(["admin"]);
  });

  it("аналітик не бачить замовлень і клієнтів", () => {
    expect(perms("analyst")).not.toContain("orders:read");
    expect(perms("analyst")).not.toContain("customers:read");
  });

  it("усі права в ролях існують у каталозі", () => {
    const known = new Set<string>(PERMISSION_CATALOG.map((p) => p.id));
    for (const r of BASE_ROLES) for (const p of r.permissions) expect(known.has(p)).toBe(true);
  });

  it("адміністратор має всі права", () => {
    expect(effectivePermissions("u-admin").sort()).toEqual([...PERMISSIONS].sort());
  });
});

describe("власні ролі і окремі права", () => {
  it("створена роль призначається, дає свої права і не видаляється, поки в ній є люди", () => {
    const created = saveRole({ title: "Тестова роль", duties: "Перевіряє лише замовлення", permissions: ["orders:read"], mfa: false });
    expect(created.ok).toBe(true);
    const id = created.ok ? created.id! : "";
    expect(setUserRole("u-sup", id).ok).toBe(true);
    expect(effectivePermissions("u-sup")).toEqual(["orders:read"]);
    expect(deleteRole(id).ok).toBe(false);
    expect(setUserRole("u-sup", "support").ok).toBe(true);
    expect(deleteRole(id).ok).toBe(true);
  });

  it("окреме право додається і забирається поверх ролі", () => {
    expect(setUserGrants("u-sup", ["approvals:read"], []).ok).toBe(true);
    expect(effectivePermissions("u-sup")).toContain("approvals:read");
    expect(setUserGrants("u-sup", [], ["customers:read"]).ok).toBe(true);
    expect(effectivePermissions("u-sup")).not.toContain("customers:read");
  });

  it("адміністратора не можна зробити без права керувати доступами", () => {
    const r = setUserRole("u-admin", "ops");
    expect(r.ok).toBe(false);
    expect(roleOfUser("u-admin")).toBe("admin");
  });

  it("роль адміністратора не редагується", () => {
    const r = saveRole({ id: "admin", title: "Адмін", duties: "Нічого не робить зовсім", permissions: [], mfa: false });
    expect(r.ok).toBe(false);
  });

  it("назва і обов'язки обов'язкові", () => {
    expect(saveRole({ title: "А", duties: "достатньо довгий опис", permissions: [], mfa: false }).ok).toBe(false);
    expect(saveRole({ title: "Роль", duties: "коротко", permissions: [], mfa: false }).ok).toBe(false);
  });

  it("зміна базової ролі зберігається і не чіпає адміністратора", () => {
    const r = saveRole({ id: "analyst", title: "Аналітик якості", duties: "Оцінює якість відповідей агентів", permissions: ["agents:read", "feedback:read"], mfa: false });
    expect(r.ok).toBe(true);
    expect(effectivePermissions("u-an").sort()).toEqual(["agents:read", "feedback:read"].sort() as Permission[]);
    expect(effectivePermissions("u-admin")).toHaveLength(PERMISSIONS.length);
  });
});
