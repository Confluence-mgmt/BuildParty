/// <reference types="vitest/config" />
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { licensesPlugin } from "./legal/vite-plugin.ts";

// The client's entry is party/index.html. app/web/index.html stays the T-08
// studio page for the Pages preview, so it is not this app's root.
const here = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root: `${here}party`,
  envDir: here,
  plugins: [react(), licensesPlugin()],
  build: { outDir: `${here}dist`, emptyOutDir: true, minify: process.env.BP_NOMINIFY ? false : undefined },
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
  test: {
    root: here,
    environment: "jsdom",
    include: ["tests/unit/**/*.test.{ts,tsx}"],
    setupFiles: ["tests/unit/setup.ts"],
  },
});
