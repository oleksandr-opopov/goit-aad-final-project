// Лише для розробки: ?as=<роль> підставляє сесію для скріншотів. У збірці продакшену вимикається (import.meta.env.DEV).
// Ідентифікатори — з міграції records (console_users). Роль і ім'я сесія перечитає з records при старті.
const SEED_ID_BY_ROLE: Record<string, string> = {
  admin: "u-admin",
  operator: "u-op",
  support: "u-sup",
  kb_curator: "u-kb",
  analyst: "u-an",
  ops: "u-ops",
  tech_support: "u-tech",
};

export function applyDevPreview(): void {
  if (!import.meta.env.DEV) return;
  const role = new URLSearchParams(window.location.search).get("as");
  const userId = role ? SEED_ID_BY_ROLE[role] : undefined;
  if (!role || !userId) return;
  sessionStorage.setItem("fp-console-session", JSON.stringify({ userId, name: "", email: "", role, signedInAt: Date.now() }));
}
