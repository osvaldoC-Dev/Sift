import { describe, expect, it } from 'vitest';
import { CaptureSourceResponse, ResponseSchemas } from '@sift/contract';
import { TEXT_KIND, normalizeText } from '@sift/core';
import type { ProjectStore, Store } from '../src';
import { PROJECT, TEXT, capture, claim, claim2, ext, extract, harness, proposalsOf, ver, type Harness } from './helpers';
import { withLatency } from './latency-store';

/**
 * Rodada 5 (contrato 0.5.0): lista de fontes e versões de fonte. Cada teste falha se a regra que nomeia for violada
 * (as mutações estão no relatório). Sem tempo real: a concorrência usa a latência por cessões do laço de eventos.
 */
const P = `/projects/${PROJECT}`;
type Src = { id: string; name: string; text?: string; contentHash: string; version?: number; previousSourceId?: string };

const post = (h: Harness, body: Record<string, unknown>) => h.call('POST', `${P}/sources`, body);
const srcOf = (r: { body: unknown }): Src => (r.body as { source: Src }).source;
const list = async (h: Harness): Promise<Src[]> => (await h.call('GET', `${P}/sources`)).body as Src[];
const getSrc = async (h: Harness, id: string) => (await h.call('GET', `${P}/sources/${id}`)).body;
const logLen = async (h: Harness): Promise<number> => ((await h.call('GET', `${P}/log`)).body as unknown[]).length;
const stateVersion = async (h: Harness): Promise<number> => {
  const ps = (await h.store.project(PROJECT))!;
  return (await ps.state()).version as number;
};
const V2 = `😀 Prefácio novo.\n\n${TEXT}`;
const cpIndex = (text: string, sub: string): number => Array.from(text.slice(0, text.indexOf(sub))).length;

describe('listSources', () => {
  it('projeto sem fontes: lista vazia, e a resposta cumpre o contrato', async () => {
    const h = harness();
    const r = await h.call('GET', `${P}/sources`);
    expect(r.status).toBe(200);
    expect(r.body).toEqual([]);
    expect(ResponseSchemas.sources.safeParse(r.body).success).toBe(true);
  });

  it('devolve todas as fontes POR ORDEM DE CAPTURA, sem o texto, e valida com ResponseSchemas.sources', async () => {
    const h = harness();
    const a = await capture(h, 'primeira fonte', 'a.txt');
    const b = await capture(h, 'segunda fonte', 'b.txt');
    const c = await capture(h, 'terceira fonte', 'c.txt');
    const r = await h.call('GET', `${P}/sources`);
    expect(r.status).toBe(200);
    expect(ResponseSchemas.sources.safeParse(r.body).success).toBe(true);
    const rows = r.body as Src[];
    expect(rows.map((s) => s.id)).toEqual([a, b, c]);
    expect(rows.map((s) => s.name)).toEqual(['a.txt', 'b.txt', 'c.txt']);
    for (const s of rows) {
      expect('text' in s).toBe(false); // o texto pede-se em getSource
      expect(s.version).toBe(1);
      expect('previousSourceId' in s).toBe(false);
    }
  });

  it('a lista mostra as versões ligadas e continua sem texto', async () => {
    const h = harness();
    const v1 = await capture(h);
    const v2 = srcOf(await post(h, { name: 'ata.txt', text: V2, previousSourceId: v1 })).id;
    const rows = await list(h);
    expect(rows.map((s) => [s.id, s.version, s.previousSourceId])).toEqual([[v1, 1, undefined], [v2, 2, v1]]);
    expect(rows.every((s) => !('text' in s))).toBe(true);
    expect(ResponseSchemas.sources.safeParse(rows).success).toBe(true);
  });

  it('projeto desconhecido: 404', async () => {
    const h = harness();
    expect((await h.call('GET', '/projects/nao-existe/sources')).status).toBe(404);
  });
});

describe('versões de fonte (captura com previousSourceId)', () => {
  it('primeira captura: version 1 e nenhuma ligação', async () => {
    const h = harness();
    const r = await post(h, { name: 'ata.txt', text: TEXT });
    expect(r.status).toBe(201);
    expect(CaptureSourceResponse.safeParse(r.body).success).toBe(true);
    const s = srcOf(r);
    expect(s.version).toBe(1);
    expect('previousSourceId' in s).toBe(false);
  });

  it('versão = anterior + 1, em cadeia, e a vista da versão nova leva a ligação e o SEU texto', async () => {
    const h = harness();
    const v1 = await capture(h);
    const r2 = await post(h, { name: 'ata.txt', text: V2, previousSourceId: v1 });
    expect(r2.status).toBe(201);
    expect(CaptureSourceResponse.safeParse(r2.body).success).toBe(true);
    const s2 = srcOf(r2);
    expect([s2.version, s2.previousSourceId]).toEqual([2, v1]);
    expect(s2.text).toBe(V2);
    const r3 = await post(h, { name: 'ata.txt', text: `${V2}\nMais uma linha.`, previousSourceId: s2.id });
    expect(r3.status).toBe(201);
    expect([srcOf(r3).version, srcOf(r3).previousSourceId]).toEqual([3, s2.id]);
    // getSource devolve o mesmo que a captura devolveu
    expect(ResponseSchemas.getSource.safeParse(await getSrc(h, s2.id)).success).toBe(true);
    expect(await getSrc(h, s2.id)).toEqual({ source: s2 });
  });

  it('a versão anterior fica INTACTA, byte a byte (texto, hash, vista inteira)', async () => {
    const h = harness();
    const v1 = await capture(h);
    const before = JSON.stringify(await getSrc(h, v1));
    const listBefore = JSON.stringify((await list(h))[0]);
    const v2 = srcOf(await post(h, { name: 'ata.txt', text: V2, previousSourceId: v1 }));
    expect(JSON.stringify(await getSrc(h, v1))).toBe(before);
    expect(JSON.stringify((await list(h))[0])).toBe(listBefore);
    expect(v2.contentHash).not.toBe((await getSrc(h, v1) as { source: Src }).source.contentHash);
    expect((await getSrc(h, v1) as { source: Src }).source.text).toBe(TEXT);
  });

  it('as citações da anterior não mudam, e as da nova apontam para o texto DA SUA fonte (pontos de código)', async () => {
    const h = harness([ext([claim, claim2]), ver('full'), ver('full'), ext([claim, claim2]), ver('full'), ver('full')]);
    const v1 = await capture(h);
    expect((await extract(h, v1)).status).toBe(200);
    const q1 = (await proposalsOf(h)).map((p) => p.quote.start);
    const v2 = srcOf(await post(h, { name: 'ata.txt', text: V2, previousSourceId: v1 })).id;
    expect((await proposalsOf(h)).map((p) => p.quote.start)).toEqual(q1); // nada mudou nas propostas da v1
    expect((await extract(h, v2)).status).toBe(200);
    const all = await proposalsOf(h);
    const novas = all.slice(q1.length);
    expect(novas).toHaveLength(2);
    // o prefácio tem um emoji (1 ponto de código, 2 unidades UTF-16): a posição certa é em pontos de código sobre V2
    expect(novas.map((p) => p.quote.start)).toEqual([cpIndex(V2, claim.quote), cpIndex(V2, claim2.quote)]);
    expect(novas[0]!.quote.start).not.toBe(q1[0]);
  });

  it('anterior inexistente: 404 not_found, e NADA é escrito', async () => {
    const h = harness();
    await capture(h);
    const [n, a, v] = [(await list(h)).length, await logLen(h), await stateVersion(h)];
    const r = await post(h, { name: 'ata.txt', text: V2, previousSourceId: 'nao-existe' });
    expect(r.status).toBe(404);
    expect((r.body as { code: string }).code).toBe('not_found');
    expect([(await list(h)).length, await logLen(h), await stateVersion(h)]).toEqual([n, a, v]);
  });

  it('só a versão mais recente da cadeia aceita versão nova: 409 not_latest_version, e NADA é escrito', async () => {
    const h = harness();
    const v1 = await capture(h);
    const v2 = srcOf(await post(h, { name: 'ata.txt', text: V2, previousSourceId: v1 })).id;
    const [n, a, v] = [(await list(h)).length, await logLen(h), await stateVersion(h)];
    const r = await post(h, { name: 'ata.txt', text: `${TEXT}\nOutra versão a partir da 1.`, previousSourceId: v1 });
    expect(r.status).toBe(409);
    expect((r.body as { code: string }).code).toBe('not_latest_version');
    expect(ResponseSchemas.error.safeParse(r.body).success).toBe(true);
    expect([(await list(h)).length, await logLen(h), await stateVersion(h)]).toEqual([n, a, v]);
    // a mais recente continua a aceitar
    expect((await post(h, { name: 'ata.txt', text: `${V2}\nv3`, previousSourceId: v2 })).status).toBe(201);
  });

  it('cada captura acrescenta UMA entrada à auditoria e a cadeia de hashes verifica', async () => {
    const h = harness();
    const v1 = await capture(h);
    const v2 = srcOf(await post(h, { name: 'ata.txt', text: V2, previousSourceId: v1 })).id;
    await post(h, { name: 'ata.txt', text: `${V2}\nv3`, previousSourceId: v2 });
    const log = (await h.call('GET', `${P}/log`)).body as { seq: number; prevHash: string | null; hash: string; action: string }[];
    expect(log.map((e) => e.action)).toEqual(['capture_source', 'capture_source', 'capture_source']);
    log.forEach((e, i) => {
      expect(e.seq).toBe(i + 1);
      expect(e.prevHash).toBe(i === 0 ? null : log[i - 1]!.hash);
    });
  });
});

describe('versões de fonte: concorrência (fila de escrita por projeto)', () => {
  it('duas capturas ao mesmo tempo com o mesmo previousSourceId: EXATAMENTE uma passa, a outra recebe not_latest_version', async () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const h = harness([], {}, (s) => withLatency(s, seed, 6));
      const v1 = await capture(h);
      const [a, b] = await Promise.all([
        post(h, { name: 'ata.txt', text: `${TEXT}\nA`, previousSourceId: v1 }),
        post(h, { name: 'ata.txt', text: `${TEXT}\nB`, previousSourceId: v1 }),
      ]);
      expect([a.status, b.status].sort(), `semente ${seed}`).toEqual([201, 409]);
      const lost = a.status === 409 ? a : b;
      expect((lost.body as { code: string }).code).toBe('not_latest_version');
      const rows = await list(h);
      expect(rows, `semente ${seed}`).toHaveLength(2);
      expect(rows.map((s) => s.version)).toEqual([1, 2]);
      expect(await logLen(h)).toBe(2);
    }
  });

  it('cadeia concorrente: três capturas sobre a mesma anterior, uma só passa e as versões ficam 1 e 2', async () => {
    const h = harness([], {}, (s) => withLatency(s, 5, 6));
    const v1 = await capture(h);
    const rs = await Promise.all(['A', 'B', 'C'].map((x) => post(h, { name: 'ata.txt', text: `${TEXT}\n${x}`, previousSourceId: v1 })));
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect((await list(h)).map((s) => s.version)).toEqual([1, 2]);
  });
});

describe('versões de fonte: idempotência', () => {
  it('repetir o MESMO pedido (anterior, conteúdo, nome) devolve a versão já criada e não acrescenta nada', async () => {
    const h = harness();
    const v1 = await capture(h);
    const req = { name: 'ata.txt', text: V2, previousSourceId: v1 };
    const first = await post(h, req);
    expect(first.status).toBe(201);
    const [n, a, v] = [(await list(h)).length, await logLen(h), await stateVersion(h)];
    const again = await post(h, req);
    expect(again.status).toBe(200);
    expect(CaptureSourceResponse.safeParse(again.body).success).toBe(true);
    expect(again.body).toEqual(first.body); // a mesma fonte, o mesmo id, a mesma versão 2
    expect([(await list(h)).length, await logLen(h), await stateVersion(h)]).toEqual([n, a, v]);
  });

  it('repetir depois de já existir a versão 3 continua a devolver a versão 2 (não vira not_latest_version)', async () => {
    const h = harness();
    const v1 = await capture(h);
    const req = { name: 'ata.txt', text: V2, previousSourceId: v1 };
    const v2 = srcOf(await post(h, req)).id;
    await post(h, { name: 'ata.txt', text: `${V2}\nv3`, previousSourceId: v2 });
    const again = await post(h, req);
    expect(again.status).toBe(200);
    expect(srcOf(again).id).toBe(v2);
    expect(await list(h)).toHaveLength(3);
  });

  it('dois pedidos IDÊNTICOS ao mesmo tempo criam uma só versão (um 201 e um 200 com o mesmo id)', async () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const h = harness([], {}, (s) => withLatency(s, seed, 6));
      const v1 = await capture(h);
      const req = { name: 'ata.txt', text: V2, previousSourceId: v1 };
      const [a, b] = await Promise.all([post(h, req), post(h, req)]);
      expect([a.status, b.status].sort(), `semente ${seed}`).toEqual([200, 201]);
      expect(srcOf(a).id).toBe(srcOf(b).id);
      expect(await list(h), `semente ${seed}`).toHaveLength(2);
      expect(await logLen(h)).toBe(2);
    }
  });

  it('conteúdo diferente com a mesma anterior NÃO é repetição: not_latest_version', async () => {
    const h = harness();
    const v1 = await capture(h);
    await post(h, { name: 'ata.txt', text: V2, previousSourceId: v1 });
    const r = await post(h, { name: 'ata.txt', text: `${V2}\noutro`, previousSourceId: v1 });
    expect(r.status).toBe(409);
    expect(await list(h)).toHaveLength(2);
  });

  it('o mesmo conteúdo com OUTRO nome também não é repetição (o nome faz parte do pedido)', async () => {
    const h = harness();
    const v1 = await capture(h);
    await post(h, { name: 'ata.txt', text: V2, previousSourceId: v1 });
    const r = await post(h, { name: 'outro-nome.txt', text: V2, previousSourceId: v1 });
    expect(r.status).toBe(409);
    expect((r.body as { code: string }).code).toBe('not_latest_version');
  });
});

describe('integridade do hash da fonte (reparo da rodada 5)', () => {
  const texts = ['Café com leite.', 'Cafe\u0301 em NFD.', 'Linha um\r\nLinha dois\rLinha três', '\uFEFFcom BOM', '😀 emoji e acentuação: ação', 'a'.repeat(5000)];

  it('o hash da fonte é o de TEXT_KIND.hashOf do texto normalizado E o armazém guarda esse texto sob esse hash', async () => {
    for (const raw of texts) {
      const h = harness();
      const r = await post(h, { name: 'x.txt', text: raw });
      expect(r.status, raw.slice(0, 12)).toBe(201);
      const s = srcOf(r);
      const norm = normalizeText(raw);
      expect(s.contentHash).toBe(TEXT_KIND.hashOf(norm));
      expect(s.text).toBe(norm);
      const ps = (await h.store.project(PROJECT))!;
      expect(await ps.putContent(raw)).toBe(s.contentHash); // o armazém concorda com o hash citado
      expect(await ps.getContent(s.contentHash as never)).toBe(norm);
    }
  });

  it('se o armazém guardar o texto sob OUTRO hash: 500 interno e nada é escrito (fonte, auditoria, núcleo)', async () => {
    const corrupt = (inner: Store): Store => ({
      async project(id) {
        const ps = await inner.project(id);
        if (ps === undefined) return undefined;
        return new Proxy(ps, {
          get(t, prop) {
            const v = Reflect.get(t, prop) as unknown;
            if (prop === 'putContent') return async (x: string) => `${(await t.putContent(x)).slice(0, 63)}0`;
            return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(t) : v;
          },
        }) as ProjectStore;
      },
    });
    const h = harness([], {}, corrupt);
    const r = await post(h, { name: 'x.txt', text: 'Café com leite.' });
    expect(r.status).toBe(500);
    expect((r.body as { code: string }).code).toBe('internal');
    expect(await list(h)).toEqual([]);
    expect(await logLen(h)).toBe(0);
    expect(await stateVersion(h)).toBe(0);
  });
});
