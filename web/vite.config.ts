import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";
import { answer, headers, host, settings } from "../scripts/site.mjs";

const path = (name: string) => fileURLToPath(new URL(name, import.meta.url));
const port = Number(process.env.LUCENA_DEV_PORT ?? 5173);
const config = settings();
const fixed = headers(config);
const data = process.env.LUCENA_SITE_DATA || path("../.data/resources");

/** /config.json and /data/ in development, and for `vite preview` exactly the host of scripts/serve.mjs. */
const site: Plugin = {
  name: "lucena-site",
  configureServer({ middlewares }) {
    middlewares.use((request, response, next) => {
      if (!answer(request, response, { data, config, fixed })) next();
    });
  },
  configurePreviewServer({ middlewares, config: { root, build } }) {
    middlewares.use(host({ web: `${root}/${build.outDir}`, data, config, fixed }));
  },
};

export default defineConfig({
  plugins: [site, react(), tailwindcss()],
  resolve: { alias: { "@": path("./src") } },
  server: { host: "127.0.0.1", port, strictPort: true, headers: headers(config, { development: true }) },
  preview: { host: "127.0.0.1", port, strictPort: true },
  worker: { format: "es" },
  build: { target: "es2024", chunkSizeWarningLimit: 1500 },
  test: { environment: "jsdom", include: ["src/**/*.test.{ts,tsx}"], restoreMocks: true, setupFiles: ["src/test/setup.ts"] },
});
