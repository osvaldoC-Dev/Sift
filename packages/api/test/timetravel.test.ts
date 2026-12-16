import { InMemoryContents, agent, createRelation, evidenceFor } from '@sift/core/testing';
import type { ChangeId, ProjectId } from '@sift/core';
import { ResponseSchemas, StateView, type StateDiff } from '@sift/contract';
import { describe, expect, it } from 'vitest';
import type { ProjectStore, Store } from '../src';
import { verifyAuditChain } from '../src';
import { prng, withLatency } from './latency-store';
import { PROJECT, TEXT, capture, claim, claim2, decision, ext, extract, harness, question, ver, type Harness } from './helpers';

/**
 * Rodada 7 (contrato 0.7.0): voltar no tempo, só leitura. `at` é o número da entrada do LOG DA API (`seq`); o estado é o
 * do núcleo repetido até à versão que as entradas 1..at registaram. O oráculo dos testes é o `/state` ATUAL tirado logo
 * depois de cada ação (nunca a própria rota `?at`), e a propriedade do diff aplica-se por fora.
 */
const P = `/projects/${PROJECT}`;
type Item = { id: string; type: string; text: string; sourceIds: string[]; evidence: unknown[]; canArchive?: { ok: boolean; code?: string }; canCorrect?: { ok: boolean; code?: string } };
type Rel = { id: string; kind: string; from: string; to: string };
type View = { items: Item[]; relations: Rel[]; retired: { item: Item; reason: string; supersededBy?: string }[]; headHash: string | null; canUndo: boolean; asOf?: { seq: number; hash: string | null; at: string | null } };
type Entry = { seq: number; action: string; targetId: string; prevHash: string | null; hash: string; at: string; changesState: boolean };
const body = (r: { body: unknown }) => r.body as Record<string, any>;

const view = async (h: Harness): Promise<View> => (await h.call('GET', `${P}/state`)).body as View;
const at = (h: Harness, n: number | string) => h.call('GET', `${P}/state`, undefined, { at: String(n) });
const diff = (h: Harness, from: number | string, to: number | string) => h.call('GET', `${P}/diff`, undefined, { from: String(from), to: String(to) });
const log = async (h: Harness): Promise<Entry[]> => (await h.call('GET', `${P}/log`)).body as Entry[];
/** O que é comparável entre o estado atual e o passado: tudo menos `asOf`, `canUndo` e as ações (que no passado são `historical_view`). */
const core = (v: View, withHead = true) => JSON.stringify({
  items: v.items.map((i) => [i.id, i.type, i.text, i.sourceIds, i.evidence]).sort(), relations: [...v.relations].sort((a, b) => (a.id < b.id ? -1 : 1)),
  retired: v.retired.map((r) => [r.item.id, r.item.text, r.reason, r.supersededBy ?? null]).sort(), headHash: withHead ? v.headHash : null,
});

/** Projeto com 4 propostas pendentes (claim, claim, question, decision) e a lista dos ids. */
async function base(wrap?: (s: Store) => Store) {
  const items = [claim, claim2, question, decision];
  const h = harness([ext(items), ...items.map(() => ver('full'))], {}, wrap);
  const sid = await capture(h);
  const props = body(await extract(h, sid)).proposals as { id: string; text: string; type: string }[];
  return { h, sid, props };
}
const decide = (h: Harness, id: string, kind: 'accept' | 'reject') => h.call('POST', `${P}/proposals/${id}/decision`, { kind });

/** Passeio aleatório determinista; devolve o `/state` atual depois de cada ação, indexado pelo comprimento do log. */
async function randomWalk(seed: number, steps: number) {
  const { h, props } = await base();
  const rnd = prng(seed);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)]!;
  const snaps = new Map<number, View>();
  snaps.set((await log(h)).length, await view(h));
  let pending = props.map((p) => p.id);
  let n = 0;
  for (let i = 0; i < steps; i++) {
    const v = await view(h);
    const roll = rnd();
    if (roll < 0.35 && pending.length > 0) {
      const id = pick(pending);
      pending = pending.filter((x) => x !== id);
      await decide(h, id, rnd() < 0.8 ? 'accept' : 'reject');
    } else if (roll < 0.5 && v.items.length > 0) await h.call('POST', `${P}/items/${pick(v.items).id}/archive`, {});
    else if (roll < 0.7 && v.items.length > 0) await h.call('POST', `${P}/items/${pick(v.items).id}/correction`, { text: `Texto corrigido ${++n}.` });
    else if (roll < 0.85) await h.call('POST', `${P}/undo`, {});
    else await capture(h, `Fonte extra ${++n}`, `extra${n}.txt`);
    snaps.set((await log(h)).length, await view(h));
  }
  return { h, snaps };
}

describe('T1/T2 `?at=N` é o estado depois da entrada N', () => {
  it('propriedade: para cada N de históricos aleatórios, `at=N` = o `/state` que existia nesse momento; `at=cabeça` = `/state`', async () => {
    let checked = 0, withChange = 0;
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const { h, snaps } = await randomWalk(seed, 14);
      const total = (await log(h)).length;
      for (const [n, snap] of snaps) {
        const r = await at(h, n);
        expect(r.status, `seed ${seed} at=${n}`).toBe(200);
        expect(core(r.body as View), `seed ${seed} at=${n}`).toBe(core(snap));
        checked++;
      }
      const head = await at(h, total);
      expect(core(head.body as View)).toBe(core(await view(h)));
      expect('asOf' in (head.body as View)).toBe(true);
      if (new Set([...snaps.values()].map((x) => core(x))).size > 3) withChange++;
    }
    expect(checked).toBeGreaterThan(60);
    expect(withChange).toBeGreaterThan(4); // os históricos variam de verdade (não são todos «vazio»)
  });

  it('at=0 é o estado vazio, com `asOf {seq:0, hash:null, at:null}`', async () => {
    const { h } = await base();
    const r = await at(h, 0);
    expect(r.status).toBe(200);
    expect(body(r)).toMatchObject({ items: [], relations: [], retired: [], headHash: null, canUndo: false, asOf: { seq: 0, hash: null, at: null } });
    expect(StateView.safeParse(r.body).success).toBe(true);
  });
});

describe('T3 erros de `at` e `from/to`', () => {
  it('`at` além da cabeça → 404 not_found; inválido → 400 invalid_request; nunca 500', async () => {
    const { h } = await base();
    const total = (await log(h)).length;
    expect((await at(h, total + 1)).status).toBe(404);
    expect(body(await at(h, total + 1)).code).toBe('not_found');
    for (const bad of ['-1', 'abc', '', '1.5', '1e2', ' 2', '0x1', '99999999999999999999', 'NaN', '٣']) {
      const r = await at(h, bad);
      expect([bad, r.status, body(r).code]).toEqual([bad, 400, 'invalid_request']);
      expect(ResponseSchemas.error.safeParse(r.body).success).toBe(true);
    }
    const extra = await h.call('GET', `${P}/state`, undefined, { at: '1', x: '1' });
    expect(extra.status).toBe(400);
  });
});

describe('T4 estado passado: asOf, só leitura, ações bloqueadas', () => {
  it('asOf.hash é o hash da entrada N; canUndo=false; todo can* é historical_view; o estado atual não tem asOf', async () => {
    const { h, props } = await base();
    await decide(h, props[0]!.id, 'accept');
    await decide(h, props[1]!.id, 'accept');
    const id = (await view(h)).items[0]!.id;
    await h.call('POST', `${P}/items/${id}/archive`, {});
    const entries = await log(h);
    expect((await view(h)).canUndo).toBe(true);
    expect('asOf' in (await view(h))).toBe(false);
    for (const e of entries) {
      const v = body(await at(h, e.seq)) as View;
      expect(v.asOf).toEqual({ seq: e.seq, hash: e.hash, at: e.at });
      expect(v.canUndo).toBe(false);
      for (const i of [...v.items, ...v.retired.map((r) => r.item)]) {
        expect(i.canArchive).toEqual({ ok: false, code: 'historical_view' });
        expect(i.canCorrect).toEqual({ ok: false, code: 'historical_view' });
      }
    }
    // inclui um estado com item ativo E retirado
    const last = body(await at(h, entries.length)) as View;
    expect(last.items.length + last.retired.length).toBeGreaterThan(1);
    expect(last.retired.length).toBeGreaterThan(0);
  });

  it('o passado mostra o texto e a evidência de então (não os de agora) e o que estava ativo então', async () => {
    const { h, props } = await base();
    await decide(h, props[0]!.id, 'accept');
    const old = (await view(h)).items[0]!;
    const n1 = (await log(h)).length;
    const c = body(await h.call('POST', `${P}/items/${old.id}/correction`, { text: 'Texto novo.' }));
    const then = body(await at(h, n1)) as View;
    expect(then.items.map((i) => [i.id, i.text])).toEqual([[old.id, old.text]]);
    expect(then.retired).toEqual([]);
    const now = await view(h);
    expect(now.items.map((i) => i.id)).toEqual([c.newItemId]);
  });
});

describe('T5/T6 diff', () => {
  /** Histórico fixo com os três motivos de saída. */
  async function history() {
    const { h, props } = await base();
    for (const p of props.slice(0, 2)) await decide(h, p.id, 'accept'); // 1..: capture, propose×4 antes; aqui +2 aceitar
    const s = (await view(h)).items;
    const [a, b] = [s[0]!, s[1]!];
    await h.call('POST', `${P}/items/${a.id}/archive`, {});                                        // a arquivado
    const cor = body(await h.call('POST', `${P}/items/${b.id}/correction`, { text: 'Beta corrigido.' })); // b substituído
    await decide(h, props[2]!.id, 'accept');                                                       // pergunta aceite
    await h.call('POST', `${P}/undo`, {});                                                         // ... e desfeita
    return { h, a, b, newB: cor.newItemId as string, q: props[2]! };
  }
  /** Aplica o diff ao estado A e devolve o que deve ser igual ao estado B (ids, relações, retirados por motivo). */
  const apply = (a: View, d: StateDiff) => {
    const items = new Map(a.items.map((i) => [i.id, i.text]));
    for (const r of d.items.removed) items.delete(r.item.id);
    for (const i of d.items.added) items.set(i.id, i.text);
    const rels = new Map(a.relations.map((r) => [r.id, r]));
    for (const r of d.relations.removed) rels.delete(r.id);
    for (const r of d.relations.added) rels.set(r.id, r);
    return { items: [...items].sort(), relations: [...rels.values()].sort((x, y) => (x.id < y.id ? -1 : 1)) };
  };
  const flat = (v: View) => ({ items: v.items.map((i) => [i.id, i.text] as [string, string]).sort(), relations: [...v.relations].sort((x, y) => (x.id < y.id ? -1 : 1)) });

  it('arquivado, substituído (com supersededBy) e desfeito; entries = (A,B]; resposta do contrato', async () => {
    const { h, a, b, newB, q } = await history();
    const entries = await log(h);
    const total = entries.length;
    const cap = 1 + 4; // capture + 4 propose
    const r = await diff(h, cap + 2, total);
    expect(r.status).toBe(200);
    expect(ResponseSchemas.diff.safeParse(r.body).success).toBe(true);
    const d = r.body as StateDiff;
    expect([d.from, d.to]).toEqual([cap + 2, total]);
    const reasons = Object.fromEntries(d.items.removed.map((x) => [x.item.id, [x.reason, x.supersededBy ?? null]]));
    expect(reasons[a.id]).toEqual(['archived', null]);
    expect(reasons[b.id]).toEqual(['superseded', newB]);
    expect(d.items.added.map((i) => i.id)).toEqual([newB]);
    expect(d.entries.map((e) => e.seq)).toEqual(entries.slice(cap + 2, total).map((e) => e.seq));
    expect(d.entries.every((e) => e.changesState !== undefined)).toBe(true);
    // o desfeito: pergunta aceite (entrada X) e depois desfeita → saiu com motivo `undone`
    const acc = entries.findIndex((e) => e.action === 'accept' && e.targetId === q.id) + 1;
    const d2 = (await diff(h, acc, total)).body as StateDiff;
    expect(d2.items.removed.map((x) => [x.item.text, x.reason])).toContainEqual([q.text, 'undone']);
    // entre a aceitação e o desfazer imediato
    const d3 = (await diff(h, acc - 1, acc)).body as StateDiff;
    expect(d3.items.added.map((i) => i.text)).toEqual([q.text]);
  });

  it('propriedade: aplicar o diff a state(A) dá state(B), para todos os pares A<B de históricos aleatórios; contagens fecham', async () => {
    let pairs = 0;
    for (const seed of [11, 12, 13, 14]) {
      const { h } = await randomWalk(seed, 12);
      const total = (await log(h)).length;
      const states = new Map<number, View>();
      for (let n = 0; n <= total; n++) states.set(n, (await at(h, n)).body as View);
      for (let from = 0; from < total; from++) {
        for (let to = from + 1; to <= total; to++) {
          const d = (await diff(h, from, to)).body as StateDiff;
          expect(apply(states.get(from)!, d), `seed ${seed} ${from}->${to}`).toEqual(flat(states.get(to)!));
          // nenhum item aparece em added e removed ao mesmo tempo; motivos válidos
          const addedIds = new Set(d.items.added.map((i) => i.id));
          expect(d.items.removed.every((x) => !addedIds.has(x.item.id))).toBe(true);
          expect(d.entries).toHaveLength(to - from);
          pairs++;
        }
      }
    }
    expect(pairs).toBeGreaterThan(300);
  });

  it('relações: entram quando a relação é aceite e saem (com a cascata) quando o item é arquivado; o passado mostra a aresta de então', async () => {
    const { h, props } = await base();
    for (const p of props.slice(0, 2)) await decide(h, p.id, 'accept');
    const [x, y] = (await view(h)).items;
    const ps = (await h.store.project(PROJECT))!;
    const out = await ps.proposeChange({
      id: 'rel-change' as ChangeId, projectId: PROJECT as ProjectId, baseVersion: (await ps.state()).version,
      schemaRef: { key: ps.schema.key, version: ps.schema.version }, origin: agent('run-forjada'),
      rationale: 'Sustenta.', createdAt: '2026-11-07T12:30:00.000Z',
      operations: [createRelation({ id: 'rel-xy', type: 'supports', from: y!.id, to: x!.id, evidence: [evidenceFor(new InMemoryContents(), TEXT, 'Alpha is true here.')] })],
    });
    if (!out.ok) throw new Error(JSON.stringify(out));
    await ps.saveMeta('rel-change' as ChangeId, { runId: 'run-forjada', sourceId: 'x', ref: 'rel-change', verifierFailed: false });
    const n0 = (await log(h)).length;
    expect((await decide(h, 'rel-change', 'accept')).status).toBe(200);
    const n1 = (await log(h)).length;
    await h.call('POST', `${P}/items/${x!.id}/archive`, {});
    const n2 = (await log(h)).length;
    const add = (await diff(h, n0, n1)).body as StateDiff;
    expect(add.relations.added.map((r) => r.id)).toEqual(['rel-xy']);
    expect(add.relations.removed).toEqual([]);
    const rem = (await diff(h, n1, n2)).body as StateDiff;
    expect(rem.relations.removed.map((r) => r.id)).toEqual(['rel-xy']);
    expect(rem.items.removed.map((r) => [r.item.id, r.reason])).toEqual([[x!.id, 'archived']]);
    expect(((await at(h, n1)).body as View).relations.map((r) => r.id)).toEqual(['rel-xy']);
    expect(((await at(h, n2)).body as View).relations).toEqual([]);
  });

  it('T6: A = B, A > B → 400; fora da cabeça → 404; inválido → 400 (nunca 500)', async () => {
    const { h } = await base();
    const total = (await log(h)).length;
    for (const [f, t, st] of [[2, 2, 400], [3, 2, 400], [0, total + 1, 404], [total, total + 5, 404], [-1, 2, 400], ['x', 2, 400], [1, '', 400]] as const) {
      const r = await diff(h, f, t);
      expect([f, t, r.status]).toEqual([f, t, st]);
      expect(ResponseSchemas.error.safeParse(r.body).success).toBe(true);
    }
    expect((await h.call('GET', `${P}/diff`)).status).toBe(400); // sem parâmetros
    expect((await h.call('GET', `${P}/diff`, undefined, { from: '0', to: '1', y: '1' })).status).toBe(400);
    expect((await diff(h, 0, 1)).status).toBe(200);
  });
});

describe('T7 changesState', () => {
  it('verdadeiro só para aceitar, lote, editado, desfazer, arquivar, corrigir; falso para capturar, propor, rejeitar', async () => {
    const { h, props } = await base();
    await decide(h, props[0]!.id, 'accept');
    await h.call('POST', `${P}/proposals/${props[1]!.id}/decision`, { kind: 'edit', text: 'Beta editado.' });
    await h.call('POST', `${P}/proposals/batch-accept`, { ids: [props[2]!.id] });
    await decide(h, props[3]!.id, 'reject');
    const items = (await view(h)).items;
    await h.call('POST', `${P}/items/${items[0]!.id}/archive`, {});
    await h.call('POST', `${P}/items/${items[1]!.id}/correction`, { text: 'Corrigido.' });
    await h.call('POST', `${P}/undo`, {});
    const entries = await log(h);
    const seen = new Set(entries.map((e) => e.action));
    for (const a of ['capture_source', 'propose', 'accept', 'accept_edited', 'accept_batch', 'reject', 'archive_item', 'correct_item', 'undo']) expect(seen.has(a), a).toBe(true);
    for (const e of entries) {
      expect([e.action, e.changesState]).toEqual([e.action, ['accept', 'accept_batch', 'accept_edited', 'undo', 'archive_item', 'correct_item'].includes(e.action)]);
    }
  });

  it('propriedade: changesState=false ⇒ state(N) = state(N-1); e as respostas de escrita também o trazem', async () => {
    for (const seed of [21, 22, 23]) {
      const { h } = await randomWalk(seed, 14);
      const entries = await log(h);
      for (const e of entries) {
        expect(typeof e.changesState).toBe('boolean');
        if (!e.changesState) expect(core((await at(h, e.seq)).body as View, false), `seed ${seed} N=${e.seq} ${e.action}`).toBe(core((await at(h, e.seq - 1)).body as View, false)); // `headHash` anda também na captura: a fonte vive no núcleo, mas não é item da vista
      }
    }
    const { h, props } = await base();
    expect(body(await decide(h, props[0]!.id, 'accept')).log.changesState).toBe(true);
    expect(body(await decide(h, props[3]!.id, 'reject')).log.changesState).toBe(false);
  });
});

describe('T8 nada escreve', () => {
  const WRITES = ['submitHuman', 'proposeChange', 'review', 'undo', 'appendAudit', 'saveSource', 'saveRun', 'saveMeta', 'putContent'];
  it('depois de muitos `?at` e `/diff`: log, auditoria e cabeça iguais; nenhum método de escrita do armazém foi chamado', async () => {
    const counter = { writes: 0, on: false };
    const wrap = (inner: Store): Store => ({
      async project(id) {
        const ps = await inner.project(id);
        if (ps === undefined) return undefined;
        return new Proxy(ps, {
          get(t, p, r) {
            const v = Reflect.get(t, p, r);
            if (typeof v !== 'function') return v;
            return (...a: unknown[]) => { if (counter.on && WRITES.includes(String(p))) counter.writes++; return (v as any).apply(t, a); };
          },
        }) as ProjectStore;
      },
    });
    const { h, props } = await base(wrap);
    for (const p of props.slice(0, 3)) await decide(h, p.id, 'accept');
    await h.call('POST', `${P}/items/${(await view(h)).items[0]!.id}/archive`, {});
    const ps = (await h.store.project(PROJECT))!;
    const snap = async () => JSON.stringify({ audit: await ps.audit(), core: (await ps.entries()).map((e) => e.entryHash), items: [...(await ps.state()).items.keys()] });
    const before = await snap();
    const total = (await log(h)).length;
    counter.on = true;
    for (let n = 0; n <= total; n++) { await at(h, n); if (n > 0) await diff(h, 0, n); }
    await at(h, total + 3); await at(h, 'zz'); await diff(h, 3, 3);
    counter.on = false;
    expect(await snap()).toBe(before);
    expect(counter.writes).toBe(0);
    expect(verifyAuditChain(await ps.audit()).ok).toBe(true);
  });
});

describe('T10 concorrência', () => {
  it('pedir `?at=N` e `/diff` durante escritas devolve sempre o estado coerente de N (nunca meio aplicado)', async () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const { h, props } = await base((s) => withLatency(s, seed, 6));
      for (const p of props.slice(0, 2)) await decide(h, p.id, 'accept');
      const total = (await log(h)).length;
      const expected = new Map<number, string>();
      const expectedDiff = JSON.stringify((await diff(h, 0, total)).body);
      for (let n = 0; n <= total; n++) expected.set(n, JSON.stringify((await at(h, n)).body));
      const id = (await view(h)).items[0]!.id;
      const reads = [0, 1, 2, 3, total - 1, total, total, total, 0].flatMap((n) => [at(h, n), diff(h, 0, Math.max(n, 1))]);
      const [w1, w2, ...res] = await Promise.all([
        h.call('POST', `${P}/items/${id}/correction`, { text: 'Escrita concorrente.' }),
        decide(h, props[2]!.id, 'accept'),
        ...reads,
        at(h, total + 1), // pode ser 404 ou o estado novo, conforme a escrita já gravou a auditoria
      ]);
      expect([w1.status, w2.status]).toEqual([200, 200]);
      const last = res.pop()!;
      expect([200, 404]).toContain(last.status);
      res.forEach((r, i) => {
        const n = [0, 1, 2, 3, total - 1, total, total, total, 0][Math.floor(i / 2)]!;
        expect(r.status, `seed ${seed} leitura ${i}`).toBe(200);
        if (i % 2 === 0) expect(JSON.stringify(r.body), `seed ${seed} at=${n}`).toBe(expected.get(n));
        else if (Math.max(n, 1) === total) expect(JSON.stringify(r.body), `seed ${seed} diff`).toBe(expectedDiff);
      });
      // e o estado coerente com a nova cabeça: at=cabeça nova = /state
      const total2 = (await log(h)).length;
      expect(core((await at(h, total2)).body as View)).toBe(core(await view(h)));
    }
  });
});
