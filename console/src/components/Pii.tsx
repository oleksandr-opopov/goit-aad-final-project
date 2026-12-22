import { LockIcon } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

// Персональні дані завжди замасковані за замовчуванням. Розкриття йде через причину і запис в аудит (DESIGN.md §4).
export function Pii({ value, masked, label }: { value: string; masked: boolean; label: string }) {
  if (!masked) return <span>{value}</span>;
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex items-center gap-1 text-muted-foreground" />}>
        <LockIcon data-icon="inline-start" />
        {value}
      </TooltipTrigger>
      <TooltipContent>{`${label}: приховано. Відкрити можна з причиною.`}</TooltipContent>
    </Tooltip>
  );
}
