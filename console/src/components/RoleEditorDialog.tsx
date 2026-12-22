import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { PERMISSION_CATALOG, LOCKED_ROLE, type Permission, type RoleDef } from "../auth/roles";
import { api } from "../api/mock";
import { PermissionChecklist } from "./PermissionChecklist";

interface Props {
  role: RoleDef | null; // null — нова роль
  open: boolean;
  actor: string;
  onClose: () => void;
  onSaved: () => void;
}

// Створення або зміна ролі: назва, опис обов'язків, MFA, перелік прав і причина в аудит.
export function RoleEditorDialog({ role, open, actor, onClose, onSaved }: Props) {
  const locked = role?.id === LOCKED_ROLE;
  const [title, setTitle] = useState("");
  const [duties, setDuties] = useState("");
  const [mfa, setMfa] = useState(false);
  const [perms, setPerms] = useState<Permission[]>([]);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  // Стан заповнюємо при відкритті, щоб не тягнути старі значення з попереднього редагування.
  const [openedFor, setOpenedFor] = useState<string | null | undefined>(undefined);
  const key = open ? (role?.id ?? "new") : null;
  if (key !== null && key !== openedFor) {
    setOpenedFor(key);
    setTitle(role?.title ?? "");
    setDuties(role?.duties ?? "");
    setMfa(role?.mfa ?? false);
    setPerms(role?.permissions ?? []);
    setReason("");
    setError(undefined);
  }

  const toggle = (p: Permission) => setPerms((cur) => (cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p]));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (title.trim().length < 3) return setError("Назва ролі — щонайменше 3 символи");
    if (duties.trim().length < 10) return setError("Опишіть обов'язки ролі (щонайменше 10 символів)");
    if (reason.trim().length < 5) return setError("Вкажіть причину зміни (щонайменше 5 символів)");
    setBusy(true);
    try {
      await api.saveRole({ id: role?.id, title, duties, permissions: perms, mfa }, actor, reason.trim());
      toast.add({ title: role ? "Роль оновлено" : "Роль створено", description: title.trim() });
      onSaved();
      onClose();
    } catch (ex) {
      setError((ex as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && !busy && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <form onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle>{role ? `Роль: ${role.title}` : "Нова роль"}</DialogTitle>
            <DialogDescription>Права діють одразу для всіх, хто має цю роль. Зміна записується в аудит.</DialogDescription>
          </DialogHeader>

          {locked && (
            <Alert className="mt-3">
              <AlertDescription>Роль адміністратора незмінна: вона завжди має всі права, щоб не втратити доступ до системи.</AlertDescription>
            </Alert>
          )}

          <FieldGroup className="py-4">
            <Field data-invalid={(!!error && title.trim().length < 3) || undefined}>
              <FieldLabel htmlFor="role-title">Назва</FieldLabel>
              <Input id="role-title" value={title} disabled={locked} onChange={(e) => setTitle(e.target.value)} />
            </Field>
            <Field>
              <FieldLabel htmlFor="role-duties">Що має робити ця роль</FieldLabel>
              <Textarea id="role-duties" rows={3} value={duties} disabled={locked} onChange={(e) => setDuties(e.target.value)} />
              <FieldDescription>Опис видно всім у розділі «Ролі» і в довідці для призначення.</FieldDescription>
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-primary" checked={mfa} disabled={locked} onChange={(e) => setMfa(e.target.checked)} />
              Вимагати другий фактор (MFA) під час входу
            </label>
            <Field>
              <FieldLabel>Права ({perms.length} з {PERMISSION_CATALOG.length})</FieldLabel>
              {locked ? (
                <p className="text-sm text-muted-foreground">Усі права.</p>
              ) : (
                <PermissionChecklist selected={perms} onToggle={toggle} />
              )}
            </Field>
            {!locked && (
              <Field data-invalid={!!error || undefined}>
                <FieldLabel htmlFor="role-reason">Причина зміни</FieldLabel>
                <Textarea id="role-reason" rows={2} maxLength={300} value={reason} aria-invalid={!!error || undefined} onChange={(e) => { setReason(e.target.value); setError(undefined); }} placeholder="Наприклад: команді технічної підтримки потрібен перезапуск сервісів" />
                <FieldError errors={[{ message: error }]} />
              </Field>
            )}
            {locked && error && <FieldError errors={[{ message: error }]} />}
          </FieldGroup>

          <DialogFooter>
            <Button variant="outline" type="button" onClick={onClose} disabled={busy}>Закрити</Button>
            {!locked && (
              <Button type="submit" disabled={busy}>{busy ? "Зберігаємо…" : "Зберегти роль"}</Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
