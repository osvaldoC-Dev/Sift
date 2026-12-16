/**
 * DEMO autónoma: a API REAL do Sift (com o modelo de demonstração) corre dentro desta página.
 * Serve só para experimentar a interface sem instalar nada. Não é o produto: não guarda nada ao recarregar.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createApi } from "../../packages/api/src/api";
import { createDemoModel } from "../../packages/api/src/demo-model";
import { createMemoryStore } from "../../packages/api/src/memory-store";
import { App } from "../src/ui/App";
import { createClient, type HttpResponse, type Transport } from "../src/api/client";
import "../src/styles.css";

try { window.localStorage.removeItem("sift.pages"); window.localStorage.removeItem("sift.pins"); window.localStorage.removeItem("sift.draft"); } catch { /* ok */ }

const clock = { now: () => new Date().toISOString() };
const ids = { next: () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `id${Math.random().toString(36).slice(2)}${Date.now()}`) };
// A mesma montagem do servidor (buildApp), sem o servidor HTTP nem o adaptador de rede, que só existem em Node.
const api = createApi({ store: createMemoryStore({ projects: ["local"], clock, ids }), model: createDemoModel(), clock, ids, corsOrigins: [] });
const transport: Transport = async (req): Promise<HttpResponse> => {
  const [path, qs] = req.path.split("?");
  const query = Object.fromEntries(new URLSearchParams(qs ?? ""));
  const r = await api.handle({ method: req.method, path: path!, query, ...(req.body === undefined ? {} : { body: req.body }) });
  return { status: r.status, body: r.body };
};

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <App client={createClient(transport, "local")} apiUrl="(demo: dentro desta página)" project="local" />
    <div className="demo-tag" role="note">Demo · o modelo é de demonstração e nada fica guardado ao recarregar</div>
  </StrictMode>,
);
