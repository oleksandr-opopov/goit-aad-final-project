import { describe, expect, it } from "vitest";
import { loginSchema, mfaSchema, lockRemainingMs, PASSWORD_MIN } from "./auth/validation";
import { can, PERMISSIONS, BASE_ROLES } from "./auth/roles";
import { maskEmail, maskPhone } from "./api/mock";
import { sha256Hex } from "./auth/hash";
import { SEED_USERS } from "./auth/users";

describe("форма входу: правила zod", () => {
  it("відхиляє порожній email і невалідний формат", () => {
    expect(loginSchema.safeParse({ email: "", password: "abcdefghijk1" }).success).toBe(false);
    const bad = loginSchema.safeParse({ email: "not-an-email", password: "abcdefghijk1" });
    expect(bad.success).toBe(false);
    if (!bad.success) expect(bad.error.issues[0].message).toContain("формат email");
  });

  it("вимагає мінімальну довжину пароля, літеру і цифру", () => {
    const short = loginSchema.safeParse({ email: "a@fp.test", password: "abc1" });
    expect(short.success).toBe(false);
    expect(loginSchema.safeParse({ email: "a@fp.test", password: "abcdefghijklmnop" }).success).toBe(false); // без цифри
    expect(loginSchema.safeParse({ email: "a@fp.test", password: "1234567890123" }).success).toBe(false); // без літери
    expect(loginSchema.safeParse({ email: "a@fp.test", password: "abcdefghijk1" }).success).toBe(true);
    expect(PASSWORD_MIN).toBe(12);
  });

  it("обрізає пробіли в email", () => {
    const r = loginSchema.safeParse({ email: "  admin@fp.test  ", password: "abcdefghijk1" });
    expect(r.success && r.data.email).toBe("admin@fp.test");
  });

  it("код другого фактора: рівно 6 цифр", () => {
    expect(mfaSchema.safeParse("482913").success).toBe(true);
    expect(mfaSchema.safeParse("48291").success).toBe(false);
    expect(mfaSchema.safeParse("48291a").success).toBe(false);
  });

  it("блокування діє до завершення строку", () => {
    const now = 1_000_000;
    expect(lockRemainingMs(now + 60_000, now)).toBe(60_000);
    expect(lockRemainingMs(now - 1, now)).toBe(0);
    expect(lockRemainingMs(null, now)).toBe(0);
  });
});

describe("ролі і права", () => {
  it("адміністратор має всі права", () => {
    for (const p of PERMISSIONS) expect(can("admin", p)).toBe(true);
  });

  it("оператор погоджує дії, підтримка — ні", () => {
    expect(can("operator", "approvals:decide")).toBe(true);
    expect(can("support", "approvals:decide")).toBe(false);
    expect(can("support", "customers:pii_reveal")).toBe(true);
  });

  it("куратор бази знань не бачить персональних даних клієнтів", () => {
    expect(can("kb_curator", "customers:read")).toBe(false);
    expect(can("kb_curator", "kb:write")).toBe(true);
  });

  it("без ролі немає жодного права", () => {
    expect(can(undefined, "orders:read")).toBe(false);
  });

  it("ролі з другим фактором — admin, operator, ops, tech_support", () => {
    const withMfa = BASE_ROLES.filter((r) => r.mfa).map((r) => r.id).sort();
    expect(withMfa).toEqual(["admin", "operator", "ops", "tech_support"]);
  });

  it("кожен тестовий користувач має роль із визначення", () => {
    for (const u of SEED_USERS) expect(BASE_ROLES.some((r) => r.id === u.role)).toBe(true);
  });
});

describe("маскування", () => {
  it("email і телефон не розкривають повні значення", () => {
    expect(maskEmail("taras.koval@example.test")).toBe("t***@example.test");
    expect(maskPhone("+380 67 111 22 33")).not.toContain("67 111 22 33");
    expect(maskPhone("+380 67 111 22 33")).toContain("33");
  });
});

describe("хеш пароля", () => {
  it("SHA-256 відповідає еталону", async () => {
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});
