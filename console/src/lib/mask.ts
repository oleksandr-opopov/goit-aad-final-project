// Маски для відображення. Бекенд (gateway, PII-guard) замінює персональні дані на мітки виду [EMAIL_REDACTED];
// у інтерфейсі показуємо зрозумілу маску, а не службовий токен.
const TOKEN = /\[(EMAIL|PHONE|IBAN|CARD|IPN|PASSPORT)_REDACTED\]/g;

const SHOWN: Record<string, string> = {
  EMAIL: "•••@•••",
  PHONE: "+380 ••• •••",
  IBAN: "UA•• •••• ••••",
  CARD: "•••• •••• •••• ••••",
  IPN: "••••••••••",
  PASSPORT: "•• ••••••",
};

export function showMasked(text: string): string {
  return text.replace(TOKEN, (_match, kind: string) => SHOWN[kind] ?? "••••");
}
