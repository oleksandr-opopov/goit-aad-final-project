import { afterEach, describe, expect, it } from "vitest";
import type { ConsoleRole, ConsoleUser } from "../api/admin";
import { canUser, effectivePermissions, grantsOf, listUsers, resetAccess, roleOfUser, roleTitle, setAccessForTest, toRoleDef, usersWithRole } from "./access";

afterEach(() => resetAccess());

const role = (over: Partial<ConsoleRole>): ConsoleRole => ({
  id: "support", title: "Підтримка", duties: "Відповідає клієнтам і веде звернення", permissions: ["orders:read"], mfa: false,
  builtin: true, updated_at: "", updated_by: "system", ...over,
});

const user = (over: Partial<ConsoleUser>): ConsoleUser => ({
  id: "u-sup", name: "Оксана", email: "s@fp.test", role_id: "support", role_title: "Підтримка", role_mfa: false, active: true,
  has_mfa: false, grants: { add: [], remove: [] }, permissions: ["orders:read"], updated_at: "", updated_by: "system", ...over,
});

describe("сховище доступів (дзеркало records)", () => {
  it("права беруться з відповіді сервера, а не рахуються в браузері", () => {
    // Сервер каже: є додане право і немає права з ролі. Клієнт не повинен це виправляти.
    setAccessForTest([role({})], [user({ permissions: ["approvals:read"] })]);
    expect(effectivePermissions("u-sup")).toEqual(["approvals:read"]);
    expect(canUser("u-sup", "orders:read")).toBe(false);
    expect(canUser("u-sup", "approvals:read")).toBe(true);
  });

  it("роль і призначення — з кешу, невідомий користувач без прав", () => {
    setAccessForTest([role({})], [user({})]);
    expect(roleOfUser("u-sup")).toBe("support");
    expect(roleTitle("support")).toBe("Підтримка");
    expect(usersWithRole("support")).toEqual(["u-sup"]);
    expect(effectivePermissions("nobody")).toEqual([]);
    expect(canUser(undefined, "orders:read")).toBe(false);
  });

  it("окремі додані й забрані права видно з grants", () => {
    setAccessForTest([role({})], [user({ grants: { add: ["approvals:read"], remove: ["orders:read"] } })]);
    expect(grantsOf("u-sup")).toEqual({ add: ["approvals:read"], remove: ["orders:read"] });
  });

  it("неізвісні права з сервера відкидаються клієнтом", () => {
    const def = toRoleDef(role({ permissions: ["orders:read", "root:all"] }));
    expect(def.permissions).toEqual(["orders:read"]);
    expect(def.builtIn).toBe(true);
  });

  it("список користувачів береться з кешу", () => {
    setAccessForTest([role({})], [user({}), user({ id: "u-x", name: "Інший" })]);
    expect(listUsers().map((u) => u.id)).toEqual(["u-sup", "u-x"]);
  });
});
