import { SEED_USERS } from "./auth/users";

// Лише для розробки: ?as=<роль> підставляє сесію для скріншотів. У збірці продакшену вимикається (import.meta.env.DEV).
export function applyDevPreview(): void {
  if (!import.meta.env.DEV) return;
  const role = new URLSearchParams(window.location.search).get("as");
  if (!role) return;
  const user = SEED_USERS.find((u) => u.role === role);
  if (!user) return;
  sessionStorage.setItem("fp-console-session", JSON.stringify({ userId: user.id, name: user.name, email: user.email, role: user.role, signedInAt: Date.now() }));
}
