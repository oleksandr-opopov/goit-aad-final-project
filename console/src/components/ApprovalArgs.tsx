import { useState } from "react";
import { Link } from "react-router-dom";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

// Підписи для аргументів дій агентів. Невідомий ключ показується як є, з пробілами замість «_».
const ARG_LABEL: Record<string, string> = {
  city: "Місто",
  hotel: "Готель",
  nights: "Ночей",
  total_eur: "Сума, EUR",
  amount_eur: "Сума повернення, EUR",
  booking_id: "Бронювання",
};

function formatValue(key: string, value: unknown): string {
  if (typeof value === "number") {
    const n = value.toLocaleString("uk-UA");
    return key.endsWith("_eur") ? `${n} €` : n;
  }
  return String(value);
}

// Аргументи дії: за замовчуванням — читабельні картки; перемикач показує сирі дані (JSON) як є.
export function ApprovalArgs({ args }: { args: Record<string, unknown> }) {
  const [mode, setMode] = useState<"visual" | "raw">("visual");
  const entries = Object.entries(args);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-medium">Аргументи дії</h3>
        <ToggleGroup
          value={[mode]}
          onValueChange={(v) => v[0] && setMode(v[0] as "visual" | "raw")}
          variant="outline"
          size="sm"
          aria-label="Вигляд аргументів"
        >
          <ToggleGroupItem value="visual" aria-label="Візуальна частина">Візуально</ToggleGroupItem>
          <ToggleGroupItem value="raw" aria-label="Сирі дані">Сирі дані</ToggleGroupItem>
        </ToggleGroup>
      </div>

      {mode === "visual" ? (
        entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">Агент не передав аргументів.</p>
        ) : (
          <dl className="grid grid-cols-2 gap-2">
            {entries.map(([key, value]) => (
              <div key={key} className="flex flex-col gap-1 rounded-xl bg-muted/60 p-3">
                <dt className="text-xs text-muted-foreground">{ARG_LABEL[key] ?? key.replace(/_/g, " ")}</dt>
                <dd className="truncate font-medium tabular-nums">
                  {key === "booking_id" ? (
                    <Link to={`/orders/${String(value)}`} className="underline-offset-4 hover:underline">{String(value)}</Link>
                  ) : (
                    formatValue(key, value)
                  )}
                </dd>
              </div>
            ))}
          </dl>
        )
      ) : (
        <pre className="overflow-x-auto rounded-lg bg-muted p-3 font-mono text-xs">{JSON.stringify(args, null, 2)}</pre>
      )}
    </div>
  );
}
