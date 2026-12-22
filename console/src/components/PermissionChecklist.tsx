import { PERMISSION_CATALOG, PERMISSION_GROUPS, type Permission } from "../auth/roles";

// Права, згруповані за розділами. Під кожним правом — що саме воно дозволяє.
// `inherited` — право, яке вже є в ролі; позначається окремо, щоб було видно, що йде від ролі, а що окремо.
export function PermissionChecklist({
  selected,
  inherited,
  onToggle,
}: {
  selected: Permission[];
  inherited?: Permission[];
  onToggle: (p: Permission) => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      {PERMISSION_GROUPS.map((group) => (
        <fieldset key={group} className="flex flex-col gap-2">
          <legend className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{group}</legend>
          {PERMISSION_CATALOG.filter((p) => p.group === group).map((p) => (
            <label key={p.id} className="flex items-start gap-3 rounded-lg p-2 text-sm hover:bg-muted/60">
              <input
                type="checkbox"
                className="mt-1 size-4 accent-primary"
                checked={selected.includes(p.id)}
                onChange={() => onToggle(p.id)}
              />
              <span className="flex flex-col">
                <span>
                  <span className="font-mono text-xs">{p.id}</span>
                  {inherited?.includes(p.id) && <span className="ml-2 text-xs text-muted-foreground">від ролі</span>}
                </span>
                <span className="text-muted-foreground">{p.allows}</span>
              </span>
            </label>
          ))}
        </fieldset>
      ))}
    </div>
  );
}
