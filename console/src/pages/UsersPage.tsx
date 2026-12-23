import { Fragment, useState, useSyncExternalStore } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { CheckIcon } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { accessVersion, effectivePermissions, grantsOf, listRoles, listUsers, roleMfa, roleOfUser, subscribeAccess, usersWithRole } from "../auth/access";
import { PERMISSION_CATALOG, PERMISSION_GROUPS, PERMISSIONS, type Permission, type RoleDef } from "../auth/roles";
import type { ConsoleUser } from "../api/admin";
import { api } from "../api/mock";
import { ReasonDialog } from "../components/ReasonDialog";
import { PermissionChecklist } from "../components/PermissionChecklist";
import { RoleEditorDialog } from "../components/RoleEditorDialog";

type Pending =
  | { kind: "role"; user: ConsoleUser; roleId: string }
  | { kind: "grants"; user: ConsoleUser; draft: Permission[] }
  | { kind: "delete"; role: RoleDef }
  | null;

// Користувачі і ролі. Адміністратор призначає ролі, окремі права і створює власні ролі. Кожна зміна — з причиною в аудит.
export function UsersPage() {
  const { avatarOf, session, can } = useAuth();
  // Права читаються зі сховища; підписка перемальовує сторінку після кожної зміни.
  useSyncExternalStore(subscribeAccess, accessVersion);
  const actor = session?.name ?? "";
  const canManage = can("users:manage");
  const roles = listRoles();
  const titleOf = (id: string) => roles.find((r) => r.id === id)?.title ?? "Без ролі";
  const [pending, setPending] = useState<Pending>(null);
  const [editing, setEditing] = useState<{ role: RoleDef | null } | null>(null);

  const askGrants = (user: ConsoleUser) => {
    const draft = effectivePermissions(user.id);
    setPending({ kind: "grants", user, draft });
  };

  const saveRoleChange = async (reason: string) => {
    if (pending?.kind !== "role") return;
    await api.setUserRole(pending.user.id, pending.roleId, actor, reason);
    toast.add({ title: "Роль змінено", description: `${pending.user.name}: ${titleOf(pending.roleId)}` });
  };

  const saveGrants = async (reason: string) => {
    if (pending?.kind !== "grants") return;
    const { user, draft } = pending;
    const base = new Set(roleOf(user.id)?.permissions ?? []);
    const want = new Set(draft);
    const add = PERMISSIONS.filter((p) => want.has(p) && !base.has(p));
    const remove = PERMISSIONS.filter((p) => base.has(p) && !want.has(p));
    await api.setUserGrants(user.id, add, remove, actor, reason);
    toast.add({ title: "Права оновлено", description: `${user.name}: +${add.length} / −${remove.length}` });
  };

  const deleteRole = async (reason: string) => {
    if (pending?.kind !== "delete") return;
    await api.deleteRole(pending.role.id, actor, reason);
    toast.add({ title: "Роль видалено", description: pending.role.title });
  };

  function roleOf(userId: string): RoleDef | undefined {
    return roles.find((r) => r.id === roleOfUser(userId));
  }

  return (
    <Tabs defaultValue="users" className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Користувачі і ролі</h1>
        <p className="text-sm text-muted-foreground">Роль — набір прав для типової роботи. Окремі права додаються або забираються у конкретної людини.</p>
      </div>
      <TabsList>
        <TabsTrigger value="users">Користувачі</TabsTrigger>
        <TabsTrigger value="roles">Ролі</TabsTrigger>
        <TabsTrigger value="matrix">Матриця прав</TabsTrigger>
      </TabsList>

      <TabsContent value="users">
        <Card>
          <CardHeader>
            <CardTitle>Призначення</CardTitle>
            <CardDescription>{canManage ? "Змініть роль або додайте окремі права. Свою роль змінити не можна, щоб не втратити доступ." : "Перегляд. Змінювати доступи може лише адміністратор."}</CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Користувач</TableHead>
                  <TableHead>Роль</TableHead>
                  <TableHead>Другий фактор</TableHead>
                  <TableHead>Окремі права</TableHead>
                  {canManage && <TableHead className="text-right">Права</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {listUsers().map((u) => {
                  const rid = roleOfUser(u.id);
                  const g = grantsOf(u.id);
                  const mfa = roleMfa(rid);
                  const self = u.id === session?.userId;
                  return (
                    <TableRow key={u.id}>
                      <TableCell>
                        <div className="flex items-center gap-3">
                          <Avatar className="size-9">
                            {avatarOf(u.id) && <AvatarImage src={avatarOf(u.id)} alt="" />}
                            <AvatarFallback className="text-xs">{u.name.split(" ").map((w) => w[0]).slice(0, 2).join("")}</AvatarFallback>
                          </Avatar>
                          <div className="flex flex-col">
                            <span className="font-medium">{u.name}{self && <span className="ml-2 text-xs text-muted-foreground">це ви</span>}</span>
                            <span className="font-mono text-xs text-muted-foreground">{u.email}</span>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Select
                          value={rid}
                          disabled={!canManage || self}
                          onValueChange={(v) => v && v !== rid && setPending({ kind: "role", user: u, roleId: v })}
                          items={roles.map((r) => ({ value: r.id, label: r.title }))}
                        >
                          <SelectTrigger size="sm" className="w-56" aria-label={`Роль: ${u.name}`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {roles.map((r) => <SelectItem key={r.id} value={r.id}>{r.title}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </TableCell>
                      <TableCell>
                        {mfa ? <Badge variant="outline" className="border-success/30 text-success">обов'язковий</Badge> : <span className="text-muted-foreground">ні</span>}
                      </TableCell>
                      <TableCell className="tabular-nums text-sm">
                        {g.add.length || g.remove.length ? (
                          <span>
                            {g.add.length > 0 && <span className="text-success">+{g.add.length}</span>}
                            {g.add.length > 0 && g.remove.length > 0 && " · "}
                            {g.remove.length > 0 && <span className="text-destructive">−{g.remove.length}</span>}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      {canManage && (
                        <TableCell className="text-right">
                          <Button size="sm" variant="outline" disabled={rid === "admin" && self} onClick={() => askGrants(u)}>Права</Button>
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </TabsContent>

      <TabsContent value="roles">
        <Card>
          <CardHeader>
            <CardTitle>Ролі</CardTitle>
            <CardDescription>Базові ролі можна змінити, але не видалити. Власні ролі створює адміністратор.</CardDescription>
            {canManage && (
              <CardAction>
                <Button onClick={() => setEditing({ role: null })}>Нова роль</Button>
              </CardAction>
            )}
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-2">
            {roles.map((r) => (
              <div key={r.id} className="flex flex-col gap-3 rounded-xl border p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{r.title}</span>
                  <Badge variant="secondary">{r.builtIn ? "базова" : "власна"}</Badge>
                  {r.mfa && <Badge variant="outline" className="border-success/30 text-success">MFA</Badge>}
                  <span className="ml-auto text-xs text-muted-foreground tabular-nums">людей: {usersWithRole(r.id).length}</span>
                </div>
                <p className="text-sm text-muted-foreground">{r.duties}</p>
                <div className="flex flex-col gap-1 text-sm">
                  <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Може ({r.permissions.length})</span>
                  <ul className="flex flex-col gap-1">
                    {r.permissions.map((p) => (
                      <li key={p} className="flex gap-2">
                        <CheckIcon className="mt-0.5 size-3.5 shrink-0 text-success" />
                        <span><span className="font-mono text-xs">{p}</span> — {PERMISSION_CATALOG.find((x) => x.id === p)?.allows}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                {canManage && (
                  <div className="mt-auto flex flex-wrap justify-end gap-2 pt-2">
                    {!r.builtIn && (
                      <Button variant="ghost" size="sm" onClick={() => setPending({ kind: "delete", role: r })}>Видалити</Button>
                    )}
                    <Button variant="outline" size="sm" onClick={() => setEditing({ role: r })}>
                      {r.id === "admin" ? "Переглянути" : "Редагувати"}
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      </TabsContent>

      <TabsContent value="matrix">
        <Card>
          <CardHeader>
            <CardTitle>Матриця прав</CardTitle>
            <CardDescription>Що має кожна роль. Для огляду: зміни — у вкладці «Ролі».</CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="min-w-72">Право</TableHead>
                  {roles.map((r) => (
                    <TableHead key={r.id} className="text-center whitespace-normal">{r.title}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {PERMISSION_GROUPS.map((group) => (
                  <Fragment key={group}>
                    <TableRow className="bg-muted/40 hover:bg-muted/40">
                      <TableCell colSpan={roles.length + 1} className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{group}</TableCell>
                    </TableRow>
                    {PERMISSION_CATALOG.filter((p) => p.group === group).map((p) => (
                      <TableRow key={p.id}>
                        <TableCell className="whitespace-normal">
                          <span className="font-mono text-xs">{p.id}</span>
                          <span className="block text-xs text-muted-foreground">{p.allows}</span>
                        </TableCell>
                        {roles.map((r) => (
                          <TableCell key={r.id} className="text-center">
                            {r.permissions.includes(p.id) ? <CheckIcon className="mx-auto size-4 text-success" aria-label="так" /> : <span className="text-muted-foreground">—</span>}
                          </TableCell>
                        ))}
                      </TableRow>
                    ))}
                  </Fragment>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </TabsContent>

      <ReasonDialog
        open={pending?.kind === "role"}
        title={pending?.kind === "role" ? `Змінити роль: ${pending.user.name}` : ""}
        description={pending?.kind === "role" ? `${titleOf(roleOfUser(pending.user.id))} → ${titleOf(pending.roleId)}. Права змінюються одразу.` : ""}
        confirmLabel="Призначити роль"
        onClose={() => setPending(null)}
        onConfirm={async (reason) => { await saveRoleChange(reason); setPending(null); }}
      />

      <ReasonDialog
        open={pending?.kind === "grants"}
        title={pending?.kind === "grants" ? `Окремі права: ${pending.user.name}` : ""}
        description={pending?.kind === "grants" ? `Роль «${titleOf(roleOfUser(pending.user.id))}» дає базовий набір. Тут можна додати або прибрати окремі права.` : ""}
        confirmLabel="Зберегти права"
        extra={
          pending?.kind === "grants" ? (
            <PermissionChecklist
              selected={pending.draft}
              inherited={roleOf(pending.user.id)?.permissions}
              onToggle={(p) => setPending((cur) => (cur?.kind === "grants" ? { ...cur, draft: cur.draft.includes(p) ? cur.draft.filter((x) => x !== p) : [...cur.draft, p] } : cur))}
            />
          ) : null
        }
        onClose={() => setPending(null)}
        onConfirm={async (reason) => { await saveGrants(reason); setPending(null); }}
      />

      <ReasonDialog
        open={pending?.kind === "delete"}
        title={pending?.kind === "delete" ? `Видалити роль «${pending.role.title}»` : ""}
        description="Видалити можна лише роль без призначених людей."
        confirmLabel="Видалити роль"
        destructive
        onClose={() => setPending(null)}
        onConfirm={async (reason) => { await deleteRole(reason); setPending(null); }}
      />

      <RoleEditorDialog
        role={editing?.role ?? null}
        open={!!editing}
        actor={actor}
        onClose={() => setEditing(null)}
        onSaved={() => undefined}
      />
    </Tabs>
  );
}

