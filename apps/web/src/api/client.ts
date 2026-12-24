/**
 * Cliente da API do Sift. Fala só com as rotas de `Routes` (do contrato) e valida TODAS as respostas
 * com os schemas do contrato. Resposta inválida = `ApiClientError` visível; nunca se devolve dado sem validar.
 * Este módulo não calcula elegibilidade, verificação, hash nem estado: só transporta e valida.
 */
import { z } from "zod";
import {
  ApiError,
  type ProposalView,
  BatchAcceptRequest,
  CaptureSourceRequest,
  DecisionRequest,
  ResponseSchemas,
  ArchiveItemRequest,
  CorrectItemRequest,
  Routes,
  StartExtractionRequest,
  StateAtQuery,
  DiffQuery,
  type StateDiff,
  type ExtractionResponse,
  type SourceSummary,
  type LogEntry,
  type StateView,
  type SourceView,
} from "@sift/contract";

type ApiErrorBody = z.infer<typeof ApiError>;

export interface HttpRequest {
  method: "GET" | "POST";
  path: string;
  body?: unknown;
}
export interface HttpResponse {
  status: number;
  body: unknown;
}
export type Transport = (req: HttpRequest) => Promise<HttpResponse>;

export type ApiClientErrorKind =
  | "network" // não houve resposta
  | "invalid_request" // o pedido nem chegou a sair: não cumpre o contrato
  | "invalid_response" // a resposta não cumpre o contrato
  | "api_error"; // o servidor respondeu com um ApiError válido

export class ApiClientError extends Error {
  readonly kind: ApiClientErrorKind;
  readonly status?: number;
  readonly api?: ApiErrorBody;
  readonly issues?: string[];
  constructor(kind: ApiClientErrorKind, message: string, extra: { status?: number; api?: ApiErrorBody; issues?: string[] } = {}) {
    super(message);
    this.name = "ApiClientError";
    this.kind = kind;
    if (extra.status !== undefined) this.status = extra.status;
    if (extra.api) this.api = extra.api;
    if (extra.issues) this.issues = extra.issues;
  }
}

type RouteKey = keyof typeof Routes;

function describeRoute(key: RouteKey): { method: "GET" | "POST"; template: string } {
  const [method, rest] = Routes[key].split(" ");
  if ((method !== "GET" && method !== "POST") || !rest) throw new Error(`Rota mal formada no contrato: ${key}`);
  return { method, template: rest.split("?")[0] ?? rest };
}

function issuesOf(error: z.ZodError): string[] {
  return error.issues.slice(0, 5).map((i) => `${i.path.join(".") || "(raiz)"}: ${i.message}`);
}

export function createClient(transport: Transport, projectId = "local") {
  async function call<T>(
    key: RouteKey,
    params: Record<string, string>,
    body: unknown,
    schema: z.ZodType<T>,
    opts: { query?: string; bodySchemaOnError?: z.ZodType<T> } = {},
  ): Promise<T> {
    const { method, template } = describeRoute(key);
    let path = template.replace(":projectId", encodeURIComponent(projectId));
    for (const [k, v] of Object.entries(params)) path = path.replace(`:${k}`, encodeURIComponent(v));
    if (opts.query) path += `?${opts.query}`;

    let res: HttpResponse;
    try {
      res = await transport({ method, path, ...(body === undefined ? {} : { body }) });
    } catch (e) {
      throw new ApiClientError("network", "Não foi possível falar com o servidor. Verifica a ligação e tenta outra vez.", {
        issues: [e instanceof Error ? e.message : String(e)],
      });
    }

    if (res.status >= 400) {
      if (opts.bodySchemaOnError) {
        const ok = opts.bodySchemaOnError.safeParse(res.body);
        if (ok.success) return ok.data;
      }
      const err = ResponseSchemas.error.safeParse(res.body);
      if (err.success) throw new ApiClientError("api_error", err.data.message, { status: res.status, api: err.data });
      throw new ApiClientError("invalid_response", `O servidor respondeu com erro ${res.status} num formato fora do contrato.`, {
        status: res.status,
        issues: issuesOf(err.error),
      });
    }

    const parsed = schema.safeParse(res.body);
    if (!parsed.success) {
      throw new ApiClientError("invalid_response", "O servidor devolveu uma resposta fora do contrato. Nada foi alterado no ecrã.", {
        status: res.status,
        issues: issuesOf(parsed.error),
      });
    }
    return parsed.data;
  }

  function checkRequest<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, input: unknown): T {
    const r = schema.safeParse(input);
    if (!r.success) throw new ApiClientError("invalid_request", "O pedido não cumpre o contrato.", { issues: issuesOf(r.error) });
    return r.data;
  }

  return {
    async captureSource(input: { name: string; text: string; previousSourceId?: string }): Promise<SourceView> {
      const body = checkRequest(CaptureSourceRequest, input);
      return (await call("captureSource", {}, body, ResponseSchemas.captureSource)).source;
    },
    /** Todas as fontes do projeto, em ordem de captura, sem o texto (o texto vem de `getSource`). */
    async listSources(): Promise<SourceSummary[]> {
      return call("listSources", {}, undefined, ResponseSchemas.sources);
    },
    async getSource(sourceId: string): Promise<SourceView> {
      return (await call("getSource", { sourceId }, undefined, ResponseSchemas.getSource)).source;
    },
    async startExtraction(sourceId: string): Promise<ExtractionResponse> {
      const body = checkRequest(StartExtractionRequest, { sourceId });
      // Uma falha tipada (`ok: false`) é um resultado normal: a interface precisa de `retryable`.
      return call("startExtraction", {}, body, ResponseSchemas.extraction, { bodySchemaOnError: ResponseSchemas.extraction });
    },
    listProposals(status?: "pending" | "accepted" | "rejected"): Promise<ProposalView[]> {
      return call("listProposals", {}, undefined, ResponseSchemas.proposals, status ? { query: `status=${status}` } : {});
    },
    async decide(proposalId: string, decision: DecisionRequest) {
      const body = checkRequest(DecisionRequest, decision);
      return call("decide", { proposalId }, body, ResponseSchemas.decision);
    },
    async batchAccept(ids: string[]) {
      const body = checkRequest(BatchAcceptRequest, { ids });
      return call("batchAccept", {}, body, ResponseSchemas.batchAccept);
    },
    undo() {
      return call("undo", {}, undefined, ResponseSchemas.undo);
    },
    getState(): Promise<StateView> {
      return call("getState", {}, undefined, ResponseSchemas.state);
    },
    /** Estado DEPOIS da entrada `at` do log (0 = antes de tudo). Só leitura; o servidor reconstrói. */
    getStateAt(at: number): Promise<StateView> {
      const q = checkRequest(StateAtQuery, { at: String(at) });
      return call("getState", {}, undefined, ResponseSchemas.state, { query: `at=${q.at}` });
    },
    /** O que mudou entre `from` e `to` (from < to). Calculado pelo servidor. */
    getDiff(from: number, to: number): Promise<StateDiff> {
      const q = checkRequest(DiffQuery, { from: String(from), to: String(to) });
      return call("diffState", {}, undefined, ResponseSchemas.diff, { query: `from=${q.from}&to=${q.to}` });
    },
    /** Arquivar: retira o item (e as suas relações ativas) do estado. Desfazível. */
    archiveItem(itemId: string) {
      return call("archiveItem", { itemId }, checkRequest(ArchiveItemRequest, {}), ResponseSchemas.itemChange);
    },
    /** Corrigir: cria um item NOVO com o texto dado e retira o antigo (ligados por `supersedes`). */
    correctItem(itemId: string, text: string) {
      return call("correctItem", { itemId }, checkRequest(CorrectItemRequest, { text }), ResponseSchemas.itemChange);
    },
    getLog(): Promise<LogEntry[]> {
      return call("getLog", {}, undefined, ResponseSchemas.log);
    },
  };
}

export type SiftClient = ReturnType<typeof createClient>;

/** Transporte real (fetch) para a API do Sift. Não há servidor falso no produto: sem API, a interface diz-o. */
export function fetchTransport(baseUrl: string): Transport {
  const base = baseUrl.replace(/\/+$/, "");
  return async ({ method, path, body }) => {
    const res = await fetch(base + path, {
      method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    return { status: res.status, body: json };
  };
}
