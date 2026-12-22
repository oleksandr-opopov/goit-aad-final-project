import { zoneOpt } from "@/lib/time";
import { useState, type FormEvent } from "react";
import { UploadIcon } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { newPasswordSchema } from "../auth/validation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";

// Зміна пароля поточного користувача. Поточний пароль перевіряється, новий — за тими ж правилами, що й при вході.
export function ChangePasswordDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { changePassword } = useAuth();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setCurrent(""); setNext(""); setRepeat(""); setErrors({}); setFormError(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const nextErrors: Record<string, string> = {};
    if (!current) nextErrors.current = "Введіть поточний пароль";
    const parsed = newPasswordSchema.safeParse(next);
    if (!parsed.success) nextErrors.next = parsed.error.issues[0].message;
    if (repeat !== next) nextErrors.repeat = "Паролі не збігаються";
    setErrors(nextErrors);
    setFormError(null);
    if (Object.keys(nextErrors).length) return;

    setBusy(true);
    const res = await changePassword(current, next);
    setBusy(false);
    if (!res.ok) {
      setFormError(res.error);
      return;
    }
    toast.add({ title: "Пароль змінено", description: "Наступний вхід — з новим паролем" });
    reset();
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) reset(); onOpenChange(v); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Змінити пароль</DialogTitle>
          <DialogDescription>Пароль: мінімум 12 символів, хоча б одна літера і одна цифра.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate>
          <FieldGroup>
            <Field data-invalid={!!errors.current || undefined}>
              <FieldLabel htmlFor="pw-current">Поточний пароль</FieldLabel>
              <Input id="pw-current" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} aria-invalid={!!errors.current || undefined} />
              <FieldError>{errors.current}</FieldError>
            </Field>
            <Field data-invalid={!!errors.next || undefined}>
              <FieldLabel htmlFor="pw-next">Новий пароль</FieldLabel>
              <Input id="pw-next" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} aria-invalid={!!errors.next || undefined} />
              <FieldDescription>Не можна повторювати поточний пароль.</FieldDescription>
              <FieldError>{errors.next}</FieldError>
            </Field>
            <Field data-invalid={!!errors.repeat || undefined}>
              <FieldLabel htmlFor="pw-repeat">Повторіть новий пароль</FieldLabel>
              <Input id="pw-repeat" type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} aria-invalid={!!errors.repeat || undefined} />
              <FieldError>{errors.repeat}</FieldError>
            </Field>
            {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
          </FieldGroup>
          <DialogFooter className="mt-4">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Скасувати</Button>
            <Button type="submit" disabled={busy}>{busy ? "Зберігаємо…" : "Змінити пароль"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// Перетворює фото на квадрат 256×256 (центральна обрізка) і віддає JPEG-файл. Сервер рахує хеш від цих байтів.
export function imageFileToJpegBlob(file: File): Promise<Blob> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/")) return reject(new Error("Потрібен файл зображення"));
    const img = new Image();
    const src = URL.createObjectURL(file);
    img.onload = () => {
      const side = Math.min(img.width, img.height);
      const canvas = document.createElement("canvas");
      canvas.width = 256;
      canvas.height = 256;
      const ctx = canvas.getContext("2d");
      if (!ctx) return reject(new Error("Браузер не дозволяє обробити зображення"));
      ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 256, 256);
      URL.revokeObjectURL(src);
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Не вдалося стиснути зображення"))), "image/jpeg", 0.85);
    };
    img.onerror = () => {
      URL.revokeObjectURL(src);
      reject(new Error("Не вдалося прочитати зображення"));
    };
    img.src = src;
  });
}

// Аватар: історія власних фото профілю (без чужих облич), завантаження нового і повернення до попереднього.
export function AvatarDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { session, avatarOf, avatarHistory, uploadAvatar, selectAvatar } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const userId = session?.userId ?? "";
  const current = avatarOf(userId);
  const history = avatarHistory(userId);
  const initials = session?.name.split(" ").map((w) => w[0]).slice(0, 2).join("") ?? "?";

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      const blob = await imageFileToJpegBlob(file);
      await uploadAvatar(blob);
      toast.add({ title: "Аватар оновлено", description: "Файл збережено в assets і зареєстровано в Postgres" });
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не вдалося завантажити фото");
    } finally {
      setBusy(false);
    }
  };

  const pick = async (sha256: string) => {
    setError(null);
    try {
      await selectAvatar(sha256);
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не вдалося вибрати аватар");
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) setError(null); onOpenChange(v); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Аватар</DialogTitle>
          <DialogDescription>Завантажте фото або поверніться до попереднього. Зображення обріжеться до квадрата 256×256.</DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-4">
          <Avatar className="size-20">
            {current && <AvatarImage src={current} alt="Поточний аватар" />}
            <AvatarFallback className="bg-primary text-lg text-primary-foreground">{initials}</AvatarFallback>
          </Avatar>
          <label className={cn("inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium hover:bg-accent", busy && "pointer-events-none opacity-60")}>
            <UploadIcon className="size-4" />
            {busy ? "Завантажуємо…" : "Завантажити фото"}
            <input type="file" accept="image/*" className="sr-only" disabled={busy} onChange={(e) => onFile(e.target.files?.[0])} />
          </label>
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium">Ваші фото</span>
          {history.length === 0 ? (
            <p className="text-sm text-muted-foreground">Історії ще немає: фото призначається автоматично.</p>
          ) : (
            <div className="grid grid-cols-4 gap-3 sm:grid-cols-5">
              {history.map((item) => (
                <button
                  key={item.sha256}
                  type="button"
                  title={`${item.source === "upload" ? "Завантажено" : "Стандартне"} · ${new Date(item.createdAt).toLocaleString("uk-UA", zoneOpt())}`}
                  aria-label={`Обрати фото ${item.sha256.slice(0, 8)}`}
                  aria-pressed={item.isCurrent}
                  onClick={() => pick(item.sha256)}
                  className={cn("rounded-full p-0.5 ring-2 transition", item.isCurrent ? "ring-primary" : "ring-transparent hover:ring-border")}
                >
                  <Avatar className="size-full">
                    <AvatarImage src={item.url} alt="" />
                    <AvatarFallback>{initials}</AvatarFallback>
                  </Avatar>
                </button>
              ))}
            </div>
          )}
        </div>

        <DialogFooter className="mt-2">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Закрити</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
