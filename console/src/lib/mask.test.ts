import { describe, expect, it } from "vitest";
import { showMasked } from "./mask";

describe("showMasked", () => {
  it("замінює службові мітки на маску", () => {
    expect(showMasked("Контакт: [EMAIL_REDACTED]")).toBe("Контакт: •••@•••");
    expect(showMasked("[PHONE_REDACTED]")).toBe("+380 ••• •••");
  });

  it("залишає звичайний текст без змін", () => {
    expect(showMasked("Оплата пройшла з другої спроби")).toBe("Оплата пройшла з другої спроби");
  });

  it("невідомий тип показує загальну маску", () => {
    expect(showMasked("[SOMETHING_REDACTED]")).toBe("[SOMETHING_REDACTED]");
  });
});
