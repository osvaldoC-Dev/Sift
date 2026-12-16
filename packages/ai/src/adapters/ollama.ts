import type { JsonValue } from '@sift/core';
import {
  ModelPortError,
  type ModelPort, type ModelRequest, type ModelResponse, type ModelUsage,
} from '../ports';
import { LOCAL_PRICES, type Prices } from '../cost';
import { extractJson, type HttpTransport } from './kimi';

export { fetchTransport } from './kimi';
export type { HttpRequest, HttpResponse, HttpTransport } from './kimi';

/**
 * Adaptador do Ollama (modelo LOCAL) atrás da `ModelPort`. Como o do Kimi, é um dos poucos ficheiros que podem tocar
 * em rede e em variáveis de ambiente (testes de arquitetura) e não traz dependências: fala HTTP com o transporte
 * injetável (`fetchTransport` em produção, servidor falso nos testes). Não há chave de API.
 *
 * Nomes confirmados na documentação do Ollama (docs.ollama.com/api/chat): `POST /api/chat`; `stream` (por omissão
 * verdadeiro, por isso enviamos sempre `stream:false`); `format` (schema JSON = saída estruturada); `options`
 * `temperature`, `seed`, `num_predict`; resposta com `model`, `message.content`, `done_reason`, `prompt_eval_count`,
 * `eval_count`. NÃO CONFIRMADO: a forma do corpo de erro e o 404 de «modelo não encontrado» (a documentação não os
 * define); tratamos por ESTADO HTTP e nunca repetimos o texto de erro do servidor. Testado SÓ com transporte falso.
 *
 * Privacidade: o texto das fontes é dado e pode ser sensível. Por isso nenhuma mensagem de erro leva texto de
 * mensagens, de fontes nem do modelo (só código, endereço, nome do modelo e contagens), e um endereço que não seja a
 * própria máquina exige um opt-in explícito (`allowRemote` / `OLLAMA_ALLOW_REMOTE=1`).
 */

export const OLLAMA_DEFAULT_HOST = 'http://127.0.0.1:11434';
/** Modelos locais são lentos: o tempo por chamada é generoso (e há só uma repetição por omissão). */
export const OLLAMA_DEFAULT_TIMEOUT_MS = 300_000;

export interface OllamaConfig {
  /** Endereço do servidor (origem, sem caminho). Por omissão `http://127.0.0.1:11434`. */
  host?: string;
  /** Nome do modelo instalado no Ollama (obrigatório). */
  model: string;
  transport: HttpTransport;
  /** Opt-in para um endereço que NÃO seja a própria máquina: o texto das fontes sai da máquina. */
  allowRemote?: boolean;
  /** Tabela de preços EXPLÍCITA. Obrigatória para saber o custo num host que não seja a própria máquina; no local, o custo é 0. */
  prices?: Prices;
  /** Teto de tokens de saída (`num_predict`) quando o pedido não traz o seu; o pedido pode baixá-lo, nunca subi-lo. */
  maxOutputTokens?: number;
  timeoutMs?: number;
  maxAttempts?: number;
  backoffMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface OllamaDescription {
  provider: 'ollama';
  model: string;
  host: string;
  /** Verdadeiro quando o servidor é a própria máquina. */
  local: boolean;
  /** 0 só no host local e sem tabela de preços; `null` = desconhecido (host remoto sem tabela explícita). O teto de TOKENS vale sempre. */
  costUsd: 0 | null;
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** Contagem POSITIVA: um 0 do servidor (o Ollama dá 0/omite quando o prompt veio do cache) conta como «não informado». */
const count = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.floor(v) : undefined);

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);
/** Só a própria máquina. `127.0.0.1.evil.com`, `localhost.evil.com` e `0.0.0.0` NÃO são. */
export const isLocalHostname = (hostname: string): boolean => LOOPBACK.has(hostname.toLowerCase());

/** Valida e normaliza o endereço: http/https, sem credenciais, sem caminho. Devolve a origem. */
export function parseOllamaHost(raw: string, allowRemote: boolean): { origin: string; local: boolean } {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error('OLLAMA_HOST inválido: use um endereço como http://127.0.0.1:11434');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('OLLAMA_HOST tem de ser http ou https');
  if (u.username !== '' || u.password !== '') throw new Error('OLLAMA_HOST não pode levar utilizador nem palavra-passe');
  if ((u.pathname !== '' && u.pathname !== '/') || u.search !== '' || u.hash !== '') {
    throw new Error('OLLAMA_HOST tem de ser só o endereço (sem caminho nem parâmetros)');
  }
  const local = isLocalHostname(u.hostname);
  if (!local && !allowRemote) {
    throw new Error(
      `OLLAMA_HOST aponta para outra máquina (${u.origin}): o texto das fontes sairia desta máquina. ` +
      'Para aceitar isso, defina OLLAMA_ALLOW_REMOTE=1 de propósito.',
    );
  }
  return { origin: u.origin, local };
}

/** Lê o endereço e o modelo do ambiente. `OLLAMA_MODEL` é obrigatório; endereço remoto exige `OLLAMA_ALLOW_REMOTE=1`. */
export function ollamaConfigFromEnv(
  env: Record<string, string | undefined>,
): { host: string; model: string; allowRemote: boolean } {
  const model = env.OLLAMA_MODEL?.trim();
  if (model === undefined || model === '') {
    throw new Error('OLLAMA_MODEL ausente: defina o nome do modelo instalado (por exemplo o que `ollama list` mostra)');
  }
  const allowRemote = env.OLLAMA_ALLOW_REMOTE === '1';
  const raw = env.OLLAMA_HOST === undefined || env.OLLAMA_HOST.trim() === '' ? OLLAMA_DEFAULT_HOST : env.OLLAMA_HOST.trim();
  return { host: parseOllamaHost(raw, allowRemote).origin, model, allowRemote };
}

/** `ECONNREFUSED` pode vir no erro ou na causa (é assim que o `fetch` do Node o devolve). */
const refused = (e: unknown): boolean => {
  const code = (x: unknown): unknown => (isObj(x) ? x.code : undefined);
  return code(e) === 'ECONNREFUSED' || (isObj(e) && code(e.cause) === 'ECONNREFUSED');
};

export class OllamaModel implements ModelPort {
  private readonly model: string;
  private readonly host: string;
  private readonly local: boolean;
  private readonly timeoutMs: number;
  private readonly maxAttempts: number;
  private readonly backoffMs: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly cfg: OllamaConfig) {
    if (cfg.model.trim() === '') throw new Error('modelo vazio');
    if (cfg.maxOutputTokens !== undefined && !(Number.isFinite(cfg.maxOutputTokens) && cfg.maxOutputTokens > 0)) {
      throw new RangeError('maxOutputTokens tem de ser positivo');
    }
    const h = parseOllamaHost(cfg.host ?? OLLAMA_DEFAULT_HOST, cfg.allowRemote === true);
    this.host = h.origin;
    this.local = h.local;
    this.model = cfg.model.trim();
    this.timeoutMs = cfg.timeoutMs ?? OLLAMA_DEFAULT_TIMEOUT_MS;
    this.maxAttempts = Math.max(1, cfg.maxAttempts ?? 2);
    this.backoffMs = cfg.backoffMs ?? 1000;
    this.sleep = cfg.sleep ?? wait;
  }

  describe(): OllamaDescription {
    return { provider: 'ollama', model: this.model, host: this.host, local: this.local, costUsd: this.local && this.cfg.prices === undefined ? 0 : null };
  }

  /**
   * Preços para o `CostGuard`. O custo 0 (`LOCAL_PRICES`) só vale na própria máquina; noutro host o preço é
   * DESCONHECIDO e não se finge que é 0: sem tabela explícita, lança erro.
   */
  prices(): Prices {
    if (this.cfg.prices !== undefined) return this.cfg.prices;
    if (this.local) return LOCAL_PRICES;
    throw new Error(`custo desconhecido: o host ${this.host} não é a própria máquina e não há tabela de preços explícita`);
  }

  /** Mensagens de erro: SÓ código, endereço e nome do modelo (O7). Nunca texto de fontes, de mensagens nem do modelo. */
  private fail(message: string, retryable: boolean): ModelPortError {
    return new ModelPortError('provider_error', message, { retryable });
  }

  private numPredict(request: ModelRequest): number | undefined {
    const a = request.params.maxOutputTokens;
    const b = this.cfg.maxOutputTokens;
    return a !== undefined && b !== undefined ? Math.min(a, b) : (a ?? b);
  }

  private body(request: ModelRequest): string {
    // A documentação recomenda dizer também o schema no texto, para ancorar a resposta; o `format` é que o impõe.
    const system = `${request.system}\n\nResponda SOMENTE com um objeto JSON que obedeça a este schema, sem texto antes ou depois:\n${JSON.stringify(request.schema)}`;
    const numPredict = this.numPredict(request);
    const options: Record<string, number> = {};
    if (request.params.temperature !== undefined) options.temperature = request.params.temperature;
    if (request.params.seed !== undefined) options.seed = request.params.seed;
    if (numPredict !== undefined) options.num_predict = numPredict;
    return JSON.stringify({
      model: this.model,
      messages: [{ role: 'system', content: system }, ...request.messages.map((m) => ({ role: m.role, content: m.content }))],
      stream: false,
      format: request.schema,
      options,
    });
  }

  async generate(request: ModelRequest): Promise<ModelResponse> {
    const aborted = (): ModelPortError => new ModelPortError('aborted', 'chamada abortada');
    if (request.signal?.aborted) throw aborted();
    const body = this.body(request);
    const url = `${this.host}/api/chat`;
    let lastError: ModelPortError | undefined;

    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      if (attempt > 1) {
        await this.sleep(this.backoffMs * 2 ** (attempt - 2));
        if (request.signal?.aborted) throw aborted();
      }
      const ctl = new AbortController();
      const onAbort = (): void => ctl.abort();
      request.signal?.addEventListener('abort', onAbort, { once: true });
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, this.timeoutMs);
      let res: { status: number; text: string };
      try {
        res = await this.cfg.transport({
          url, method: 'POST', body, signal: ctl.signal, headers: { 'content-type': 'application/json' },
        });
      } catch (e) {
        if (request.signal?.aborted) throw aborted();
        if (refused(e)) throw this.fail(`Ollama não está a correr em ${this.host}: inicie-o (por exemplo com \`ollama serve\`) e tente de novo`, false);
        lastError = this.fail(timedOut ? `tempo esgotado (${this.timeoutMs} ms) a falar com o Ollama em ${this.host}` : `falha de rede a falar com o Ollama em ${this.host}`, true);
        continue;
      } finally {
        clearTimeout(timer);
        request.signal?.removeEventListener('abort', onAbort);
      }
      if (request.signal?.aborted) throw aborted();

      if (res.status >= 500) {
        lastError = this.fail(`o Ollama em ${this.host} respondeu HTTP ${res.status}`, true);
        continue;
      }
      if (res.status === 404) {
        throw this.fail(
          `modelo '${this.model}' não instalado no Ollama em ${this.host} (HTTP 404): instale-o com \`ollama pull ${this.model}\`` +
          ' (ou o endereço não é um servidor Ollama)',
          false,
        );
      }
      if (res.status >= 400) throw this.fail(`pedido recusado pelo Ollama em ${this.host} (HTTP ${res.status}) para o modelo '${this.model}'`, false);
      if (res.status !== 200) throw this.fail(`resposta inesperada do Ollama em ${this.host} (HTTP ${res.status})`, false);
      return this.parse(res.text, body);
    }
    throw lastError ?? this.fail('falha desconhecida', true);
  }

  private parse(rawText: string, sentBody: string): ModelResponse {
    let j: unknown;
    try {
      j = JSON.parse(rawText);
    } catch {
      throw this.fail(`resposta do Ollama em ${this.host} ilegível (não é JSON)`, true);
    }
    // Nunca repetimos o texto do erro do servidor (pode ecoar o pedido): só dizemos que houve.
    if (isObj(j) && j.error !== undefined) {
      throw this.fail(`o Ollama em ${this.host} devolveu um erro para o modelo '${this.model}'`, false);
    }
    const message = isObj(j) ? j.message : undefined;
    const content = isObj(message) ? message.content : undefined;
    if (typeof content !== 'string') throw this.fail(`resposta do Ollama em ${this.host} sem texto em message.content`, true);

    // O adaptador não julga o conteúdo (como o Kimi): sem texto nenhum é erro; com texto, JSON (também em cerca de
    // código) sai como JSON e QUALQUER outra coisa sai como a string tal como veio. Quem rejeita é o pipeline.
    if (content.trim() === '') {
      const reason = isObj(j) && typeof j.done_reason === 'string' && /^[a-z_]{1,24}$/.test(j.done_reason) ? ` (done_reason=${j.done_reason})` : '';
      throw this.fail(`o modelo '${this.model}' devolveu uma resposta vazia${reason}; se foi cortado, aumente o teto de tokens de saída`, false);
    }
    const parsed = extractJson(content);
    const output: JsonValue = parsed.ok ? parsed.value : content;
    return {
      output,
      usage: this.usage(j, content, sentBody),
      model: isObj(j) && typeof j.model === 'string' && j.model !== '' ? j.model : this.model,
    };
  }

  /**
   * Contagens do Ollama (`prompt_eval_count`, `eval_count`). Se faltarem (o Ollama omite a de entrada quando o prompt
   * veio inteiro do cache), cada uma falta SEPARADAMENTE: estima-se por cima, nunca 0, e marca-se `estimated`.
   */
  private usage(j: unknown, content: string, sentBody: string): ModelUsage {
    const r = isObj(j) ? j : {};
    const input = count(r.prompt_eval_count);
    const output = count(r.eval_count);
    const cached = count(r.prompt_eval_cached_count);
    const estimatedInput = Math.max(1, Math.ceil(sentBody.length / 2));
    const estimatedOutput = Math.max(1, Math.ceil(content.length / 2));
    const usage: ModelUsage = { inputTokens: input ?? estimatedInput, outputTokens: output ?? estimatedOutput };
    if (cached !== undefined && input !== undefined) usage.cachedInputTokens = Math.min(cached, input);
    if (input === undefined || output === undefined) usage.estimated = true;
    return usage;
  }
}
