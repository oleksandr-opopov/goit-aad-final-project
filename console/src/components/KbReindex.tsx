import { useState } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { reindexKbArticle, type KbArticle } from "../api/admin";
import { useAuth } from "../auth/AuthContext";
import { ReasonDialog } from "./ReasonDialog";

// Переіндексація однієї статті: поточний текст із records іде в ChromaDB. Помилку показує діалог причини.
export async function runReindex(doc: Pick<KbArticle, "id" | "title">, actorId: string, reason: string): Promise<void> {
  await reindexKbArticle(doc.id, actorId, reason);
  toast.add({ title: "Переіндексовано", description: doc.title });
}

export function KbReindexButton({ doc, onDone, size = "sm", variant = "outline" }: {
  doc: Pick<KbArticle, "id" | "title">;
  onDone?: () => void;
  size?: "sm" | "default";
  variant?: "outline" | "secondary";
}) {
  const { session } = useAuth();
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant={variant} size={size} onClick={() => setOpen(true)}>Переіндексувати</Button>
      <ReasonDialog
        open={open}
        title="Переіндексувати статтю?"
        description={`«${doc.title}» піде в ChromaDB у поточній версії. Агенти використовуватимуть її після завершення.`}
        confirmLabel="Переіндексувати"
        minReason={8}
        maxReason={200}
        onClose={() => setOpen(false)}
        onConfirm={async (reason) => {
          try {
            await runReindex(doc, session?.userId ?? "", reason);
          } finally {
            onDone?.();
          }
        }}
      />
    </>
  );
}
