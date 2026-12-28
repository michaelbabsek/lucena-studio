import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const backend = process.env.LUCENA_BACKEND ?? "http://127.0.0.1:7327";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  // The server only accepts its own origin, so the dev proxy presents itself as that origin.
  server: {
    host: "127.0.0.1",
    port: Number(process.env.LUCENA_DEV_PORT ?? 5173),
    strictPort: true,
    // As in server/src/api.rs: Stockfish needs memory shared between threads.
    headers: { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" },
    proxy: { "/api": { target: backend, changeOrigin: true, ws: true, headers: { origin: backend } } },
  },
  worker: { format: "es" },
  build: { target: "es2024", chunkSizeWarningLimit: 1500 },
  test: { environment: "jsdom", include: ["src/**/*.test.{ts,tsx}"], restoreMocks: true },
});
