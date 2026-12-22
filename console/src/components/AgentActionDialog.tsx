import { zoneOpt } from "@/lib/time";
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import type { AgentAction } from "../api/types";
import { formatSeconds } from "@/lib/duration";
import { StatusTag } from "./StatusTag";
import { isFailed } from "./ActionBar";

interface Props {
  list: AgentAction[] | null; // дії, які можна гортати (усі 60 або лише невдалі)
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
}

// Одна дія агента: що запитали, які кроки пройшли, де і чому зупинилося. Гортання — по списку, з якого відкрили.
export function AgentActionDialog({ list, index, onIndexChange, onClose }: Props) {
  const action = list?.[index];
  const dt = action && new Date(action.ts);

  return (
    <Dialog open={!!action} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-xl">
        {action && dt && list && (
          <>
            <DialogHeader>
              <DialogTitle className="font-mono">{action.agentId}</DialogTitle>
              <DialogDescription>
                {dt.toLocaleString("uk-UA", zoneOpt())} · дія {index + 1} з {list.length}
              </DialogDescription>
            </DialogHeader>

            <div className="flex flex-col gap-4 text-sm">
              <div className="flex flex-wrap items-center gap-3">
                <StatusTag kind="stop" value={action.outcome} />
                <span className="text-muted-foreground tabular-nums">тривалість {formatSeconds(action.durationMs)} · кроків {action.steps.length}</span>
              </div>

              <div className="rounded-lg bg-muted/60 p-3">
                <p className="text-xs text-muted-foreground">Запит</p>
                <p className="mt-1">{action.input}</p>
              </div>

              <div className="flex flex-col gap-2">
                <h3 className="font-medium">Кроки</h3>
                <ol className="flex flex-col gap-2">
                  {action.steps.map((s, k) => (
                    <li key={k} className="flex items-start gap-3 rounded-lg border p-3">
                      <span className={s.ok ? "mt-0.5 text-health-ok" : "mt-0.5 text-health-down"}>
                        {s.ok ? <CheckIcon className="size-4" /> : <XIcon className="size-4" />}
                      </span>
                      <div className="flex flex-1 flex-col gap-1">
                        <div className="flex justify-between gap-3">
                          <span className="font-medium">{k + 1}. {s.name}</span>
                          <span className="tabular-nums text-muted-foreground">{formatSeconds(s.ms)}</span>
                        </div>
                        {s.note && <p className="text-sm text-muted-foreground">{s.note}</p>}
                      </div>
                    </li>
                  ))}
                </ol>
              </div>

              {action.error && isFailed(action.outcome) && (
                <Alert variant="destructive">
                  <AlertTitle>Чому не вдалося</AlertTitle>
                  <AlertDescription>{action.error}</AlertDescription>
                </Alert>
              )}
            </div>

            <DialogFooter className="sm:justify-between">
              <div className="flex gap-2">
                <Button variant="outline" disabled={index <= 0} onClick={() => onIndexChange(index - 1)}>
                  <ChevronLeftIcon data-icon="inline-start" />
                  Попередня
                </Button>
                <Button variant="outline" disabled={index >= list.length - 1} onClick={() => onIndexChange(index + 1)}>
                  Наступна
                  <ChevronRightIcon data-icon="inline-end" />
                </Button>
              </div>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
