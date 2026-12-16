import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  OllamaModel, OLLAMA_DEFAULT_HOST, OLLAMA_DEFAULT_TIMEOUT_MS, ollamaConfigFromEnv, isLocalHostname,
  type HttpRequest, type HttpResponse, type HttpTransport, type OllamaConfig,
} from '../src/adapters/ollama';
import { CostGuard, LOCAL_PRICES, ModelPortError, extractFromSource, type ModelRequest, type Prices } from '../src';
import { inputFor, makeDeps } from './extract-helpers';
import { req as contractReq, runModelPortContract, type ContractStep } from './contract';

const HERE = dirname(fileURLToPath(import.meta.url));
/** Especificadores de módulo de um texto TypeScript (import/export ... from, import('...'), require('...')). */
const importSpecs = (text: string): string[] =>
  [/^\s*(?:import|export)\b[^;]*?\bfrom\s+['"]([^'"]+)['"]/gm, /^\s*import\s+['"]([^'"]+)['"]/gm, /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g, /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g]
    .flatMap((re) => [...text.matchAll(re)].map((m) => m[1]!));
const SECRET = 'SEGREDO-da-fonte-confidencial-9917';
const req = (over: Partial<ModelRequest> = {}): ModelRequest => ({
  system: 'sistema', messages: [{ role: 'user', content: 'olá' }],
  schema: { type: 'object', required: ['items'] }, params: {}, ...over,
});
const reply = (content: string, extra: Record<string, unknown> = {}): HttpResponse => ({
  status: 200,
  text: JSON.stringify({
    model: 'llama3.1:8b', message: { role: 'assistant', content }, done: true, done_reason: 'stop',
    prompt_eval_count: 100, eval_count: 50, ...extra,
  }),
});
const refusedError = (): Error => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }) });

/** Servidor falso: responde na ordem do roteiro e guarda o que recebeu. */
function fake(script: (HttpResponse | Error)[]): { transport: HttpTransport; seen: HttpRequest[] } {
  const seen: HttpRequest[] = [];
  let i = 0;
  return {
    seen,
    transport: async (r) => {
      seen.push(r);
      const step = script[Math.min(i++, script.length - 1)]!;
      if (step instanceof Error) throw step;
      return step;
    },
  };
}
const model = (script: (HttpResponse | Error)[], over: Partial<OllamaConfig> = {}) => {
  const f = fake(script);
  const sleeps: number[] = [];
  const m = new OllamaModel({ model: 'llama3.1:8b', transport: f.transport, sleep: async (ms) => { sleeps.push(ms); }, backoffMs: 10, ...over });
  return { m, ...f, sleeps };
};
/** Falha o teste (em vez de o pendurar) se a promessa não terminar a tempo: apanha adaptadores que ignoram o signal ou o tempo limite. */
const within = <T,>(p: Promise<T>, ms = 1500): Promise<T> =>
  Promise.race([p, new Promise<T>((_r, rej) => setTimeout(() => rej(new Error(`não terminou em ${ms} ms`)), ms))]);
const catchErr = async (p: Promise<unknown>): Promise<ModelPortError> => {
  try { await p; } catch (e) { return e as ModelPortError; }
  throw new Error('devia ter falhado');
};

// ---------------------------------------------------------------------------------------------------------------
// O1. A mesma suíte de contrato da porta, contra o adaptador com um «servidor Ollama» que segue o roteiro.
// ---------------------------------------------------------------------------------------------------------------
function scriptedServer(steps: ContractStep[]): HttpTransport {
  const used = new Set<number>();
  return async (r) => {
    const b = JSON.parse(r.body) as { messages: { role: string; content: string }[]; format: unknown; options: { temperature?: number; num_predict?: number } };
    const idx = steps.findIndex((s, i) =>
      !used.has(i)
      && JSON.stringify(b.messages.slice(1)) === JSON.stringify(s.request.messages)
      && JSON.stringify(b.format) === JSON.stringify(s.request.schema)
      && b.options.temperature === s.request.params.temperature && b.options.num_predict === s.request.params.maxOutputTokens);
    if (idx < 0) return { status: 400, text: '{"error":"sem roteiro"}' };
    used.add(idx);
    const s = steps[idx]!.response;
    return reply(JSON.stringify(s.output), { model: s.model, prompt_eval_count: s.usage.inputTokens, eval_count: s.usage.outputTokens });
  };
}
runModelPortContract('OllamaModel (servidor falso)', (steps) => new OllamaModel({ model: 'm', transport: scriptedServer(steps), sleep: async () => {} }), { unscriptedCode: 'provider_error' });

describe('O1. o servidor falso do contrato discrimina (não responde a tudo)', () => {
  it('um pedido fora do roteiro é recusado, mesmo com resposta pronta', async () => {
    const m = new OllamaModel({ model: 'm', transport: scriptedServer([{ request: contractReq('a'), response: { output: {}, usage: { inputTokens: 1, outputTokens: 1 }, model: 'm' } }]), sleep: async () => {} });
    expect((await catchErr(m.generate(contractReq('b')))).code).toBe('provider_error');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// O2. O corpo real enviado ao transporte.
// ---------------------------------------------------------------------------------------------------------------
describe('O2. pedido enviado', () => {
  it('POST {host}/api/chat com model, system + mensagens, stream:false, format = schema e options; sem chave', async () => {
    const { m, seen } = model([reply('{"items":[]}')]);
    const schema = { type: 'object', required: ['items'], properties: { items: { type: 'array' } } };
    await m.generate(req({
      system: 'SISTEMA-X', schema, params: { temperature: 0.2, seed: 7, maxOutputTokens: 321 },
      messages: [{ role: 'user', content: 'u1' }, { role: 'assistant', content: 'a1' }, { role: 'user', content: 'u2' }],
    }));
    expect(seen).toHaveLength(1);
    const r = seen[0]!;
    expect([r.url, r.method]).toEqual([`${OLLAMA_DEFAULT_HOST}/api/chat`, 'POST']);
    expect(Object.keys(r.headers).map((h) => h.toLowerCase()).sort()).toEqual(['content-type']); // nada de authorization
    const b = JSON.parse(r.body) as Record<string, any>;
    expect(b.model).toBe('llama3.1:8b');
    expect(b.stream).toBe(false);
    expect(b.format).toEqual(schema);
    expect(b.options).toEqual({ temperature: 0.2, seed: 7, num_predict: 321 });
    expect(b.messages.map((x: any) => x.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(b.messages[0].content.startsWith('SISTEMA-X')).toBe(true);
    expect(b.messages[0].content).toContain(JSON.stringify(schema)); // o schema também no texto (recomendação da doc)
    expect(b.messages.slice(1).map((x: any) => x.content)).toEqual(['u1', 'a1', 'u2']);
    expect(Object.keys(b).sort()).toEqual(['format', 'messages', 'model', 'options', 'stream']);
  });

  it('só envia as opções que o pedido trouxe; o teto da config vale quando o pedido não traz o seu, e só baixa', async () => {
    const a = model([reply('{}')]);
    await a.m.generate(req());
    expect(JSON.parse(a.seen[0]!.body).options).toEqual({});
    const b = model([reply('{}')], { maxOutputTokens: 100 });
    await b.m.generate(req());
    expect(JSON.parse(b.seen[0]!.body).options).toEqual({ num_predict: 100 });
    const c = model([reply('{}'), reply('{}')], { maxOutputTokens: 100 });
    await c.m.generate(req({ params: { maxOutputTokens: 50 } }));
    await c.m.generate(req({ params: { maxOutputTokens: 5000 } }));
    expect(c.seen.map((s) => JSON.parse(s.body).options.num_predict)).toEqual([50, 100]);
  });

  it('o host configurado (sem barra final) é o usado; o corpo é igual em cada repetição', async () => {
    const { m, seen } = model([{ status: 503, text: '' }, reply('{}')], { host: 'http://localhost:9999/' });
    await m.generate(req());
    expect(seen.map((s) => s.url)).toEqual(['http://localhost:9999/api/chat', 'http://localhost:9999/api/chat']);
    expect(seen[0]!.body).toBe(seen[1]!.body);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// O3. Respostas: o JSON como veio; nada é consertado.
// ---------------------------------------------------------------------------------------------------------------
describe('O3. saída', () => {
  it('devolve o JSON tal como veio, também quando NÃO obedece ao schema (isso é do pipeline)', async () => {
    const { m } = model([reply('{"outra":"coisa","items":"nao-e-lista"}'), reply('[1,2]'), reply('"texto"'), reply('7')]);
    expect((await m.generate(req())).output).toEqual({ outra: 'coisa', items: 'nao-e-lista' });
    expect((await m.generate(req())).output).toEqual([1, 2]);
    expect((await m.generate(req())).output).toBe('texto');
    expect((await m.generate(req())).output).toBe(7);
  });

  it('o modelo vem do que o Ollama devolve; sem isso, o configurado', async () => {
    expect((await model([reply('{}', { model: 'llama3.1:8b-instruct-q4' })]).m.generate(req())).model).toBe('llama3.1:8b-instruct-q4');
    expect((await model([reply('{}', { model: undefined })], { model: 'meu' }).m.generate(req())).model).toBe('meu');
  });

  it('C1(a): texto que não é JSON é devolvido TAL COMO VEIO, sem erro e sem alterações (quem rejeita é o pipeline)', async () => {
    for (const content of ['isto não é json', 'Aqui vai: {"items":[]}', '  texto com espaços\n e linhas  ', '{"items":[', 'null e depois texto']) {
      const { m, seen } = model([reply(content)]);
      const r = await m.generate(req());
      expect([content, r.output, seen.length]).toEqual([content, content, 1]);
    }
  });

  it('JSON em cerca de código (com e sem «json») sai como JSON, como no Kimi', async () => {
    expect((await model([reply('```json\n{"items":[]}\n```')]).m.generate(req())).output).toEqual({ items: [] });
    expect((await model([reply('```\n{"verdict":"none"}\n```')]).m.generate(req())).output).toEqual({ verdict: 'none' });
  });

  it('C1(b): resposta vazia ou só espaços → erro claro, não retentável, sem repetir; campo ausente → erro (retentável)', async () => {
    for (const content of ['', '   ', '\n\t ']) {
      const { m, seen } = model([reply(content)]);
      const e = await catchErr(m.generate(req()));
      expect([e.code, e.retryable, seen.length]).toEqual(['provider_error', false, 1]);
      expect(e.message).toContain('resposta vazia');
      expect(e.message).toContain("'llama3.1:8b'");
    }
    const absent = await catchErr(model([{ status: 200, text: JSON.stringify({ model: 'm', message: { role: 'assistant' } }) }], { maxAttempts: 1 }).m.generate(req()));
    expect([absent.code, absent.message.includes('message.content')]).toEqual(['provider_error', true]);
    const noMessage = await catchErr(model([{ status: 200, text: JSON.stringify({ done: true }) }], { maxAttempts: 1 }).m.generate(req()));
    expect(noMessage.code).toBe('provider_error');
  });

  it('resposta vazia cortada pelo teto: a mensagem diz done_reason=length e que se aumente o teto', async () => {
    const e = await catchErr(model([reply('', { done_reason: 'length' })]).m.generate(req()));
    expect(e.message).toContain('done_reason=length');
    expect(e.message).toContain('teto');
    // um done_reason esquisito nunca vai para a mensagem
    const e2 = await catchErr(model([reply('', { done_reason: 'x'.repeat(40) + SECRET })]).m.generate(req()));
    expect(e2.message).not.toContain('done_reason');
  });

  it('envelope ilegível → retentável; sem message.content → retentável; campo `error` no envelope → não retentável', async () => {
    const a = await catchErr(model([{ status: 200, text: '<html>proxy</html>' }], { maxAttempts: 1 }).m.generate(req()));
    expect([a.code, a.retryable]).toEqual(['provider_error', true]);
    const b = await catchErr(model([{ status: 200, text: JSON.stringify({ done: true }) }], { maxAttempts: 1 }).m.generate(req()));
    expect([b.code, b.retryable]).toEqual(['provider_error', true]);
    const c = await catchErr(model([{ status: 200, text: JSON.stringify({ error: 'qualquer coisa' }) }]).m.generate(req()));
    expect([c.code, c.retryable]).toEqual(['provider_error', false]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// O4. Mapeamento de erros: um teste por linha.
// ---------------------------------------------------------------------------------------------------------------
describe('O4. erros', () => {
  it('ligação recusada → «Ollama não está a correr em <host>», NÃO retentável, sem repetir', async () => {
    const { m, seen, sleeps } = model([refusedError()], { host: 'http://localhost:11500' });
    const e = await catchErr(m.generate(req()));
    expect([e.code, e.retryable]).toEqual(['provider_error', false]);
    expect(e.message).toContain('Ollama não está a correr em http://localhost:11500');
    expect([seen.length, sleeps.length]).toEqual([1, 0]);
  });

  it('ligação recusada também quando o código vem no próprio erro (não só na causa)', async () => {
    const e = await catchErr(model([Object.assign(new Error('x'), { code: 'ECONNREFUSED' })]).m.generate(req()));
    expect([e.retryable, e.message.includes('não está a correr')]).toEqual([false, true]);
  });

  it('404 → «modelo não instalado» com o comando para instalar, NÃO retentável', async () => {
    const { m, seen } = model([{ status: 404, text: '{"error":"model \'llama3.1:8b\' not found"}' }]);
    const e = await catchErr(m.generate(req()));
    expect([e.code, e.retryable, seen.length]).toEqual(['provider_error', false, 1]);
    expect(e.message).toContain('não instalado');
    expect(e.message).toContain('ollama pull llama3.1:8b');
  });

  it('500 → retentável: repete com espera crescente e acaba bem se a repetição der certo', async () => {
    const { m, seen, sleeps } = model([{ status: 500, text: 'x' }, { status: 503, text: 'x' }, reply('{"items":[]}')], { maxAttempts: 3, backoffMs: 10 });
    expect((await m.generate(req())).output).toEqual({ items: [] });
    expect([seen.length, sleeps]).toEqual([3, [10, 20]]);
  });

  it('500 sempre → erro retentável depois de esgotar as tentativas', async () => {
    const { m, seen } = model([{ status: 500, text: '' }], { maxAttempts: 2 });
    const e = await catchErr(m.generate(req()));
    expect([e.code, e.retryable, seen.length]).toEqual(['provider_error', true, 2]);
    expect(e.message).toContain('HTTP 500');
  });

  it('tempo esgotado → retentável (o transporte recebe o signal e a chamada é cortada)', async () => {
    const hang: HttpTransport = (r) => new Promise((_res, rej) => { r.signal.addEventListener('abort', () => rej(new Error('abortado'))); });
    const m = new OllamaModel({ model: 'm', transport: hang, timeoutMs: 15, maxAttempts: 2, backoffMs: 1, sleep: async () => {} });
    const e = await within(catchErr(m.generate(req())));
    expect([e.code, e.retryable]).toEqual(['provider_error', true]);
    expect(e.message).toContain('tempo esgotado');
  });

  it('400 → NÃO retentável; sem repetir', async () => {
    const { m, seen } = model([{ status: 400, text: '{"error":"x"}' }]);
    const e = await catchErr(m.generate(req()));
    expect([e.code, e.retryable, seen.length]).toEqual(['provider_error', false, 1]);
    expect(e.message).toContain('HTTP 400');
  });

  it('outras falhas de rede (reset, DNS) → retentáveis; outros 4xx → não retentáveis; 2xx não-200 → não retentável', async () => {
    const reset = await catchErr(model([Object.assign(new Error('reset'), { code: 'ECONNRESET' })], { maxAttempts: 1 }).m.generate(req()));
    expect([reset.retryable, reset.message.includes('falha de rede')]).toEqual([true, true]);
    for (const status of [401, 403, 413, 422]) expect((await catchErr(model([{ status, text: '' }]).m.generate(req()))).retryable, String(status)).toBe(false);
    expect((await catchErr(model([{ status: 204, text: '' }]).m.generate(req()))).retryable).toBe(false);
  });

  it('o timeout por omissão é generoso (modelos locais são lentos)', () => {
    expect(OLLAMA_DEFAULT_TIMEOUT_MS).toBeGreaterThanOrEqual(120_000);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// O5. Abort.
// ---------------------------------------------------------------------------------------------------------------
describe('O5. signal', () => {
  it('já abortado: rejeita com aborted e NÃO chama o transporte', async () => {
    const { m, seen } = model([reply('{}')]);
    const ctl = new AbortController();
    ctl.abort();
    const e = await catchErr(m.generate(req({ signal: ctl.signal })));
    expect([e.code, seen.length]).toEqual(['aborted', 0]);
  });

  it('abortado a meio: o transporte vê o abort e a chamada rejeita com aborted (não com erro de rede, nem repete)', async () => {
    let calls = 0;
    const hang: HttpTransport = (r) => { calls++; return new Promise((_res, rej) => { r.signal.addEventListener('abort', () => rej(new Error('abortado'))); }); };
    const m = new OllamaModel({ model: 'm', transport: hang, maxAttempts: 3, sleep: async () => {} });
    const ctl = new AbortController();
    const p = catchErr(m.generate(req({ signal: ctl.signal })));
    await new Promise((r) => setTimeout(r, 5));
    ctl.abort();
    const e = await within(p, 500);
    expect([e.code, e.retryable, calls]).toEqual(['aborted', false, 1]);
  });

  it('abortado durante a espera entre tentativas: aborted, sem nova chamada', async () => {
    const ctl = new AbortController();
    let calls = 0;
    const transport: HttpTransport = async () => { calls++; return { status: 500, text: '' }; };
    const m = new OllamaModel({ model: 'm', transport, maxAttempts: 3, sleep: async () => { ctl.abort(); } });
    const e = await catchErr(m.generate(req({ signal: ctl.signal })));
    expect([e.code, calls]).toEqual(['aborted', 1]);
  });

  it('a resposta chega mas o signal foi abortado entretanto: aborted (a resposta é descartada)', async () => {
    const ctl = new AbortController();
    const transport: HttpTransport = async () => { ctl.abort(); return reply('{"items":[]}'); };
    const e = await catchErr(new OllamaModel({ model: 'm', transport }).generate(req({ signal: ctl.signal })));
    expect(e.code).toBe('aborted');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// O6. Uso.
// ---------------------------------------------------------------------------------------------------------------
describe('O6. uso', () => {
  it('usa as contagens do Ollama', async () => {
    const r = await model([reply('{}', { prompt_eval_count: 321, eval_count: 45 })]).m.generate(req());
    expect(r.usage).toEqual({ inputTokens: 321, outputTokens: 45 });
  });

  it('prompt_eval_cached_count (quando vem) vira cachedInputTokens, nunca acima da entrada', async () => {
    expect((await model([reply('{}', { prompt_eval_cached_count: 40 })]).m.generate(req())).usage).toEqual({ inputTokens: 100, outputTokens: 50, cachedInputTokens: 40 });
    expect((await model([reply('{}', { prompt_eval_cached_count: 9999 })]).m.generate(req())).usage.cachedInputTokens).toBe(100);
  });

  it('sem contagens: estima POR CIMA e marca estimated; nunca 0', async () => {
    for (const extra of [{ prompt_eval_count: undefined, eval_count: undefined }, { prompt_eval_count: 0, eval_count: 0 }, { prompt_eval_count: 'x', eval_count: -3 }, { prompt_eval_count: null, eval_count: NaN }]) {
      const r = await model([reply('{"items":[]}', extra)]).m.generate(req());
      expect(r.usage.estimated, JSON.stringify(extra)).toBe(true);
      expect(r.usage.inputTokens).toBeGreaterThan(0);
      expect(r.usage.outputTokens).toBeGreaterThan(0);
    }
  });

  it('a estimativa é por cima: entrada ≥ corpo/2; saída ≥ texto/2; falta só a de entrada → só ela é estimada', async () => {
    const big = 'x'.repeat(4000);
    const { m, seen } = model([reply(JSON.stringify({ t: big }), { prompt_eval_count: undefined, eval_count: undefined })]);
    const r = await m.generate(req({ messages: [{ role: 'user', content: big }] }));
    expect(r.usage.inputTokens).toBeGreaterThanOrEqual(Math.ceil(seen[0]!.body.length / 2));
    expect(r.usage.outputTokens).toBeGreaterThanOrEqual(2000);
    const partial = await model([reply('{}', { prompt_eval_count: undefined, eval_count: 7 })]).m.generate(req());
    expect([partial.usage.outputTokens, partial.usage.estimated]).toEqual([7, true]);
  });

  it('com as duas contagens reais, `estimated` não aparece', async () => {
    expect('estimated' in (await model([reply('{}')]).m.generate(req())).usage).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// O7. Nada do texto aparece em erros.
// ---------------------------------------------------------------------------------------------------------------
describe('O7. privacidade das mensagens de erro', () => {
  it('em todos os caminhos de erro, nenhum texto do sistema, das mensagens, do schema, da resposta ou do erro do servidor', async () => {
    const leak = req({
      system: `sistema ${SECRET}`, messages: [{ role: 'user', content: `fonte ${SECRET}` }],
      schema: { type: 'object', description: SECRET },
    });
    const server = (extra: Record<string, unknown> = {}): HttpResponse => ({ status: 200, text: JSON.stringify({ model: 'm', message: { content: `não json ${SECRET}` }, ...extra }) });
    const cases: [string, (HttpResponse | Error)[], Partial<OllamaConfig>][] = [
      ['recusada', [Object.assign(refusedError(), { message: SECRET })], {}],
      ['404', [{ status: 404, text: `{"error":"${SECRET}"}` }], {}],
      ['400', [{ status: 400, text: `{"error":"${SECRET}"}` }], {}],
      ['500', [{ status: 500, text: SECRET }], { maxAttempts: 1 }],
      ['rede', [Object.assign(new Error(SECRET), { code: 'ECONNRESET' })], { maxAttempts: 1 }],
      ['vazia', [server({ message: { content: '' } })], {}],
      ['envelope ilegível', [{ status: 200, text: SECRET }], { maxAttempts: 1 }],
      ['envelope com error', [{ status: 200, text: JSON.stringify({ error: SECRET }) }], {}],
      ['sem content', [{ status: 200, text: JSON.stringify({ message: { thinking: SECRET } }) }], { maxAttempts: 1 }],
    ];
    for (const [name, script, over] of cases) {
      const e = await catchErr(model(script, over).m.generate(leak));
      expect(e.message, name).not.toContain(SECRET);
      expect(e.message.length, name).toBeLessThan(400);
      expect(JSON.stringify({ ...e, message: e.message, stack: e.stack?.split('\n')[0] }), name).not.toContain(SECRET);
    }
  });

  it('o erro leva o host e o nome do modelo (e só isso do contexto)', async () => {
    const e = await catchErr(model([{ status: 404, text: '' }], { host: 'http://localhost:11555', model: 'qwen2.5:7b' }).m.generate(req()));
    expect(e.message).toContain('qwen2.5:7b');
    expect(e.message).toContain('localhost:11555');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// O9 + config. Endereço seguro; modelo obrigatório.
// ---------------------------------------------------------------------------------------------------------------
describe('O2/O9. configuração do ambiente e segurança do endereço', () => {
  it('OLLAMA_MODEL é obrigatório (ausente, vazio ou só espaços → erro claro)', () => {
    for (const env of [{}, { OLLAMA_MODEL: '' }, { OLLAMA_MODEL: '   ' }]) expect(() => ollamaConfigFromEnv(env)).toThrow(/OLLAMA_MODEL ausente/);
  });

  it('por omissão: 127.0.0.1:11434, sem remoto', () => {
    expect(ollamaConfigFromEnv({ OLLAMA_MODEL: 'llama3.1:8b' })).toEqual({ host: 'http://127.0.0.1:11434', model: 'llama3.1:8b', allowRemote: false });
    expect(ollamaConfigFromEnv({ OLLAMA_MODEL: ' m ', OLLAMA_HOST: '  ' })).toMatchObject({ host: OLLAMA_DEFAULT_HOST, model: 'm' });
  });

  it('a própria máquina passa sem opt-in: 127.0.0.1, localhost, [::1], com porta e com barra final', () => {
    for (const host of ['http://127.0.0.1:1234', 'http://localhost:11434/', 'http://LOCALHOST:11434', 'http://[::1]:11434', 'https://localhost:8443']) {
      expect(ollamaConfigFromEnv({ OLLAMA_MODEL: 'm', OLLAMA_HOST: host }).allowRemote, host).toBe(false);
    }
    expect(ollamaConfigFromEnv({ OLLAMA_MODEL: 'm', OLLAMA_HOST: 'http://localhost:11434/' }).host).toBe('http://localhost:11434');
  });

  it('outra máquina sem opt-in → recusa, e a mensagem diz que o texto das fontes sairia da máquina e como aceitar', () => {
    for (const host of ['http://192.168.1.20:11434', 'http://ollama.lan:11434', 'http://0.0.0.0:11434', 'http://localhost.evil.com:11434', 'http://127.0.0.1.evil.com:11434', 'https://example.com', 'http://[::2]:11434']) {
      let msg = '';
      try { ollamaConfigFromEnv({ OLLAMA_MODEL: 'm', OLLAMA_HOST: host }); } catch (e) { msg = (e as Error).message; }
      expect(msg, host).toContain('outra máquina');
      expect(msg, host).toContain('sairia desta máquina');
      expect(msg, host).toContain('OLLAMA_ALLOW_REMOTE=1');
    }
  });

  it('com OLLAMA_ALLOW_REMOTE=1 (exatamente «1») o remoto é aceite; «true», «yes», «0» não contam', () => {
    expect(ollamaConfigFromEnv({ OLLAMA_MODEL: 'm', OLLAMA_HOST: 'http://10.0.0.5:11434', OLLAMA_ALLOW_REMOTE: '1' })).toEqual({ host: 'http://10.0.0.5:11434', model: 'm', allowRemote: true });
    for (const v of ['true', 'yes', '0', '', ' 1']) expect(() => ollamaConfigFromEnv({ OLLAMA_MODEL: 'm', OLLAMA_HOST: 'http://10.0.0.5:11434', OLLAMA_ALLOW_REMOTE: v }), v).toThrow(/outra máquina/);
  });

  it('endereço inválido: esquema que não é http(s), credenciais, caminho, parâmetros, lixo', () => {
    for (const host of ['ftp://localhost', 'file:///etc/passwd', 'http://user:pw@localhost:11434', 'http://localhost:11434/v1', 'http://localhost:11434/?x=1', 'não é um endereço', 'localhost:11434']) {
      expect(() => ollamaConfigFromEnv({ OLLAMA_MODEL: 'm', OLLAMA_HOST: host }), host).toThrow();
    }
  });

  it('construir o modelo à mão NÃO contorna a regra do endereço', () => {
    const transport: HttpTransport = async () => ({ status: 200, text: '' });
    expect(() => new OllamaModel({ model: 'm', transport, host: 'http://192.168.1.9:11434' })).toThrow(/outra máquina/);
    expect(() => new OllamaModel({ model: 'm', transport, host: 'http://192.168.1.9:11434', allowRemote: true })).not.toThrow();
    expect(() => new OllamaModel({ model: '  ', transport })).toThrow();
  });

  it('describe(): local ou não, custo 0, sem segredos (não há chave)', () => {
    const transport: HttpTransport = async () => ({ status: 200, text: '' });
    expect(new OllamaModel({ model: 'm', transport }).describe()).toEqual({ provider: 'ollama', model: 'm', host: OLLAMA_DEFAULT_HOST, local: true, costUsd: 0 });
    expect(new OllamaModel({ model: 'm', transport, host: 'http://10.0.0.5:11434', allowRemote: true }).describe().costUsd).toBeNull();
    expect(new OllamaModel({ model: 'm', transport, host: 'http://10.0.0.5:11434', allowRemote: true }).describe()).toMatchObject({ local: false });
  });

  it('isLocalHostname', () => {
    expect(['127.0.0.1', 'localhost', '[::1]', 'LocalHost'].every(isLocalHostname)).toBe(true);
    expect(['0.0.0.0', '127.0.0.2', 'localhost.', 'a.localhost', ''].some(isLocalHostname)).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Custo: local = 0, mas o teto de tokens continua a cortar.
// ---------------------------------------------------------------------------------------------------------------
describe('custo (modelo local)', () => {
  it('com LOCAL_PRICES o custo é 0 dólares; o guarda não rebenta e exige os dois tetos', async () => {
    expect(() => new CostGuard({ maxUsd: 0, maxTotalTokens: 0 } as never, LOCAL_PRICES)).toThrow();
    const g = new CostGuard({ maxUsd: 1, maxTotalTokens: 1000 }, LOCAL_PRICES, 'local');
    const m = g.wrap(model([reply('{}', { prompt_eval_count: 100, eval_count: 50 })]).m);
    await m.generate(req());
    expect(g.snapshot()).toMatchObject({ usd: 0, totalTokens: 150, calls: 1 });
  });

  it('«sem preço» NÃO é «sem teto»: o teto de tokens corta a execução, também com preço 0', async () => {
    const g = new CostGuard({ maxUsd: 1, maxTotalTokens: 300 }, LOCAL_PRICES, 'local');
    const m = g.wrap(model([reply('{}', { prompt_eval_count: 100, eval_count: 50 })]).m);
    await m.generate(req()); // 150 de 300
    const e = await catchErr(m.generate(req())); // 300 de 300: atingiu o teto (corta a resposta que o atingiu)
    expect(e.code).toBe('cost_cap_exceeded');
    expect((await catchErr(m.generate(req()))).code).toBe('cost_cap_exceeded'); // e já não chama o modelo
    expect(g.snapshot().calls).toBe(2);
  });

  it('uso estimado conta (nunca 0) e é contabilizado como estimado', async () => {
    const g = new CostGuard({ maxUsd: 1, maxTotalTokens: 1_000_000 }, LOCAL_PRICES);
    await g.wrap(model([reply('{"items":[]}', { prompt_eval_count: undefined, eval_count: undefined })]).m).generate(req());
    const s = g.snapshot();
    expect([s.estimatedCalls, s.totalTokens > 0, s.usd]).toEqual([1, true, 0]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// O8. Arquitetura: sem dependências novas; só imports permitidos; nada de ambiente aqui dentro.
// ---------------------------------------------------------------------------------------------------------------
describe('O8. arquitetura do adaptador', () => {
  const src = readFileSync(join(HERE, '..', 'src', 'adapters', 'ollama.ts'), 'utf8');

  it('importa só @sift/core, ../ports, ../cost (os preços) e ./kimi (o transporte); nenhum pacote externo', () => {
    const specs = importSpecs(src);
    expect(specs.length).toBeGreaterThan(1);
    expect(specs.filter((s) => !(s === '@sift/core' || s === '../ports' || s === '../cost' || s === './kimi'))).toEqual([]);
  });

  it('não lê o ambiente nem toca em rede diretamente (o transporte é injetado; o ambiente entra por parâmetro)', () => {
    expect(/\bprocess\b|\bfetch\s*\(|node:/.test(src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, ''))).toBe(false);
  });

  it('package.json de ai: dependências iguais às de antes (só core e schemas) e o subcaminho do adaptador exportado', () => {
    const pkg = JSON.parse(readFileSync(join(HERE, '..', 'package.json'), 'utf8')) as { dependencies: Record<string, string>; exports: Record<string, string> };
    expect(Object.keys(pkg.dependencies).sort()).toEqual(['@sift/core', '@sift/schemas']);
    expect(pkg.exports['./adapters/ollama']).toBe('./src/adapters/ollama.ts');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// C1(c): o pipeline recusa o texto que o adaptador devolve.
// ---------------------------------------------------------------------------------------------------------------
describe('C1(c). o pipeline rejeita o texto não-JSON; nada entra no estado', () => {
  const text = 'Alpha is true here.\n\nBeta is also true here.';
  for (const content of ['Claro! As afirmações são: Alpha is true.', 'Aqui vai: {"items":[]}', '{"items":[']) {
    it(`«${content.slice(0, 30)}» → ok:false schema_invalid; sem alterações; o verificador não é chamado`, async () => {
      const { m, seen } = model([reply(content)]);
      const base = makeDeps([]);
      const r = await extractFromSource({ ...base, model: m }, inputFor('s', text));
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error).toMatchObject({ code: 'schema_invalid' });
      expect('changes' in r).toBe(false);
      expect(r.report).toMatchObject({ kept: 0, modelChanges: 0 });
      expect(seen).toHaveLength(1); // só a passagem de extração; nenhum pedido de verificação
    });
  }

  it('contraprova: JSON válido do mesmo adaptador é aceite pelo pipeline (o teste acima não passa por acaso)', async () => {
    const good = JSON.stringify({ items: [{ type: 'claim', statement: 'Alpha is true.', quote: 'Alpha is true here.' }] });
    const { m } = model([reply(good), reply('{"verdict":"full"}')]);
    const r = await extractFromSource({ ...makeDeps([]), model: m }, inputFor('s', text));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.changes).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// C2: custo 0 só na própria máquina.
// ---------------------------------------------------------------------------------------------------------------
describe('C2. custo 0 só em loopback', () => {
  const transport: HttpTransport = async () => ({ status: 200, text: '' });
  const REAL: Prices = { inputUsdPerM: 1, cachedInputUsdPerM: 0.1, outputUsdPerM: 2 };

  it('loopback (localhost, 127.0.0.1, [::1], com porta, maiúsculas) → custo 0', () => {
    for (const host of ['http://localhost:11434', 'http://127.0.0.1:11434', 'http://[::1]:11434', 'http://LOCALHOST:11434', 'https://localhost:8443']) {
      const m = new OllamaModel({ model: 'm', transport, host });
      expect([host, m.describe().costUsd, m.prices()], host).toEqual([host, 0, LOCAL_PRICES]);
    }
  });

  it('remoto (IP, nome de domínio, e hosts que só CONTÊM «localhost» ou «127.0.0.1») → custo desconhecido, nunca 0', () => {
    for (const host of ['http://10.0.0.5:11434', 'http://ollama.lan:11434', 'https://modelos.example.com', 'http://localhost.evil.com:11434', 'http://evil-localhost.com', 'http://127.0.0.1.evil.com:11434', 'http://0.0.0.0:11434']) {
      const m = new OllamaModel({ model: 'm', transport, host, allowRemote: true });
      expect([host, m.describe().local, m.describe().costUsd], host).toEqual([host, false, null]);
      expect(() => m.prices(), host).toThrow(/custo desconhecido/);
    }
  });

  it('remoto COM tabela explícita → usa essa tabela (a descrição não diz 0)', () => {
    const m = new OllamaModel({ model: 'm', transport, host: 'http://10.0.0.5:11434', allowRemote: true, prices: REAL });
    expect(m.prices()).toEqual(REAL);
    expect(m.describe().costUsd).toBeNull(); // 0 não; o valor real vem da tabela
  });

  it('loopback com tabela explícita: a tabela explícita ganha (não se força 0)', () => {
    const m = new OllamaModel({ model: 'm', transport, prices: REAL });
    expect([m.prices(), m.describe().costUsd]).toEqual([REAL, null]);
  });

  it('o CostGuard com os preços de um host remoto sem tabela nem arranca: não há como fingir 0', async () => {
    const remote = new OllamaModel({ model: 'm', transport: async () => reply('{}'), host: 'http://10.0.0.5:11434', allowRemote: true });
    expect(() => new CostGuard({ maxUsd: 1, maxTotalTokens: 1000 }, remote.prices())).toThrow(/custo desconhecido/);
    const local = new OllamaModel({ model: 'm', transport: async () => reply('{}') });
    expect(() => new CostGuard({ maxUsd: 1, maxTotalTokens: 1000 }, local.prices())).not.toThrow();
  });
});
