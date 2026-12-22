import { useEffect, useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { AppWindowIcon, LockIcon, ShieldCheckIcon } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { loginSchema, lockRemainingMs, mfaSchema } from "../auth/validation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

type Errors = Record<string, string | undefined>;

// Помилки zod → поля форми. Показуємо першу помилку на поле.
function fieldErrors(issues: { path: PropertyKey[]; message: string }[]): Errors {
  const out: Errors = {};
  for (const i of issues) {
    const key = String(i.path[0] ?? "");
    out[key] ??= i.message;
  }
  return out;
}

export function LoginPage() {
  const { session, login, verifyMfa, pendingMfa, cancelMfa, lockedUntil } = useAuth();
  const navigate = useNavigate();
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [capsOn, setCapsOn] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [notice] = useState(() => {
    const n = sessionStorage.getItem("fp-console-notice");
    sessionStorage.removeItem("fp-console-notice");
    return n;
  });

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  if (session) return <Navigate to="/" replace />;

  const locked = lockRemainingMs(lockedUntil, now);
  const lockMin = Math.ceil(locked / 60000);
  const roleTitle = pendingMfa?.role === "admin" ? "Адміністратор" : pendingMfa?.role === "operator" ? "HITL-оператор" : "Чергове";

  const onLogin = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const parsed = loginSchema.safeParse({ email: fd.get("email"), password: fd.get("password") });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    setFormError(null);
    setSubmitting(true);
    const r = await login(parsed.data.email, parsed.data.password);
    setSubmitting(false);
    if (!r.ok) setFormError(r.error);
  };

  const onMfa = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get("code") ?? "");
    const parsed = mfaSchema.safeParse(code);
    if (!parsed.success) {
      setErrors({ code: parsed.error.issues[0].message });
      return;
    }
    setErrors({});
    setFormError(null);
    setSubmitting(true);
    const r = await verifyMfa(code);
    setSubmitting(false);
    if (!r.ok) setFormError(r.error);
    else navigate("/", { replace: true });
  };

  return (
    <div className="grid min-h-svh place-items-center p-4">
      <Card className="glass w-full max-w-md shadow-lift">
        <CardHeader className="items-center text-center">
          <div className="mb-1 grid size-11 place-items-center rounded-xl bg-primary text-primary-foreground">
            <AppWindowIcon />
          </div>
          <CardTitle className="text-xl">Travel Automation Console</CardTitle>
          <CardDescription>Вхід для співробітників</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {notice && (
            <Alert>
              <AlertDescription>{notice}</AlertDescription>
            </Alert>
          )}
          {locked > 0 && (
            <Alert variant="destructive">
              <AlertTitle>Вхід тимчасово заблоковано</AlertTitle>
              <AlertDescription>Спробуйте через {lockMin} хв.</AlertDescription>
            </Alert>
          )}
          {formError && locked === 0 && (
            <Alert variant="destructive" role="alert">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}

          {!pendingMfa ? (
            <form onSubmit={onLogin} noValidate autoComplete="on">
              <FieldGroup>
                <Field data-invalid={!!errors.email || undefined} data-disabled={locked > 0 || undefined}>
                  <FieldLabel htmlFor="email">Email робочої пошти</FieldLabel>
                  <Input
                    id="email"
                    name="email"
                    type="email"
                    inputMode="email"
                    autoComplete="username"
                    autoFocus
                    placeholder="name@fp.test"
                    aria-invalid={!!errors.email || undefined}
                    disabled={locked > 0 || submitting}
                  />
                  <FieldError errors={[{ message: errors.email }]} />
                </Field>
                <Field data-invalid={!!errors.password || undefined} data-disabled={locked > 0 || undefined}>
                  <FieldLabel htmlFor="password">Пароль</FieldLabel>
                  <Input
                    id="password"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    aria-invalid={!!errors.password || undefined}
                    disabled={locked > 0 || submitting}
                    onKeyUp={(e) => setCapsOn(e.getModifierState("CapsLock"))}
                  />
                  <FieldDescription>
                    {capsOn ? <span className="text-warning">Увімкнено Caps Lock</span> : "Мінімум 12 символів, літери і цифри"}
                  </FieldDescription>
                  <FieldError errors={[{ message: errors.password }]} />
                </Field>
                <FieldDescription>Сесія закривається після 30 хв неактивності.</FieldDescription>
                <Button type="submit" className="w-full" size="lg" disabled={locked > 0 || submitting}>
                  {submitting ? "Перевірка…" : "Увійти"}
                </Button>
              </FieldGroup>
            </form>
          ) : (
            <form onSubmit={onMfa} noValidate>
              <FieldGroup>
                <Alert>
                  <ShieldCheckIcon />
                  <AlertTitle>Потрібен другий фактор</AlertTitle>
                  <AlertDescription>Для ролі «{roleTitle}» введіть код з додатка автентифікації.</AlertDescription>
                </Alert>
                <Field data-invalid={!!errors.code || undefined}>
                  <FieldLabel htmlFor="code">Код з додатка</FieldLabel>
                  <Input
                    id="code"
                    name="code"
                    inputMode="numeric"
                    maxLength={6}
                    autoComplete="one-time-code"
                    autoFocus
                    placeholder="000000"
                    aria-invalid={!!errors.code || undefined}
                    disabled={submitting}
                  />
                  <FieldError errors={[{ message: errors.code }]} />
                </Field>
                <Button type="submit" className="w-full" size="lg" disabled={submitting}>Підтвердити</Button>
                <Button type="button" variant="ghost" className="w-full" onClick={() => { cancelMfa(); setFormError(null); setErrors({}); }}>
                  Назад
                </Button>
              </FieldGroup>
            </form>
          )}

          <p className="flex items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
            <LockIcon className="size-3" />
            Тестовий стенд. Облікові дані для розробки — у CREDENTIALS.md.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
