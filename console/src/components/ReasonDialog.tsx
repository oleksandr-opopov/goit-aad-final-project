import { useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";

interface Props {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  confirmText?: string; // якщо задано — користувач має ввести цей текст (для руйнівних дій)
  extra?: ReactNode; // додаткові поля над причиною (наприклад, вибір цілі бекапу)
  disabled?: boolean;
  minReason?: number; // межі причини: за замовчуванням 5–300 (як у погодженнях), для бази знань — 8–200
  maxReason?: number;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}

// Дія з обов'язковою причиною, яка піде в журнал аудиту. Причина: 5–300 символів (як у погодженнях).
export function ReasonDialog({ open, title, description, confirmLabel, destructive, confirmText, extra, disabled, minReason = 5, maxReason = 300, onClose, onConfirm }: Props) {
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setReason("");
    setTyped("");
    setError(undefined);
  };
  const close = () => {
    if (busy) return;
    reset();
    onClose();
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const r = reason.trim();
    if (r.length < minReason) return setError(r ? `Щонайменше ${minReason} символів` : "Вкажіть причину");
    if (confirmText && typed.trim() !== confirmText) return setError(`Введіть «${confirmText}» для підтвердження`);
    setBusy(true);
    try {
      await onConfirm(r);
      reset();
      onClose();
    } catch (ex) {
      toast.add({ title: "Не вдалося виконати дію", description: (ex as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && close()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <FieldGroup className="py-4">
            {extra}
            {confirmText && (
              <Field data-invalid={!!error || undefined}>
                <FieldLabel htmlFor="reason-confirm">Підтвердження</FieldLabel>
                <Input id="reason-confirm" value={typed} placeholder={confirmText} onChange={(e) => { setTyped(e.target.value); setError(undefined); }} />
                <FieldDescription>Введіть «{confirmText}» точно так, як показано.</FieldDescription>
              </Field>
            )}
            <Field data-invalid={!!error || undefined}>
              <FieldLabel htmlFor="reason-text">Причина</FieldLabel>
              <Textarea
                id="reason-text"
                rows={3}
                maxLength={maxReason}
                value={reason}
                aria-invalid={!!error || undefined}
                placeholder="Наприклад: зависання черги, перезапуск після оновлення"
                onChange={(e) => { setReason(e.target.value); setError(undefined); }}
              />
              <FieldDescription>{reason.length}/300 · записується в журнал аудиту разом з вашим ім'ям</FieldDescription>
              <FieldError errors={[{ message: error }]} />
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button variant="outline" type="button" onClick={close} disabled={busy}>Скасувати</Button>
            <Button type="submit" variant={destructive ? "destructive" : "default"} disabled={busy || disabled}>
              {busy ? "Виконуємо…" : confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
