import { buildApp, loadConfig } from "@sift/api";
import type { HttpRequest, HttpResponse, Transport } from "../api/client";

/** A API REAL (a mesma do servidor, com o modelo determinístico) a correr em processo. Não há simulação de regras. */
export function realTransport(): { transport: Transport; calls: HttpRequest[] } {
  let t = Date.parse("2026-11-26T10:00:00Z");
  let n = 0;
  const { api } = buildApp(loadConfig({ SIFT_PROJECT: "local" }), { clock: { now: () => new Date((t += 1000)).toISOString() }, ids: { next: () => `id${++n}` } });
  const calls: HttpRequest[] = [];
  const transport: Transport = async (req): Promise<HttpResponse> => {
    calls.push(req);
    const [path, qs] = req.path.split("?");
    const query = Object.fromEntries(new URLSearchParams(qs ?? ""));
    const r = await api.handle({ method: req.method, path: path!, query, ...(req.body === undefined ? {} : { body: req.body }) });
    return { status: r.status, body: r.body };
  };
  return { transport, calls };
}
