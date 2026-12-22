import { useState } from "react";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { toast } from "@/components/ui/toast";
import { api } from "../api/mock";
import type { KbDoc } from "../api/types";
import { useAuth } from "../auth/AuthContext";

// Переіндексація одного документа. Діалог закривається одразу після підтвердження,
// далі нотифікація показує хід процесу і результат (одна картка тосту: завантаження → успіх або помилка).
export function runReindex(doc: Pick<KbDoc, "id" | "title">, actor: string): Promise<{ chunks: number; seconds: number }> {
  return toast.promise(api.reindexKb(doc.id, actor), {
    loading: { title: "Переіндексування…", description: doc.title },
    success: (r) => ({ title: "Переіндексовано", description: `${doc.title}: ${r.chunks} фрагментів за ${r.seconds} с` }),
    error: (err) => ({ title: "Переіндексування не вдалося", description: err instanceof Error ? err.message : "Спробуйте ще раз" }),
  });
}

export function KbReindexButton({ doc, onDone, size = "sm", variant = "outline" }: {
  doc: Pick<KbDoc, "id" | "title">;
  onDone?: () => void;
  size?: "sm" | "default";
  variant?: "outline" | "secondary";
}) {
  const { session } = useAuth();
  const [open, setOpen] = useState(false);
  const actor = session?.name ?? "система";

  const confirm = () => {
    setOpen(false);
    runReindex(doc, actor).finally(() => onDone?.());
  };

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <Button variant={variant} size={size} onClick={() => setOpen(true)}>Переіндексувати</Button>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Переіндексувати документ?</AlertDialogTitle>
          <AlertDialogDescription>Документ «{doc.title}» буде перероблено. Агенти використовуватимуть нові фрагменти після завершення.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Скасувати</AlertDialogCancel>
          <AlertDialogAction onClick={confirm}>Так</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
