import { useSyncExternalStore } from "react";

// Єдиний часовий пояс для всього інтерфейсу. Вибирається у шапці поруч з валютою і зберігається в браузері.
export const TIME_ZONES = [
  { value: "Europe/Kyiv", label: "Київ" },
  { value: "Europe/Warsaw", label: "Варшава" },
  { value: "Europe/Berlin", label: "Берлін" },
  { value: "Europe/London", label: "Лондон" },
  { value: "UTC", label: "UTC" },
] as const;
export type TimeZoneId = (typeof TIME_ZONES)[number]["value"];

const KEY = "fp-display-timezone";
const DEFAULT: TimeZoneId = "Europe/Kyiv";
const storage: Storage | null = typeof localStorage !== "undefined" ? localStorage : null;

function read(): TimeZoneId {
  const v = storage?.getItem(KEY);
  return TIME_ZONES.some((z) => z.value === v) ? (v as TimeZoneId) : DEFAULT;
}

let zone: TimeZoneId = read();
const listeners = new Set<() => void>();

export function currentZone(): TimeZoneId {
  return zone;
}

export function setZone(next: TimeZoneId): void {
  zone = next;
  storage?.setItem(KEY, next);
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useTimeZone(): TimeZoneId {
  return useSyncExternalStore(subscribe, currentZone);
}

// Опції для Intl/toLocale: додаємо до кожного форматування дати і часу.
export const zoneOpt = (): { timeZone: TimeZoneId } => ({ timeZone: zone });
