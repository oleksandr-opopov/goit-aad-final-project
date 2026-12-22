import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";
import { applyDevPreview } from "./devPreview";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/toast";
import { CurrencyProvider } from "./lib/currency";
import "virtual:pwa-register";

applyDevPreview();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <CurrencyProvider>
      <TooltipProvider>
        <App />
        <Toaster />
      </TooltipProvider>
    </CurrencyProvider>
  </StrictMode>,
);
