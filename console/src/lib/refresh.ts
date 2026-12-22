import { useSyncExternalStore } from "react";

// Спільний таймер оновлення: кожні 5 секунд усі розділи перезавантажують свої дані.
// Лічильник «епох» змінюється з тим самим інтервалом, тож індикатор у шапці синхронний з даними.
export const REFRESH_MS = 5000;

let epoch = 0;
const listeners = new Set<() => void>();

if (typeof window !== "undefined") {
  window.setInterval(() => {
    epoch += 1;
    listeners.forEach((l) => l());
  }, REFRESH_MS);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const currentEpoch = () => epoch;

// Компонент перемальовується і перезапитує дані кожні REFRESH_MS. Використовуйте епоху як залежність ефекту.
export function useRefreshEpoch(): number {
  return useSyncExternalStore(subscribe, currentEpoch);
}
