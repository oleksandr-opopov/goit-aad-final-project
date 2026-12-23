import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { adminProxy } from "./vite-plugins/adminProxy";
import { avatarStore } from "./vite-plugins/avatarStore";

// PWA: офлайн-оболонка і встановлення на робочий стіл. Дані API ніколи не кешуються (з міркувань ПІІ).
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    avatarStore(),
    adminProxy(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["favicon.svg"],
      manifest: {
        name: "Travel Automation Console",
        short_name: "TAC",
        description: "Консоль human-in-the-loop для автономної системи подорожей",
        theme_color: "#171717",
        background_color: "#ffffff",
        display: "standalone",
        lang: "uk",
        start_url: "/",
        icons: [{ src: "favicon.svg", sizes: "any", type: "image/svg+xml", purpose: "any maskable" }],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg}"],
        navigateFallback: "/index.html",
        runtimeCaching: [],
      },
    }),
  ],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  server: { port: 5173 },
});
