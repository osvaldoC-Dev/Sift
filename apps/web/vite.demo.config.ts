import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const src = (p: string) => fileURLToPath(new URL(`../../packages/${p}`, import.meta.url));
const apiSrc = fileURLToPath(new URL("../api/src/index.ts", import.meta.url));

// Build da demo autónoma: um só ficheiro JS clássico (abre com duplo clique, sem servidor).
export default defineConfig({
  root: "demo",
  base: "./",
  plugins: [react()],
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  resolve: {
    dedupe: ["zod"],
    alias: [
      { find: /^@sift\/contract$/, replacement: src("contract/src/index.ts") },
      { find: /^@sift\/api$/, replacement: apiSrc },
      ...["core", "schemas", "ai"].map((n) => ({ find: new RegExp(`^@sift/${n}$`), replacement: src(`${n}/src/index.ts`) })),
    ],
  },
  build: { outDir: "../dist-demo", emptyOutDir: true, cssCodeSplit: false, rollupOptions: { output: { format: "iife", inlineDynamicImports: true, entryFileNames: "demo.js", assetFileNames: "demo.[ext]" } } },
});
