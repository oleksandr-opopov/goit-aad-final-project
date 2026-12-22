import { z } from "zod";

// Правила форми входу. Повідомлення про помилку облікових даних завжди однакові,
// щоб не давати підказку, чи існує email (захист від перелічування користувачів).
export const EMAIL_MAX = 254;
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

export const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, "Введіть email")
    .max(EMAIL_MAX, `Не більше ${EMAIL_MAX} символів`)
    .email("Перевірте формат email, наприклад name@fp.test"),
  password: z
    .string()
    .min(PASSWORD_MIN, `Пароль має містити щонайменше ${PASSWORD_MIN} символів`)
    .max(PASSWORD_MAX, `Не більше ${PASSWORD_MAX} символів`)
    .regex(/[A-Za-zА-Яа-яІіЇїЄєҐґ]/, "Додайте хоча б одну літеру")
    .regex(/[0-9]/, "Додайте хоча б одну цифру"),
});

// Новий пароль має ті самі правила, що й при вході: 12+ символів, літера і цифра.
export const newPasswordSchema = loginSchema.shape.password;

export const mfaSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, "Код має складатися з 6 цифр");

export type LoginInput = z.infer<typeof loginSchema>;

// Політика спроб: після MAX_ATTEMPTS помилок вхід блокується на LOCK_MS (клієнтська копія; сервер теж перевіряє).
export const MAX_ATTEMPTS = 5;
export const LOCK_MS = 5 * 60 * 1000;

export function lockRemainingMs(lockedUntil: number | null, now: number): number {
  return lockedUntil && lockedUntil > now ? lockedUntil - now : 0;
}
