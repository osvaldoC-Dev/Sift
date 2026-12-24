import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const src = (p: string) => fileURLToPath(new URL(`../../packages/${p}`, import.meta.url));
const apiSrc = fileURLToPath(new URL("../api/src/index.ts", import.meta.url));

// `dedupe`: o contrato vive fora desta pasta; obriga-o a usar o MESMO zod que a aplicação.
// Os alias @sift/* só existem nos TESTES (a API real corre em processo); o código de produção só importa @sift/contract.
export default defineConfig({
  plugins: [react()],
  // O contrato resolve-se diretamente pela pasta irmã (não depende do link do npm, que no Windows falha com frequência).
  resolve: { dedupe: ["zod"], alias: [{ find: /^@sift\/contract$/, replacement: src("contract/src/index.ts") }] },
  test: {
    environment: "jsdom",
    // Deixa o jsdom fornecer o armazenamento quando o Node expõe Web Storage.
    poolOptions: { forks: { execArgv: "localStorage" in globalThis ? ["--no-webstorage"] : [] } },
    // Evita que as suites de interface disputem CPU e excedam o limite por teste.
    maxWorkers: 2,
    minWorkers: 1,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    alias: [
      { find: "@sift/core/testing", replacement: src("core/src/testing/index.ts") },
      { find: "@sift/ai/testing", replacement: src("ai/src/testing/index.ts") },
      { find: "@sift/ai/adapters/kimi", replacement: src("ai/src/adapters/kimi.ts") },
      { find: /^@sift\/api$/, replacement: apiSrc },
      ...["core", "schemas", "ai"].map((n) => ({ find: new RegExp(`^@sift/${n}$`), replacement: src(`${n}/src/index.ts`) })),
    ],

  },
});
